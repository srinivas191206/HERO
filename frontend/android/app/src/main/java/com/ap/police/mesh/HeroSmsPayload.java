package com.ap.police.mesh;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

public class HeroSmsPayload {
    private static final Pattern HERO_TAG_PREFIX =
            Pattern.compile("^(?:\\[?HERO(?:\\s*SOS|-SOS|-STOP)?\\]?(?:\\b|\\|)|SOS(?:\\b|\\s|:|-|$)|EMERGENCY(?:\\b|\\s|:|-|$)|🆘).*", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern PHONE_PATTERN = Pattern.compile("(\\+?\\d[\\d\\s-]{7,14}\\d)");
    private static final Pattern COORDS_PATTERN = Pattern.compile("(-?\\d{1,2}\\.\\d{3,7})\\s*[,|]\\s*(-?\\d{1,3}\\.\\d{3,7})");
    private static final Pattern MAPS_URL_PATTERN = Pattern.compile("(https?://(?:maps\\.google\\.com|www\\.google\\.com/maps|maps\\.app\\.goo\\.gl)\\S+)", Pattern.CASE_INSENSITIVE);

    public final String packetType; // "ping" | "stop"
    public final String alertId;
    public final Double lat;
    public final Double lng;
    public final String trigger;
    public final String userPhone;
    public final String senderTitle;
    public final String mapsUrl;
    public final String locationDescription;
    public final long timestampMs;
    public final long capturedAtMs;
    public final String rawPayload;
    public final String idempotencyKey;

    private HeroSmsPayload(
            String packetType,
            String alertId,
            Double lat,
            Double lng,
            String trigger,
            String userPhone,
            String senderTitle,
            String mapsUrl,
            String locationDescription,
            long timestampMs,
            long capturedAtMs,
            String rawPayload,
            String idempotencyKey) {
        this.packetType = packetType;
        this.alertId = alertId;
        this.lat = lat;
        this.lng = lng;
        this.trigger = trigger;
        this.userPhone = userPhone;
        this.senderTitle = senderTitle;
        this.mapsUrl = mapsUrl;
        this.locationDescription = locationDescription;
        this.timestampMs = timestampMs;
        this.capturedAtMs = capturedAtMs;
        this.rawPayload = rawPayload;
        this.idempotencyKey = idempotencyKey;
    }

    public HeroSmsPayload withAlertId(String resolvedAlertId) {
        if (resolvedAlertId == null || resolvedAlertId.trim().isEmpty() || resolvedAlertId.equals(this.alertId)) {
            return this;
        }
        return new HeroSmsPayload(
                packetType,
                resolvedAlertId.trim(),
                lat,
                lng,
                trigger,
                userPhone,
                senderTitle,
                mapsUrl,
                locationDescription,
                timestampMs,
                capturedAtMs,
                rawPayload,
                idempotencyKey);
    }

    /**
     * Strict parser for structured HERO-SOS| and HERO-STOP| frames.
     */
    public static HeroSmsPayload parse(String rawMessage, String smsOriginatingAddress) {
        if (rawMessage == null) return null;
        String trimmed = rawMessage.trim();
        long now = System.currentTimeMillis();

        if (trimmed.startsWith("HERO-SOS|")) {
            String[] parts = trimmed.split("\\|", -1);
            if (parts.length != 7) return null;

            String alertId = parts[1].trim();
            if (alertId.isEmpty()) return null;

            double parsedLat;
            double parsedLng;
            long unixTs;
            try {
                parsedLat = Double.parseDouble(parts[2].trim());
                parsedLng = Double.parseDouble(parts[3].trim());
                unixTs = Long.parseLong(parts[6].trim());
            } catch (NumberFormatException e) {
                return null;
            }

            if (Double.isNaN(parsedLat) || Double.isNaN(parsedLng)
                    || parsedLat < -90.0 || parsedLat > 90.0
                    || parsedLng < -180.0 || parsedLng > 180.0) {
                return null;
            }

            String trigger = parts[4].trim().isEmpty() ? "manual" : parts[4].trim();
            String userPhone = parts[5].trim();
            String originTrimmed = smsOriginatingAddress != null ? smsOriginatingAddress.trim() : "";
            String originDigits = originTrimmed.replaceAll("\\D", "");
            String payloadDigits = userPhone.replaceAll("\\D", "");
            boolean isGatewayOrEmpty = userPhone.isEmpty()
                    || "anonymous".equalsIgnoreCase(userPhone)
                    || payloadDigits.endsWith("9704915150");
            if (isGatewayOrEmpty && originDigits.length() >= 7) {
                userPhone = originTrimmed;
            } else if (userPhone.isEmpty()) {
                userPhone = !originTrimmed.isEmpty() ? originTrimmed : "anonymous";
            }

            long tsMs = unixTs < 100_000_000_000L ? unixTs * 1000L : unixTs;
            boolean usableCoords = !(Math.abs(parsedLat) < 0.0001 && Math.abs(parsedLng) < 0.0001);
            Double safeLat = usableCoords ? parsedLat : null;
            Double safeLng = usableCoords ? parsedLng : null;
            String mapUrl = usableCoords
                    ? String.format(Locale.US, "https://www.google.com/maps?q=%.6f,%.6f", parsedLat, parsedLng)
                    : "";
            String idem = computeIdempotencyKey("ping", alertId, userPhone, trimmed, safeLat, safeLng, tsMs);
            return new HeroSmsPayload(
                    "ping",
                    alertId,
                    safeLat,
                    safeLng,
                    trigger,
                    userPhone,
                    smsOriginatingAddress != null ? smsOriginatingAddress.trim() : userPhone,
                    mapUrl,
                    "",
                    tsMs,
                    now,
                    trimmed,
                    idem);
        }

        if (trimmed.startsWith("HERO-STOP|")) {
            String[] parts = trimmed.split("\\|", -1);
            if (parts.length != 3) return null;

            String alertId = parts[1].trim();
            if (alertId.isEmpty()) return null;

            long unixTs;
            try {
                unixTs = Long.parseLong(parts[2].trim());
            } catch (NumberFormatException e) {
                return null;
            }

            String fallbackPhone = smsOriginatingAddress != null && !smsOriginatingAddress.trim().isEmpty()
                    ? smsOriginatingAddress.trim()
                    : "anonymous";
            long tsMs = unixTs < 100_000_000_000L ? unixTs * 1000L : unixTs;
            String idem = computeIdempotencyKey("stop", alertId, fallbackPhone, trimmed, null, null, tsMs);
            return new HeroSmsPayload(
                    "stop",
                    alertId,
                    null,
                    null,
                    "stop",
                    fallbackPhone,
                    fallbackPhone,
                    "",
                    "",
                    tsMs,
                    now,
                    trimmed,
                    idem);
        }

        return null;
    }

    /**
     * Flexible parser for strict SafeWalk frames (HERO-SOS|, HERO-STOP|) and notification-scraped
     * HERO / SOS / EMERGENCY keyword SMS messages (preserving GPS-less alerts too).
     */
    public static HeroSmsPayload parseHeroMessage(String rawMessage, String senderTitleOrAddress, long fallbackTsMs) {
        if (rawMessage == null) return null;
        String trimmed = rawMessage.trim();
        if (trimmed.isEmpty()) return null;

        // Strip leading "SenderName: " prefix added by grouped Android notifications
        if (senderTitleOrAddress != null && !senderTitleOrAddress.trim().isEmpty()) {
            String prefixColon = senderTitleOrAddress.trim() + ":";
            if (trimmed.startsWith(prefixColon)) {
                trimmed = trimmed.substring(prefixColon.length()).trim();
                if (trimmed.isEmpty()) return null;
            }
        }

        long captureNow = System.currentTimeMillis();
        long eventTs = fallbackTsMs > 0 ? fallbackTsMs : captureNow;

        int markerIdx = trimmed.indexOf("HERO-SOS|");
        if (markerIdx >= 0) {
            String frame = trimmed.substring(markerIdx);
            HeroSmsPayload strict = parse(frame, senderTitleOrAddress);
            if (strict != null) return strict;

            String[] parts = frame.split("\\|", -1);
            if (parts.length >= 2 && !parts[1].trim().isEmpty()) {
                String alertId = parts[1].trim();
                Double lat = null;
                Double lng = null;
                if (parts.length >= 4) {
                    try {
                        double la = Double.parseDouble(parts[2].trim());
                        double ln = Double.parseDouble(parts[3].trim());
                        if (la >= -90.0 && la <= 90.0 && ln >= -180.0 && ln <= 180.0
                                && !(Math.abs(la) < 0.0001 && Math.abs(ln) < 0.0001)) {
                            lat = la;
                            lng = ln;
                        }
                    } catch (NumberFormatException ignored) {
                    }
                }
                String phone = resolvePhone(senderTitleOrAddress, parts.length >= 6 ? parts[5].trim() : trimmed);
                String mapUrl = lat != null && lng != null
                        ? String.format(Locale.US, "https://www.google.com/maps?q=%.6f,%.6f", lat, lng)
                        : extractMapsUrl(trimmed);
                String idem = computeIdempotencyKey("ping", alertId, phone, trimmed, lat, lng, eventTs);
                return new HeroSmsPayload(
                        "ping",
                        alertId,
                        lat,
                        lng,
                        "sms-notif",
                        phone,
                        senderTitleOrAddress != null ? senderTitleOrAddress.trim() : phone,
                        mapUrl,
                        "",
                        eventTs,
                        captureNow,
                        trimmed,
                        idem);
            }
        }
        int stopIdx = trimmed.indexOf("HERO-STOP|");
        if (stopIdx >= 0) {
            String frame = trimmed.substring(stopIdx);
            HeroSmsPayload strictStop = parse(frame, senderTitleOrAddress);
            if (strictStop != null) return strictStop;

            String[] parts = frame.split("\\|", -1);
            if (parts.length >= 2 && !parts[1].trim().isEmpty()) {
                String stopAlertId = parts[1].trim();
                String phone = resolvePhone(senderTitleOrAddress, trimmed);
                String idem = computeIdempotencyKey("stop", stopAlertId, phone, trimmed, null, null, eventTs);
                return new HeroSmsPayload(
                        "stop",
                        stopAlertId,
                        null,
                        null,
                        "stop",
                        phone,
                        senderTitleOrAddress != null ? senderTitleOrAddress.trim() : phone,
                        "",
                        "",
                        eventTs,
                        captureNow,
                        trimmed,
                        idem);
            }
        }

        if (!HERO_TAG_PREFIX.matcher(trimmed).matches() && !trimmed.toUpperCase().contains("[HELP NEEDED]")) {
            return null;
        }

        String resolvedPhone = resolvePhone(senderTitleOrAddress, trimmed);
        String resolvedSender = senderTitleOrAddress != null && !senderTitleOrAddress.trim().isEmpty()
                ? senderTitleOrAddress.trim()
                : resolvedPhone;

        Double parsedLat = null;
        Double parsedLng = null;
        Matcher coordMatcher = COORDS_PATTERN.matcher(trimmed);
        if (coordMatcher.find()) {
            try {
                double la = Double.parseDouble(coordMatcher.group(1));
                double ln = Double.parseDouble(coordMatcher.group(2));
                if (la >= -90.0 && la <= 90.0 && ln >= -180.0 && ln <= 180.0
                        && !(Math.abs(la) < 0.0001 && Math.abs(ln) < 0.0001)) {
                    parsedLat = la;
                    parsedLng = ln;
                }
            } catch (NumberFormatException ignored) {
            }
        }

        String mapUrl = extractMapsUrl(trimmed);
        if (mapUrl.isEmpty() && parsedLat != null && parsedLng != null) {
            mapUrl = String.format(Locale.US, "https://www.google.com/maps?q=%.6f,%.6f", parsedLat, parsedLng);
        }
        String locationDesc = extractLocationDescription(trimmed);

        String phoneSlug = resolvedPhone.replaceAll("[^a-zA-Z0-9]", "");
        if (phoneSlug.isEmpty()) phoneSlug = "anon";
        String initialAlertId = "notif-" + phoneSlug + "-" + (eventTs / 1000L);
        String idem = computeIdempotencyKey("ping", "phone-" + phoneSlug, resolvedPhone, trimmed, parsedLat, parsedLng, eventTs);

        return new HeroSmsPayload(
                "ping",
                initialAlertId,
                parsedLat,
                parsedLng,
                "sms-notif",
                resolvedPhone,
                resolvedSender,
                mapUrl,
                locationDesc,
                eventTs,
                captureNow,
                trimmed,
                idem);
    }

    private static String extractMapsUrl(String text) {
        if (text == null) return "";
        Matcher m = MAPS_URL_PATTERN.matcher(text);
        return m.find() ? m.group(1).trim() : "";
    }

    private static String extractLocationDescription(String text) {
        if (text == null) return "";
        String singleLine = text.replace('\n', ' ').replaceAll("\\s+", " ").trim();
        int locIdx = singleLine.toLowerCase(Locale.US).indexOf("location:");
        if (locIdx >= 0) {
            String sub = singleLine.substring(locIdx + 9).trim();
            return sub.length() > 140 ? sub.substring(0, 140) : sub;
        }
        return "";
    }

    private static String computeIdempotencyKey(
            String packetType,
            String scopeKey,
            String phone,
            String rawBody,
            Double lat,
            Double lng,
            long tsMs) {
        String digits = phone == null ? "" : phone.replaceAll("\\D", "");
        String phoneTail = digits.length() > 10 ? digits.substring(digits.length() - 10) : digits;
        String cleanBody = rawBody == null ? "" : rawBody.replaceAll("\\s+", " ").trim();
        if (cleanBody.endsWith("...")) {
            cleanBody = cleanBody.substring(0, cleanBody.length() - 3).trim();
        }
        String prefix = cleanBody.length() > 48 ? cleanBody.substring(0, 48) : cleanBody;
        // Bucket at 20s only if body has no explicit coordinates or time string so exact replays collapse
        boolean hasUniqueMarkers = cleanBody.contains("HERO-SOS|")
                || cleanBody.contains("HERO-STOP|")
                || cleanBody.toLowerCase(Locale.US).contains("time:")
                || (lat != null && lng != null);
        String coordSig = (lat != null && lng != null)
                ? String.format(Locale.US, "%.4f,%.4f", lat, lng)
                : "nocoord";
        long bucket = hasUniqueMarkers ? (tsMs / 60000L) : (tsMs / 10000L);
        String basis = packetType + "|" + scopeKey + "|" + phoneTail + "|" + coordSig + "|" + bucket + "|" + prefix;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] hash = md.digest(basis.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 16 && i < hash.length; i++) {
                hex.append(String.format("%02x", hash[i]));
            }
            return hex.toString();
        } catch (Exception e) {
            return (scopeKey + "-" + Math.abs(basis.hashCode()));
        }
    }

    private static String resolvePhone(String senderTitleOrAddress, String fallbackText) {
        if (senderTitleOrAddress != null) {
            Matcher titlePhone = PHONE_PATTERN.matcher(senderTitleOrAddress);
            if (titlePhone.find()) {
                return titlePhone.group(1).replaceAll("[^\\d+]", "");
            }
        }
        if (fallbackText != null) {
            Matcher bodyPhone = PHONE_PATTERN.matcher(fallbackText);
            if (bodyPhone.find()) {
                return bodyPhone.group(1).replaceAll("[^\\d+]", "");
            }
        }
        if (senderTitleOrAddress != null && !senderTitleOrAddress.trim().isEmpty()) {
            return senderTitleOrAddress.trim();
        }
        return "anonymous";
    }

    public JSONObject toJson() throws JSONException {
        JSONObject body = new JSONObject();
        body.put("alertId", alertId);
        if (lat != null) body.put("lat", lat);
        if (lng != null) body.put("lng", lng);
        body.put("trigger", trigger);
        body.put("userPhone", userPhone);
        if (senderTitle != null && !senderTitle.isEmpty()) body.put("sender", senderTitle);
        if (rawPayload != null && !rawPayload.isEmpty()) body.put("rawMessage", rawPayload);
        if (mapsUrl != null && !mapsUrl.isEmpty()) body.put("mapsUrl", mapsUrl);
        if (locationDescription != null && !locationDescription.isEmpty()) {
            body.put("locationDescription", locationDescription);
        }
        body.put("timestamp", timestampMs);
        body.put("capturedAt", capturedAtMs);
        body.put("status", packetType);
        boolean isStructuredSafeWalk = rawPayload != null
                && (rawPayload.startsWith("HERO-SOS|") || rawPayload.startsWith("HERO-STOP|"));
        body.put("sourceApp", isStructuredSafeWalk ? "safewalk" : "hero_receiver_capture");
        body.put("transport", "native_sms");
        body.put("emergencyType", trigger);
        if (idempotencyKey != null && !idempotencyKey.isEmpty()) {
            body.put("idempotencyKey", idempotencyKey);
        }
        return body;
    }
}
