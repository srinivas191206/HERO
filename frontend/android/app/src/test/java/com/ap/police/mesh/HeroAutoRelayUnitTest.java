package com.ap.police.mesh;

import static org.junit.Assert.*;

import org.junit.Test;

/**
 * Verifies Android notification/SMS parser rules, metadata extraction, unrelated message ignoring,
 * truncated notification parsing, GPS-less SOS tolerance, and deterministic idempotency keys.
 */
public class HeroAutoRelayUnitTest {

    @Test
    public void parsesValidSosNotificationWithCoordsAndPreservesMetadata() {
        String body = "🆘 [HELP NEEDED] - Safety Net Alert!\n"
                + "A Safety Net User is in an emergency.\n"
                + "📍 Live Location: https://www.google.com/maps?q=16.9780624,82.2491783\n"
                + "🕒 Time: 29/11/2026, 5:35:15 pm";
        HeroSmsPayload p = HeroSmsPayload.parseHeroMessage(body, "+919169225566", 1795953918000L);
        assertNotNull(p);
        assertEquals("ping", p.packetType);
        assertEquals("+919169225566", p.userPhone);
        assertEquals(16.9780624, p.lat, 0.00001);
        assertEquals(82.2491783, p.lng, 0.00001);
        assertTrue(p.mapsUrl.contains("maps?q=16.9780624,82.2491783"));
        assertTrue(p.rawPayload.contains("[HELP NEEDED]"));
        assertNotNull(p.idempotencyKey);
        assertFalse(p.idempotencyKey.isEmpty());
    }

    @Test
    public void preservesValidSosAlertWhenGpsCoordinatesMissing() {
        HeroSmsPayload p = HeroSmsPayload.parseHeroMessage(
                "SOS Please help me immediately near RTC complex",
                "+919848011122",
                1795960000000L);
        assertNotNull(p);
        assertEquals("ping", p.packetType);
        assertEquals("+919848011122", p.userPhone);
        assertNull(p.lat);
        assertNull(p.lng);
        assertTrue(p.rawPayload.contains("RTC complex"));
        assertNotNull(p.idempotencyKey);
    }

    @Test
    public void ignoresUnrelatedPersonalNotifications() {
        assertNull(HeroSmsPayload.parseHeroMessage("Hey are we meeting for lunch at 1pm?", "Mom", 1795960000000L));
        assertNull(HeroSmsPayload.parseHeroMessage("Your OTP for bank login is 492811", "HDFCBK", 1795960000000L));
    }

    @Test
    public void parsesTruncatedTruecallerHeroFramePreservingAlertId() {
        HeroSmsPayload p = HeroSmsPayload.parseHeroMessage(
                "HERO-SOS|4ff04702-e1da-4c9e-b07b-03175667ea31|16.97806|82.24918|ma...",
                "Srinu",
                1795953920000L);
        assertNotNull(p);
        assertEquals("4ff04702-e1da-4c9e-b07b-03175667ea31", p.alertId);
        assertEquals(16.97806, p.lat, 0.00001);
        assertEquals(82.24918, p.lng, 0.00001);
        assertTrue(p.mapsUrl.contains("16.978060,82.249180"));
    }

    @Test
    public void distinguishesDifferentCoordinateUpdatesForSamePhoneViaIdempotencyKey() {
        HeroSmsPayload ptA = HeroSmsPayload.parseHeroMessage(
                "SOS emergency https://www.google.com/maps?q=16.9780,82.2490",
                "+919169225566",
                1795960000000L);
        HeroSmsPayload ptB = HeroSmsPayload.parseHeroMessage(
                "SOS emergency https://www.google.com/maps?q=16.9820,82.2530",
                "+919169225566",
                1795960090000L);
        HeroSmsPayload ptAReplay = HeroSmsPayload.parseHeroMessage(
                "SOS emergency https://www.google.com/maps?q=16.9780,82.2490",
                "+919169225566",
                1795960005000L);
        assertNotNull(ptA);
        assertNotNull(ptB);
        assertNotNull(ptAReplay);
        assertNotEquals(ptA.idempotencyKey, ptB.idempotencyKey);
        assertEquals(ptA.idempotencyKey, ptAReplay.idempotencyKey);
    }

    @Test
    public void supportsSessionRebindingViaWithAlertIdWithoutLosingMetadata() {
        HeroSmsPayload ptB = HeroSmsPayload.parseHeroMessage(
                "SOS moving https://www.google.com/maps?q=16.9820,82.2530",
                "+919169225566",
                1795960090000L);
        assertNotNull(ptB);
        HeroSmsPayload rebound = ptB.withAlertId("phone-919169225566-1795960000");
        assertEquals("phone-919169225566-1795960000", rebound.alertId);
        assertEquals(ptB.idempotencyKey, rebound.idempotencyKey);
        assertEquals(ptB.mapsUrl, rebound.mapsUrl);
    }

    @Test
    public void parsesShortSosAndSenderPrefixedTruecallerLines() {
        HeroSmsPayload shortSos = HeroSmsPayload.parseHeroMessage("Sos", "+919169225566", 1795969380000L);
        assertNotNull(shortSos);
        assertEquals("+919169225566", shortSos.userPhone);
        assertEquals("Sos", shortSos.rawPayload);

        HeroSmsPayload prefixed = HeroSmsPayload.parseHeroMessage("502 Fake: Sos", "502 Fake", 1795969385000L);
        assertNotNull(prefixed);
        assertEquals("502 Fake", prefixed.userPhone);
        assertEquals("Sos", prefixed.rawPayload);
    }
}
