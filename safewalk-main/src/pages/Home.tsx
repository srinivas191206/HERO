import { useState, useCallback, useEffect, useRef } from 'react';
import { PanicButton } from '@/components/PanicButton';
import { StatusBar } from '@/components/StatusBar';
import { CountdownModal } from '@/components/CountdownModal';
import { OfflineIndicator } from '@/components/OfflineIndicator';
import { EmergencyHelplines } from '@/components/EmergencyHelplines';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useOfflineQueue } from '@/hooks/useOfflineQueue';
import { useLocation, type LocationStatus } from '@/hooks/useLocation';
import { useEmergencyContacts } from '@/hooks/useEmergencyContacts';
import { useSensors } from '@/hooks/useSensors';
import SosSms from '@/plugins/SosSmsPlugin';
import DualMedia from '@/plugins/DualMediaPlugin';
import VolumeSos from '@/plugins/VolumeSosPlugin';
import type { EmergencyTrigger, EmergencyEvent, SafeWalkDeliveryState } from '@/types/emergency';
import { toast } from 'sonner';
import { Users, Radio, Battery, Gauge, ShieldCheck, Square, RefreshCw, CheckCircle2, Settings as SettingsIcon } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Geolocation } from '@capacitor/geolocation';
import { getHeroGatewayNumber } from '@/config/heroConfig';
import { buildSosIdempotencyKey, formatHeroSosPayload, formatHeroStopPayload } from '@/utils/heroProtocol';
import { getOrCreateCitizenDeviceId, resolveCitizenPhone, sendHeroSosHttpPing } from '@/services/heroSosRelay';

import { KeepAwake } from '@capacitor-community/keep-awake';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { VoiceRecorder } from 'capacitor-voice-recorder';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { useCrashDetection } from '@/hooks/useCrashDetection';
import { useVoiceTrigger } from '@/hooks/useVoiceTrigger';

const ACTIVE_SOS_STORAGE_KEY = 'hero_active_sos_session';
const TRACKING_INTERVAL_MS = 30000;

interface ActiveSosSession {
  alertId: string;
  trigger: EmergencyTrigger;
  userPhone: string;
  initialIdempotencyKey: string;
  startedAt: number;
  lastPingAt: number;
  pingCount: number;
  lastChannel: 'HTTPS Direct' | 'Gateway SMS' | 'Offline Queue';
  deliveryState: SafeWalkDeliveryState;
  httpsConfirmed: boolean;
  smsSubmitted: boolean;
  backendIncidentId?: string;
  routingStatus?: string;
  lastError?: string | null;
}

const Home = () => {
  const [guardianActive, setGuardianActive] = useState(false);
  const [showCountdown, setShowCountdown] = useState(false);
  const [currentTrigger, setCurrentTrigger] = useState<EmergencyTrigger>('manual');
  const [isSending, setIsSending] = useState(false);
  const [volumeSosEnabled, setVolumeSosEnabled] = useState(false);
  const [deviceModel, setDeviceModel] = useState('ANDROID'); // Prevent duplicate initial dispatches
  const [activeSos, setActiveSos] = useState<ActiveSosSession | null>(() => {
    try {
      const saved = localStorage.getItem(ACTIVE_SOS_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as ActiveSosSession) : null;
    } catch {
      return null;
    }
  });
  const [isStoppingSos, setIsStoppingSos] = useState(false);

  const isOnline = useOnlineStatus();
  const { pendingCount, queue, upsertQueueItem, recordAttemptOutcome, removeFromQueue } = useOfflineQueue();
  const drainingQueueRef = useRef<boolean>(false);
  const { latitude, longitude, accuracy, locationStatus, getGoogleMapsLink, hasLocation } = useLocation();
  const { contacts, hasMinimumContacts } = useEmergencyContacts();
  const sensors = useSensors();

  const latestCoordsRef = useRef<{
    lat: number | null;
    lng: number | null;
    accuracy: number | null;
    locationStatus: LocationStatus;
  }>({
    lat: latitude,
    lng: longitude,
    accuracy,
    locationStatus
  });
  useEffect(() => {
    latestCoordsRef.current = { lat: latitude, lng: longitude, accuracy, locationStatus };
    if (
      latitude != null &&
      longitude != null &&
      !(Math.abs(latitude) < 0.0001 && Math.abs(longitude) < 0.0001)
    ) {
      try {
        localStorage.setItem(
          'safewalk_last_known_coords',
          JSON.stringify({ lat: latitude, lng: longitude, accuracy, ts: Date.now() })
        );
      } catch {
        // ignore storage errors
      }
    }
  }, [latitude, longitude, accuracy, locationStatus]);

  const isOnlineRef = useRef<boolean>(isOnline);
  useEffect(() => {
    isOnlineRef.current = isOnline;
  }, [isOnline]);

  // Persist active SOS tracking session across page navigation
  useEffect(() => {
    try {
      if (activeSos) {
        localStorage.setItem(ACTIVE_SOS_STORAGE_KEY, JSON.stringify(activeSos));
      } else {
        localStorage.removeItem(ACTIVE_SOS_STORAGE_KEY);
      }
    } catch (err) {
      console.warn('Unable to persist active SOS session:', err);
    }
  }, [activeSos]);

  // Keep Screen On and Show Persistent Notification when Guardian Mode or active SOS is enabled
  useEffect(() => {
    const managePresence = async () => {
      if (guardianActive || activeSos) {
        await KeepAwake.keepAwake();

        const perm = await LocalNotifications.checkPermissions();
        if (perm.display !== 'granted') {
          await LocalNotifications.requestPermissions();
        }

        await LocalNotifications.schedule({
          notifications: [
            {
              title: activeSos ? 'SafeWalk: SOS LIVE TRACKING' : 'Safe Walk: ARMED & PROTECTING',
              body: activeSos
                ? `30s GPS beacon active for HERO Command (${activeSos.alertId.slice(0, 8)}).`
                : 'Guardian Protocols are active. You are being monitored.',
              id: 1001,
              ongoing: true,
              smallIcon: 'ic_stat_shield',
              autoCancel: false,
            }
          ]
        });
      } else {
        await KeepAwake.allowSleep();
        await LocalNotifications.cancel({
          notifications: [{ id: 1001 }]
        });
      }
    };
    managePresence();
  }, [guardianActive, activeSos]);

  const activeAlertId = activeSos?.alertId;
  const activeAlertTrigger = activeSos?.trigger;
  const activeAlertPhone = activeSos?.userPhone;

  // Automatic retry / drain of queued HTTPS SOS payloads with mutex & bounded exponential backoff
  useEffect(() => {
    if (!isOnline || queue.length === 0) return;
    let cancelled = false;

    const drainQueuedSos = async () => {
      if (drainingQueueRef.current) return;
      drainingQueueRef.current = true;
      try {
        const now = Date.now();
        const citizenDeviceId = getOrCreateCitizenDeviceId();
        for (const item of queue) {
          if (cancelled) break;
          if (item.status !== 'pending' && item.status !== 'failed' && item.status !== 'unknown') continue;
          if (typeof item.nextRetryAt === 'number' && item.nextRetryAt > now) continue;

          const tsMs = item.capturedAtMs || Date.parse(item.timestamp) || Date.now();
          const idemKey =
            item.idempotencyKey ||
            buildSosIdempotencyKey(item.id, item.sosStatus || 'ping', tsMs, 'retry');
          const res = await sendHeroSosHttpPing({
            alertId: item.id,
            lat: item.latitude,
            lng: item.longitude,
            trigger: item.trigger,
            userPhone: item.userPhone || 'anonymous',
            timestamp: tsMs,
            capturedAt: tsMs,
            status: item.sosStatus || 'ping',
            idempotencyKey: idemKey,
            locationAccuracy: item.locationAccuracy ?? null,
            locationStatus: (item.locationStatus as LocationStatus) || 'unavailable',
            citizenDeviceId
          });

          if (res.ok && res.acknowledged) {
            removeFromQueue(item.id, item.idempotencyKey);
            setActiveSos(prev =>
              prev && prev.alertId === item.id
                ? {
                    ...prev,
                    httpsConfirmed: true,
                    deliveryState: 'backend_received',
                    lastChannel: 'HTTPS Direct',
                    backendIncidentId: res.incidentId || prev.backendIncidentId,
                    routingStatus: res.routingStatus || prev.routingStatus,
                    lastError: null
                  }
                : prev
            );
          } else if (res.conflict) {
            removeFromQueue(item.id, item.idempotencyKey);
          } else {
            recordAttemptOutcome(item.id, item.idempotencyKey, {
              status: res.outcomeUnknown ? 'unknown' : 'failed',
              deliveryState: res.outcomeUnknown ? 'unknown' : 'failed',
              error: res.error || 'Delivery unconfirmed; queued for safe retry'
            });
          }
        }
      } finally {
        drainingQueueRef.current = false;
      }
    };

    void drainQueuedSos();
    const retryTicker = setInterval(() => {
      if (isOnlineRef.current) void drainQueuedSos();
    }, 6000);
    return () => {
      cancelled = true;
      clearInterval(retryTicker);
    };
  }, [isOnline, queue, recordAttemptOutcome, removeFromQueue]);

  // Continuous 30-second location tracking loop (HTTPS if online, Gateway-only SMS if offline)
  useEffect(() => {
    if (!activeAlertId || !activeAlertTrigger || !activeAlertPhone) return;

    const sendPeriodicPing = async () => {
      let currentLat = latestCoordsRef.current.lat;
      let currentLng = latestCoordsRef.current.lng;
      let currentAccuracy = latestCoordsRef.current.accuracy;
      let currentLocStatus = latestCoordsRef.current.locationStatus;

      try {
        const fresh = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 6000
        });
        currentLat = fresh.coords.latitude;
        currentLng = fresh.coords.longitude;
        currentAccuracy = typeof fresh.coords.accuracy === 'number' ? fresh.coords.accuracy : null;
        currentLocStatus = currentAccuracy != null && currentAccuracy > 100 ? 'inaccurate' : 'available';
        latestCoordsRef.current = {
          lat: currentLat,
          lng: currentLng,
          accuracy: currentAccuracy,
          locationStatus: currentLocStatus
        };
      } catch {
        // Fallback to latest watched position or explicit missing-location status
      }

      const nowMs = Date.now();
      const unixTs = Math.floor(nowMs / 1000);
      const pingIdemKey = buildSosIdempotencyKey(activeAlertId, 'ping', unixTs, 'track');
      const gatewayNumber = getHeroGatewayNumber();
      let smsOk = false;
      let httpOk = false;
      let nextDeliveryState: SafeWalkDeliveryState = 'awaiting_backend_confirmation';
      let lastChannel: 'HTTPS Direct' | 'Gateway SMS' | 'Offline Queue' = 'Offline Queue';

      // Always transmit 30s live GPS update via SMS to the HERO Receiver number (+919704915150)
      if (SosSms && gatewayNumber) {
        const smsPayload = formatHeroSosPayload({
          alertId: activeAlertId,
          lat: currentLat,
          lng: currentLng,
          trigger: activeAlertTrigger,
          userPhone: activeAlertPhone,
          unixTimestamp: unixTs
        });
        try {
          await SosSms.sendEmergencySms({
            phoneNumbers: [gatewayNumber],
            message: smsPayload,
            alertId: activeAlertId,
            isGatewayUpdate: true
          });
          smsOk = true;
          lastChannel = 'Gateway SMS';
          nextDeliveryState = 'submitted_to_sms';
        } catch (err) {
          console.warn('Gateway SMS 30s update failed:', err);
        }
      }

      // Also mirror live GPS update over HTTPS when mobile data / Wi-Fi is available
      if (isOnlineRef.current) {
        const httpRes = await sendHeroSosHttpPing({
          alertId: activeAlertId,
          lat: currentLat,
          lng: currentLng,
          trigger: activeAlertTrigger,
          userPhone: activeAlertPhone,
          timestamp: nowMs,
          capturedAt: nowMs,
          status: 'ping',
          idempotencyKey: pingIdemKey,
          locationAccuracy: currentAccuracy,
          locationStatus: currentLocStatus
        });
        if (httpRes.ok && httpRes.acknowledged) {
          httpOk = true;
          lastChannel = 'HTTPS Direct';
          nextDeliveryState = 'backend_received';
        }
      }

      setActiveSos(prev =>
        prev && prev.alertId === activeAlertId
          ? {
              ...prev,
              lastPingAt: nowMs,
              pingCount: prev.pingCount + 1,
              lastChannel,
              httpsConfirmed: prev.httpsConfirmed || httpOk,
              smsSubmitted: prev.smsSubmitted || smsOk,
              deliveryState: prev.httpsConfirmed || httpOk ? 'backend_received' : nextDeliveryState
            }
          : prev
      );
    };

    const intervalId = setInterval(() => {
      void sendPeriodicPing();
    }, TRACKING_INTERVAL_MS);

    return () => clearInterval(intervalId);
  }, [activeAlertId, activeAlertTrigger, activeAlertPhone]);

  // Handle App State Changes
  useEffect(() => {
    const setupListener = async () => {
      const handle = await App.addListener('appStateChange', ({ isActive }) => {
        if (!isActive && (guardianActive || activeSos)) {
          console.log('Safe Walk: Running in background mode');
        }
      });
      return handle;
    };

    const handlePromise = setupListener();

    return () => {
      handlePromise.then(handle => handle.remove());
    };
  }, [guardianActive, activeSos]);

  const handleTrigger = useCallback((type: EmergencyTrigger) => {
    if (!hasMinimumContacts) {
      toast.error('Add contacts to enable Guardian Mode');
      return;
    }
    setCurrentTrigger(type);
    setShowCountdown(true);

    const triggerHaptics = async () => {
      if (type === 'accident') {
        await Haptics.vibrate({ duration: 10000 });
      } else {
        await Haptics.impact({ style: ImpactStyle.Heavy });
        setTimeout(() => Haptics.impact({ style: ImpactStyle.Heavy }), 300);
        setTimeout(() => Haptics.impact({ style: ImpactStyle.Heavy }), 600);
      }
    };
    triggerHaptics();
  }, [hasMinimumContacts]);

  const handlePanicPress = () => handleTrigger('manual');

  useCrashDetection({
    isActive: guardianActive,
    onCrashDetected: () => handleTrigger('accident')
  });

  useVoiceTrigger({
    isActive: guardianActive,
    onTrigger: () => handleTrigger('voice')
  });

  const handleCountdownCancel = useCallback(() => {
    setShowCountdown(false);
    toast.success('Emergency cancelled. Stay safe!');
  }, []);

  const handleCountdownComplete = useCallback(async () => {
    setShowCountdown(false);

    if (isSending) {
      console.log('SMS already sending, ignoring duplicate trigger');
      return;
    }
    setIsSending(true);

    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id || 'anonymous';
    const userName = session?.user?.user_metadata?.full_name || 'A Safety Net User';
    const userPhone = await resolveCitizenPhone(session?.user?.phone);
    const alertId = crypto.randomUUID();
    const gatewayNumber = getHeroGatewayNumber();

    // Ensure fresh or last-known GPS coordinates before building SOS payloads
    let resolvedLat = latitude;
    let resolvedLng = longitude;
    let resolvedAccuracy = accuracy;
    let resolvedLocationStatus: LocationStatus = locationStatus;

    const isMissingOrZero = (la: number | null, ln: number | null) =>
      la == null || ln == null || (Math.abs(la) < 0.0001 && Math.abs(ln) < 0.0001);

    if (isMissingOrZero(resolvedLat, resolvedLng)) {
      try {
        const fresh = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 3500,
          maximumAge: 60000
        });
        if (!isMissingOrZero(fresh.coords.latitude, fresh.coords.longitude)) {
          resolvedLat = fresh.coords.latitude;
          resolvedLng = fresh.coords.longitude;
          resolvedAccuracy = typeof fresh.coords.accuracy === 'number' ? fresh.coords.accuracy : null;
          resolvedLocationStatus =
            resolvedAccuracy != null && resolvedAccuracy > 100 ? 'inaccurate' : 'available';
          latestCoordsRef.current = {
            lat: resolvedLat,
            lng: resolvedLng,
            accuracy: resolvedAccuracy,
            locationStatus: resolvedLocationStatus
          };
        }
      } catch {
        try {
          const cachedRaw = localStorage.getItem('safewalk_last_known_coords');
          if (cachedRaw) {
            const cached = JSON.parse(cachedRaw);
            if (!isMissingOrZero(cached?.lat ?? null, cached?.lng ?? null)) {
              resolvedLat = Number(cached.lat);
              resolvedLng = Number(cached.lng);
              resolvedAccuracy = typeof cached.accuracy === 'number' ? cached.accuracy : null;
              resolvedLocationStatus = 'available';
            }
          }
        } catch {
          // ignore cache parse errors
        }
      }
    }

    // Start Voice Recording evidence
    try {
      const { value: hasPermission } = await VoiceRecorder.hasAudioRecordingPermission();
      if (!hasPermission) {
        await VoiceRecorder.requestAudioRecordingPermission();
      }

      const result = await VoiceRecorder.startRecording();
      if (result.value) {
        setTimeout(async () => {
          try {
            const recording = await VoiceRecorder.stopRecording();
            const fileName = `emergency_${alertId}.wav`;
            const fileRes = await Filesystem.writeFile({
              path: fileName,
              data: recording.value.recordDataBase64,
              directory: Directory.Data,
            });

            const history = JSON.parse(localStorage.getItem('guardian_sos_history') || '[]');
            const updatedHistory = history.map((e: EmergencyEvent) =>
              e.id === alertId ? { ...e, recordingPath: fileRes.uri, audioDurationSec: 10 } : e
            );
            localStorage.setItem('guardian_sos_history', JSON.stringify(updatedHistory));
          } catch (e) {
            console.error('Failed to save voice evidence:', e);
          }
        }, 10000);
      }
    } catch (e) {
      console.error('Voice recording failed to start:', e);
    }

    // Start 5s Front + 5s Back camera capture (simultaneous where supported, sequential fallback)
    DualMedia.captureDualEvidence({ alertId, durationMs: 5000 })
      .then((res) => {
        try {
          const history = JSON.parse(localStorage.getItem('guardian_sos_history') || '[]');
          const updatedHistory = history.map((e: EmergencyEvent) =>
            e.id === alertId
              ? {
                  ...e,
                  videoPaths: {
                    front: res.frontPath,
                    back: res.backPath,
                    mode: res.mode,
                  },
                }
              : e
          );
          localStorage.setItem('guardian_sos_history', JSON.stringify(updatedHistory));
        } catch (err) {
          console.error('Failed to persist dual video evidence:', err);
        }
      })
      .catch((e) => {
        console.warn('Dual camera capture skipped/unavailable:', e);
      });

    const capturedNowMs = Date.now();
    const unixTimestamp = Math.floor(capturedNowMs / 1000);
    const initialIdempotencyKey = buildSosIdempotencyKey(alertId, 'ping', unixTimestamp, 'init');

    const event: EmergencyEvent = {
      id: alertId,
      userId,
      userPhone,
      trigger: currentTrigger,
      latitude: resolvedLat,
      longitude: resolvedLng,
      locationAccuracy: resolvedAccuracy,
      locationStatus: resolvedLocationStatus,
      timestamp: new Date(capturedNowMs).toISOString(),
      capturedAtMs: capturedNowMs,
      idempotencyKey: initialIdempotencyKey,
      sosStatus: 'ping',
      retryCount: 0,
      deliveryState: 'sending',
      status: 'pending',
      offlineQueued: !isOnline,
      message: `🆘 [HELP NEEDED] - Safety Net Alert!\n${userName} is in an emergency.\n\n📍 Live Location: ${
        resolvedLat != null && resolvedLng != null
          ? `https://maps.google.com/?q=${resolvedLat.toFixed(6)},${resolvedLng.toFixed(6)}`
          : getGoogleMapsLink() || `Location ${resolvedLocationStatus}`
      }\n\n🕒 Time: ${new Date(capturedNowMs).toLocaleString()}`,
      logEntries: [
        {
          timestamp: new Date(capturedNowMs).toISOString(),
          latitude: resolvedLat,
          longitude: resolvedLng,
          event: `SOS Triggered via ${currentTrigger} (Alert ID: ${alertId})`
        }
      ]
    };

    const existingHistory = JSON.parse(localStorage.getItem('guardian_sos_history') || '[]');
    localStorage.setItem('guardian_sos_history', JSON.stringify([event, ...existingHistory]));

    const gatewayPayload = formatHeroSosPayload({
      alertId,
      lat: resolvedLat,
      lng: resolvedLng,
      trigger: currentTrigger,
      userPhone,
      unixTimestamp
    });

    try {
      const phoneNumbers = (contacts || []).map(c => c.phone.replace(/\s/g, '')).filter(Boolean);
      toast.loading('SOS prepared & sending...');

      // 1. Initial human-readable SMS to ALL selected personal contacts (initial dispatch only)
      if (phoneNumbers.length > 0 && SosSms) {
        await SosSms.sendEmergencySms({
          phoneNumbers,
          message: event.message,
          alertId,
          isGatewayUpdate: false
        }).catch(err => console.error('Contacts SMS dispatch warning:', err));
      }

      // 2. Transmit compact HERO-SOS SMS (<= 160 chars) to HERO Receiver number (+919704915150)
      let smsSubmitted = false;
      if (SosSms && gatewayNumber) {
        try {
          await SosSms.sendEmergencySms({
            phoneNumbers: [gatewayNumber],
            message: gatewayPayload,
            alertId,
            isGatewayUpdate: false
          });
          smsSubmitted = true;
        } catch (err) {
          console.error('Gateway SMS dispatch warning:', err);
        }
      }

      // 3. Transmit HTTPS beacon directly when online & evaluate actual backend acknowledgement
      let httpsConfirmed = false;
      let backendIncidentId: string | undefined;
      let routingStatus: string | undefined;
      let lastError: string | null = null;

      if (isOnline) {
        const httpRes = await sendHeroSosHttpPing({
          alertId,
          lat: resolvedLat,
          lng: resolvedLng,
          trigger: currentTrigger,
          userPhone,
          timestamp: capturedNowMs,
          capturedAt: capturedNowMs,
          status: 'ping',
          idempotencyKey: initialIdempotencyKey,
          locationAccuracy: resolvedAccuracy,
          locationStatus: resolvedLocationStatus
        });
        if (httpRes.ok && httpRes.acknowledged) {
          httpsConfirmed = true;
          backendIncidentId = httpRes.incidentId;
          routingStatus = httpRes.routingStatus;
        } else {
          lastError = httpRes.error || 'Awaiting backend confirmation';
          if (!httpRes.conflict) {
            upsertQueueItem({ ...event, status: 'pending', deliveryState: 'awaiting_backend_confirmation', lastError });
          }
        }
      } else {
        upsertQueueItem({
          ...event,
          status: 'pending',
          deliveryState: smsSubmitted ? 'submitted_to_sms' : 'awaiting_backend_confirmation',
          lastError: 'Offline — queued for automatic HTTPS sync'
        });
      }

      const finalDeliveryState: SafeWalkDeliveryState = httpsConfirmed
        ? 'backend_received'
        : smsSubmitted
          ? 'submitted_to_sms'
          : isOnline
            ? 'failed'
            : 'awaiting_backend_confirmation';

      const initialChannel: 'HTTPS Direct' | 'Gateway SMS' | 'Offline Queue' = httpsConfirmed
        ? 'HTTPS Direct'
        : smsSubmitted
          ? 'Gateway SMS'
          : 'Offline Queue';

      setActiveSos({
        alertId,
        trigger: currentTrigger,
        userPhone,
        initialIdempotencyKey,
        startedAt: capturedNowMs,
        lastPingAt: capturedNowMs,
        pingCount: 1,
        lastChannel: initialChannel,
        deliveryState: finalDeliveryState,
        httpsConfirmed,
        smsSubmitted,
        backendIncidentId,
        routingStatus,
        lastError
      });

      toast.dismiss();
      if (httpsConfirmed) {
        toast.success('Received by HERO backend. Live 30s location tracking active.');
      } else if (smsSubmitted) {
        toast.info('Submitted to device SMS service — awaiting HERO backend confirmation.');
      } else {
        toast.error('Direct delivery failed or offline — SOS queued for automatic retry.');
      }
    } catch (error: unknown) {
      console.error('Alert System Error:', error);
      toast.dismiss();
      const msg = error instanceof Error ? error.message : 'Unknown error';
      toast.error(`Delivery failed: ${msg}`);
      upsertQueueItem({ ...event, status: 'failed', deliveryState: 'failed', lastError: msg });
    } finally {
      setIsSending(false);
    }
  }, [currentTrigger, latitude, longitude, accuracy, locationStatus, isOnline, getGoogleMapsLink, upsertQueueItem, contacts, isSending]);

  const handleCountdownCompleteRef = useRef(handleCountdownComplete);
  useEffect(() => {
    handleCountdownCompleteRef.current = handleCountdownComplete;
  }, [handleCountdownComplete]);

  useEffect(() => {
    let listenerHandle: { remove: () => Promise<void> } | null = null;
    let appStateHandle: { remove: () => Promise<void> } | null = null;

    const refreshVolumeSosState = async () => {
      try {
        const status = await VolumeSos.isAccessibilityEnabled();
        setVolumeSosEnabled(Boolean(status.enabled));
        if (status.model) setDeviceModel(status.model.toUpperCase());
        const pending = await VolumeSos.consumePendingSosTrigger();
        if (pending?.triggered && !activeSos && !isSending) {
          toast.warning('3x Volume SOS activated!');
          void handleCountdownCompleteRef.current();
        }
      } catch {
        // Web browser fallback
      }
    };

    void refreshVolumeSosState();

    VolumeSos.addListener('volumeSosTriggered', () => {
      if (!activeSos && !isSending) {
        toast.warning('3x Volume SOS activated!');
        void handleCountdownCompleteRef.current();
      }
    })
      .then(h => {
        listenerHandle = h;
      })
      .catch(() => {});

    App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        void refreshVolumeSosState();
      }
    })
      .then(h => {
        appStateHandle = h;
      })
      .catch(() => {});

    return () => {
      void listenerHandle?.remove();
      void appStateHandle?.remove();
    };
  }, [activeSos, isSending]);

  const handleManualRetryDelivery = useCallback(async () => {
    if (!activeSos) return;
    const nowMs = Date.now();
    const res = await sendHeroSosHttpPing({
      alertId: activeSos.alertId,
      lat: latestCoordsRef.current.lat,
      lng: latestCoordsRef.current.lng,
      trigger: activeSos.trigger,
      userPhone: activeSos.userPhone,
      timestamp: activeSos.startedAt,
      capturedAt: activeSos.startedAt,
      status: 'ping',
      idempotencyKey: activeSos.initialIdempotencyKey,
      locationAccuracy: latestCoordsRef.current.accuracy,
      locationStatus: latestCoordsRef.current.locationStatus
    });
    if (res.ok && res.acknowledged) {
      removeFromQueue(activeSos.alertId, activeSos.initialIdempotencyKey);
      setActiveSos(prev =>
        prev
          ? {
              ...prev,
              httpsConfirmed: true,
              deliveryState: 'backend_received',
              lastChannel: 'HTTPS Direct',
              lastPingAt: nowMs,
              backendIncidentId: res.incidentId || prev.backendIncidentId,
              routingStatus: res.routingStatus || prev.routingStatus,
              lastError: null
            }
          : prev
      );
      toast.success('Received by HERO backend.');
    } else {
      setActiveSos(prev => (prev ? { ...prev, lastError: res.error || 'Retry failed' } : prev));
      toast.error(`Retry pending: ${res.error || 'Backend unreachable'}`);
    }
  }, [activeSos, removeFromQueue]);

  const handleStopSos = useCallback(async () => {
    if (!activeSos || isStoppingSos) return;
    setIsStoppingSos(true);
    const stopNowMs = Date.now();
    const stopUnix = Math.floor(stopNowMs / 1000);
    const stopIdemKey = buildSosIdempotencyKey(activeSos.alertId, 'stop', stopUnix, 'safe');
    const gatewayNumber = getHeroGatewayNumber();
    const stopPayload = formatHeroStopPayload({
      alertId: activeSos.alertId,
      unixTimestamp: stopUnix
    });

    try {
      let stoppedViaHttp = false;
      if (isOnlineRef.current) {
        const res = await sendHeroSosHttpPing({
          alertId: activeSos.alertId,
          lat: latestCoordsRef.current.lat,
          lng: latestCoordsRef.current.lng,
          trigger: activeSos.trigger,
          userPhone: activeSos.userPhone,
          timestamp: stopNowMs,
          capturedAt: stopNowMs,
          status: 'stop',
          idempotencyKey: stopIdemKey,
          locationAccuracy: latestCoordsRef.current.accuracy,
          locationStatus: latestCoordsRef.current.locationStatus
        });
        stoppedViaHttp = res.ok && res.acknowledged;
      }

      if (!stoppedViaHttp) {
        upsertQueueItem({
          id: activeSos.alertId,
          userId: 'citizen',
          userPhone: activeSos.userPhone,
          trigger: activeSos.trigger,
          latitude: latestCoordsRef.current.lat,
          longitude: latestCoordsRef.current.lng,
          locationAccuracy: latestCoordsRef.current.accuracy,
          locationStatus: latestCoordsRef.current.locationStatus,
          timestamp: new Date(stopNowMs).toISOString(),
          capturedAtMs: stopNowMs,
          idempotencyKey: stopIdemKey,
          sosStatus: 'stop',
          deliveryState: 'awaiting_backend_confirmation',
          status: 'pending',
          offlineQueued: true,
          message: stopPayload
        });
      }

      let smsStopSent = false;
      if (SosSms?.stopEmergencyService) {
        try {
          await SosSms.stopEmergencyService({
            alertId: activeSos.alertId,
            gatewayNumber,
            stopMessage: stopPayload
          });
          smsStopSent = true;
        } catch {}
      } else if (SosSms) {
        try {
          await SosSms.sendEmergencySms({
            phoneNumbers: [gatewayNumber],
            message: stopPayload,
            alertId: activeSos.alertId,
            isGatewayUpdate: true
          });
          smsStopSent = true;
        } catch {}
      }

      setActiveSos(null);
      if (stoppedViaHttp) {
        toast.success('Safe signal received by HERO backend.');
      } else if (smsStopSent) {
        toast.info('Stop SMS submitted — awaiting backend confirmation.');
      } else {
        toast.warning('Tracking stopped locally; Safe signal queued to sync when online.');
      }
    } finally {
      setIsStoppingSos(false);
    }
  }, [activeSos, isStoppingSos, upsertQueueItem]);

  return (
    <div className="flex flex-col bg-background min-h-full">
      {/* Header - Safe Walk Branding */}
      <header className="px-5 pt-safe pb-4 border-b border-border/10 bg-background/60 backdrop-blur-xl sticky top-0 z-50">
        <div className="pt-4 flex items-center justify-between mb-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center border border-primary/20 overflow-hidden shadow-glow-red/20">
              <img src="/logo.png" alt="Safe Walk" className="w-full h-full object-cover" />
            </div>
            <div>
              <h1 className="text-xl font-black tracking-tight text-foreground uppercase leading-none">
                Safe <span className="text-primary italic">Walk</span>
              </h1>
              <p className="text-[9px] text-muted-foreground font-extrabold tracking-[0.2em] uppercase opacity-60">
                Secure Protocol
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div
              className={`px-2 py-1 rounded-lg border transition-all duration-500 ${
                activeSos
                  ? 'bg-destructive/15 border-destructive/30'
                  : guardianActive
                    ? 'bg-primary/10 border-primary/20'
                    : 'bg-muted/30 border-border/50'
              }`}
            >
              <span
                className={`text-[9px] font-black uppercase tracking-tight ${
                  activeSos ? 'text-destructive' : guardianActive ? 'text-primary' : 'text-muted-foreground'
                }`}
              >
                {activeSos ? 'SOS Live' : guardianActive ? 'Armed' : 'Standby'}
              </span>
            </div>
            <div
              className={`w-3 h-3 rounded-full ${
                activeSos
                  ? 'bg-destructive animate-ping'
                  : guardianActive
                    ? 'bg-primary shadow-glow-red animate-pulse'
                    : 'bg-muted'
              }`}
            />
          </div>
        </div>
        <StatusBar
          isOnline={isOnline}
          isListening={guardianActive || Boolean(activeSos)}
          locationEnabled={hasLocation}
          guardianActive={guardianActive || Boolean(activeSos)}
        />
      </header>

      {/* Main content */}
      <main className="flex flex-col items-center justify-center p-6 pb-28 space-y-8 overflow-y-auto">
        <div
          className={`fixed inset-0 bg-primary/5 transition-opacity duration-700 pointer-events-none ${
            guardianActive || activeSos ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {activeSos && (
          <section
            aria-label="Active SOS Telemetry Tracker"
            className="w-full max-w-xs z-10 glass-card rounded-3xl p-4 border-2 border-destructive/40 bg-destructive/10 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-destructive animate-ping" />
                <span className="text-xs font-black uppercase tracking-wider text-destructive">
                  HERO 30s Live SOS Active
                </span>
              </div>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-background/70 text-foreground">
                #{activeSos.pingCount}
              </span>
            </div>

            <div className="text-[11px] space-y-1 text-muted-foreground font-mono">
              <div className="flex justify-between">
                <span>Alert ID:</span>
                <span className="font-bold text-foreground">{activeSos.alertId.slice(0, 12)}…</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery Status:</span>
                <span className="font-bold text-foreground">
                  {activeSos.httpsConfirmed
                    ? 'Received by HERO backend'
                    : activeSos.smsSubmitted
                      ? 'Submitted via SMS (Awaiting Ack)'
                      : activeSos.deliveryState === 'unknown'
                        ? 'Outcome Unknown (Retry Queued)'
                        : activeSos.deliveryState === 'failed'
                          ? 'Delivery Failed (Queued)'
                          : 'Awaiting Confirmation'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>GPS State:</span>
                <span className="font-bold text-foreground">
                  {hasLocation ? `${locationStatus} (${accuracy ? `${Math.round(accuracy)}m` : 'GPS'})` : locationStatus}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Last Ping:</span>
                <span className="font-bold text-foreground">
                  {new Date(activeSos.lastPingAt).toLocaleTimeString()}
                </span>
              </div>
            </div>

            {!activeSos.httpsConfirmed && (
              <button
                type="button"
                onClick={handleManualRetryDelivery}
                className="w-full py-2 px-3 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-200 font-bold text-[11px] uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Backend Delivery
              </button>
            )}

            <button
              type="button"
              onClick={handleStopSos}
              disabled={isStoppingSos}
              className="w-full py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-md transition active:scale-95 disabled:opacity-60 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <Square className="w-3 h-3 fill-current" />
              {isStoppingSos ? 'Stopping SOS...' : "I'm Safe / Stop SOS"}
            </button>
          </section>
        )}

        {/* SOS Action Area */}
        <div className="relative flex flex-col items-center gap-16 w-full max-w-xs z-10 mr-1.5">
          <div className="relative group">
            <div
              className={`absolute -inset-10 rounded-full bg-primary/10 blur-3xl transition-all duration-1000 ${
                guardianActive || activeSos ? 'scale-150 opacity-100 pulse-ring' : 'scale-75 opacity-0'
              }`}
            />
            <PanicButton onTrigger={handlePanicPress} disabled={false} />
          </div>

          <div className="w-full space-y-6">
            <button
              onClick={() => setGuardianActive(!guardianActive)}
              className={`w-full px-8 py-5 rounded-[2.5rem] font-black text-lg transition-all duration-500 shadow-premium active:scale-95 border-4 ${
                guardianActive
                  ? 'bg-primary text-primary-foreground border-primary/20 shadow-glow-red'
                  : 'bg-card text-foreground border-border hover:bg-muted/50'
              }`}
            >
              {guardianActive ? '🛡️ SYSTEM ARMED' : 'ARM SYSTEM'}
            </button>

            <div className="grid grid-cols-1 gap-4 w-full">
              <div className="glass-card rounded-[2.2rem] p-5 flex items-center gap-4 border border-primary/5">
                <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center border border-primary/20">
                  <Users className="w-7 h-7 text-primary" />
                </div>
                <div className="flex-1">
                  <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Active Nodes</p>
                  <p className="text-xl font-black text-foreground">{contacts.length} SECURE</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="glass-card rounded-[2.2rem] p-4 flex flex-col justify-between border border-primary/5 min-h-[100px]">
                  <div className="flex items-start justify-between">
                    <Battery className={`w-6 h-6 ${sensors.isCharging ? 'text-green-500' : 'text-primary'}`} />
                    <span className="text-[10px] font-black text-muted-foreground uppercase">Power</span>
                  </div>
                  <p className="text-xl font-black text-foreground">
                    {sensors.batteryLevel !== null ? `${sensors.batteryLevel}%` : '--'}
                    {sensors.isCharging && <span className="text-xs ml-1 text-green-500">⚡</span>}
                  </p>
                </div>
                <div className="glass-card rounded-[2.2rem] p-4 flex flex-col justify-between border border-primary/5 min-h-[100px]">
                  <div className="flex items-start justify-between">
                    <Gauge className="w-6 h-6 text-primary" />
                    <span className="text-[10px] font-black text-muted-foreground uppercase">Pressure</span>
                  </div>
                  <p className="text-xl font-black text-foreground">
                    {sensors.pressure ? `${Math.round(sensors.pressure)} hPa` : '--'}
                  </p>
                </div>
              </div>

              {/* Volume Button 3x Screen-Off SOS Card */}
              <div className="glass-card rounded-[2.2rem] p-5 border border-primary/10 space-y-3">
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-2xl bg-blue-500/10 text-blue-600 flex items-center justify-center font-black text-sm shrink-0">
                    3x
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
                      Volume Button SOS
                    </h3>
                    <p className="text-[11px] font-medium text-muted-foreground">
                      Press Volume 3 times rapidly anytime
                    </p>
                  </div>
                </div>
                {volumeSosEnabled ? (
                  <div className="w-full py-2.5 px-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-2">
                    <CheckCircle2 className="w-4 h-4" />
                    Screen-Off Active ({deviceModel})
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => VolumeSos.openAccessibilitySettings().catch(() => toast.error('Open Settings > Accessibility > Installed apps > SafeWalk HERO'))}
                    className="w-full py-2.5 px-4 rounded-2xl bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/20 text-blue-700 text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-2 transition"
                  >
                    <SettingsIcon className="w-4 h-4" />
                    Enable for Screen-Off ({deviceModel})
                  </button>
                )}
              </div>

              {!isOnline && (
                <div className="glass-card rounded-[2.2rem] p-5 flex items-center gap-4 border-destructive/20 animate-pulse">
                  <div className="w-14 h-14 rounded-2xl bg-destructive/10 flex items-center justify-center border border-destructive/20">
                    <Radio className="w-8 h-8 text-destructive" />
                  </div>
                  <div className="flex-1">
                    <p className="text-[10px] font-black text-destructive uppercase tracking-widest">Network Drop</p>
                    <p className="text-[10px] text-muted-foreground font-bold uppercase">Gateway SMS Relay</p>
                  </div>
                </div>
              )}
            </div>

            <EmergencyHelplines />
          </div>
        </div>
      </main>

      <OfflineIndicator pendingCount={pendingCount} isOnline={isOnline} />
      <CountdownModal
        isOpen={showCountdown}
        onCancel={handleCountdownCancel}
        onComplete={handleCountdownComplete}
        triggerType={currentTrigger}
      />
    </div>
  );
};

export default Home;
