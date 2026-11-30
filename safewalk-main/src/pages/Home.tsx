import { useState, useCallback, useEffect, useRef } from 'react';
import { PanicButton } from '@/components/PanicButton';
import { StatusBar } from '@/components/StatusBar';
import { CountdownModal } from '@/components/CountdownModal';
import { OfflineIndicator } from '@/components/OfflineIndicator';
import { EmergencyHelplines } from '@/components/EmergencyHelplines';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useOfflineQueue } from '@/hooks/useOfflineQueue';
import { useLocation } from '@/hooks/useLocation';
import { useEmergencyContacts } from '@/hooks/useEmergencyContacts';
import { useSensors } from '@/hooks/useSensors';
import SosSms from '@/plugins/SosSmsPlugin';
import type { EmergencyTrigger, EmergencyEvent } from '@/types/emergency';
import { toast } from 'sonner';
import { Users, Radio, Battery, Gauge, ShieldCheck, Square } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Geolocation } from '@capacitor/geolocation';
import { getHeroGatewayNumber } from '@/config/heroConfig';
import { formatHeroSosPayload, formatHeroStopPayload } from '@/utils/heroProtocol';
import { resolveCitizenPhone, sendHeroSosHttpPing } from '@/services/heroSosRelay';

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
  startedAt: number;
  lastPingAt: number;
  pingCount: number;
  lastChannel: 'HTTPS Direct' | 'Gateway SMS';
}

const Home = () => {
  const [guardianActive, setGuardianActive] = useState(false);
  const [showCountdown, setShowCountdown] = useState(false);
  const [currentTrigger, setCurrentTrigger] = useState<EmergencyTrigger>('manual');
  const [isSending, setIsSending] = useState(false); // Prevent duplicate initial dispatches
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
  const { pendingCount, addToQueue } = useOfflineQueue();
  const { latitude, longitude, getGoogleMapsLink, hasLocation } = useLocation();
  const { contacts, hasMinimumContacts } = useEmergencyContacts();
  const sensors = useSensors();

  const latestCoordsRef = useRef<{ lat: number | null; lng: number | null }>({
    lat: latitude,
    lng: longitude
  });
  useEffect(() => {
    latestCoordsRef.current = { lat: latitude, lng: longitude };
  }, [latitude, longitude]);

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

  // Continuous 30-second location tracking loop (HTTPS if online, Gateway-only SMS if offline)
  useEffect(() => {
    if (!activeAlertId || !activeAlertTrigger || !activeAlertPhone) return;

    const sendPeriodicPing = async () => {
      let currentLat = latestCoordsRef.current.lat;
      let currentLng = latestCoordsRef.current.lng;

      try {
        const fresh = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 6000
        });
        currentLat = fresh.coords.latitude;
        currentLng = fresh.coords.longitude;
        latestCoordsRef.current = { lat: currentLat, lng: currentLng };
      } catch {
        // Fallback to latest watched position in latestCoordsRef
      }

      const unixTs = Math.floor(Date.now() / 1000);
      const gatewayNumber = getHeroGatewayNumber();
      let deliveredChannel: 'HTTPS Direct' | 'Gateway SMS' = 'Gateway SMS';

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
        await SosSms.sendEmergencySms({
          phoneNumbers: [gatewayNumber],
          message: smsPayload,
          alertId: activeAlertId,
          isGatewayUpdate: true
        }).catch(err => console.warn('Gateway SMS 30s update failed:', err));
      }

      // Also mirror live GPS update over HTTPS when mobile data / Wi-Fi is available
      if (isOnlineRef.current) {
        const httpRes = await sendHeroSosHttpPing({
          alertId: activeAlertId,
          lat: currentLat,
          lng: currentLng,
          trigger: activeAlertTrigger,
          userPhone: activeAlertPhone,
          timestamp: unixTs,
          status: 'ping'
        });
        if (httpRes.ok) {
          deliveredChannel = 'HTTPS Direct';
        }
      }

      setActiveSos(prev =>
        prev && prev.alertId === activeAlertId
          ? {
              ...prev,
              lastPingAt: Date.now(),
              pingCount: prev.pingCount + 1,
              lastChannel: deliveredChannel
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
    const unixTimestamp = Math.floor(Date.now() / 1000);
    const gatewayNumber = getHeroGatewayNumber();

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
              e.id === alertId ? { ...e, recordingPath: fileRes.uri } : e
            );
            localStorage.setItem('guardian_sos_history', JSON.stringify(updatedHistory));
          } catch (e) {
            console.error('Failed to save voice evidence:', e);
          }
        }, 60000);
      }
    } catch (e) {
      console.error('Voice recording failed to start:', e);
    }

    const event: EmergencyEvent = {
      id: alertId,
      userId,
      trigger: currentTrigger,
      latitude,
      longitude,
      timestamp: new Date().toISOString(),
      status: 'pending',
      offlineQueued: !isOnline,
      message: `🆘 [HELP NEEDED] - Safety Net Alert!\n${userName} is in an emergency.\n\n📍 Live Location: ${getGoogleMapsLink() || 'Location unavailable'}\n\n🕒 Time: ${new Date().toLocaleString()}`,
      logEntries: [
        {
          timestamp: new Date().toISOString(),
          latitude,
          longitude,
          event: `SOS Triggered via ${currentTrigger} (Alert ID: ${alertId})`
        }
      ]
    };

    const existingHistory = JSON.parse(localStorage.getItem('guardian_sos_history') || '[]');
    localStorage.setItem('guardian_sos_history', JSON.stringify([event, ...existingHistory]));

    const gatewayPayload = formatHeroSosPayload({
      alertId,
      lat: latitude,
      lng: longitude,
      trigger: currentTrigger,
      userPhone,
      unixTimestamp
    });

    try {
      const phoneNumbers = (contacts || []).map(c => c.phone.replace(/\s/g, '')).filter(Boolean);
      toast.loading('Initiating Dual SOS Protocol (Contacts + HERO Command)...');

      // 1. Initial human-readable SMS to ALL selected personal contacts (initial dispatch only)
      if (phoneNumbers.length > 0 && SosSms) {
        await SosSms.sendEmergencySms({
          phoneNumbers,
          message: event.message,
          alertId,
          isGatewayUpdate: false
        }).catch(err => console.error('Contacts SMS dispatch warning:', err));
      }

      // 2. Always send compact HERO-SOS SMS (<= 160 chars) to HERO Receiver number (+919704915150)
      let initialChannel: 'HTTPS Direct' | 'Gateway SMS' = 'Gateway SMS';
      if (SosSms && gatewayNumber) {
        await SosSms.sendEmergencySms({
          phoneNumbers: [gatewayNumber],
          message: gatewayPayload,
          alertId,
          isGatewayUpdate: false
        }).catch(err => console.error('Gateway SMS dispatch warning:', err));
      }

      // 3. Also transmit HTTPS beacon in parallel when online
      if (isOnline) {
        const httpRes = await sendHeroSosHttpPing({
          alertId,
          lat: latitude,
          lng: longitude,
          trigger: currentTrigger,
          userPhone,
          timestamp: unixTimestamp,
          status: 'ping'
        });
        if (httpRes.ok) {
          initialChannel = 'HTTPS Direct';
        }
      }

      setActiveSos({
        alertId,
        trigger: currentTrigger,
        userPhone,
        startedAt: Date.now(),
        lastPingAt: Date.now(),
        pingCount: 1,
        lastChannel: initialChannel
      });

      toast.dismiss();
      toast.success(
        `SOS active! Initial SMS sent & 30s HERO tracking started via ${initialChannel}.`
      );
    } catch (error: unknown) {
      console.error('Alert System Error:', error);
      toast.dismiss();
      toast.error(`Alert Error: ${error instanceof Error ? error.message : 'Unknown'}`);
      if (!isOnline) addToQueue(event);
    } finally {
      setIsSending(false);
    }
  }, [currentTrigger, latitude, longitude, isOnline, getGoogleMapsLink, addToQueue, contacts, isSending]);

  const handleStopSos = useCallback(async () => {
    if (!activeSos || isStoppingSos) return;
    setIsStoppingSos(true);
    const stopUnix = Math.floor(Date.now() / 1000);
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
          timestamp: stopUnix,
          status: 'stop'
        });
        stoppedViaHttp = res.ok;
      }

      if (SosSms?.stopEmergencyService) {
        await SosSms.stopEmergencyService({
          alertId: activeSos.alertId,
          gatewayNumber,
          stopMessage: stopPayload
        }).catch(() => {});
      } else if (SosSms) {
        await SosSms.sendEmergencySms({
          phoneNumbers: [gatewayNumber],
          message: stopPayload,
          alertId: activeSos.alertId,
          isGatewayUpdate: true
        }).catch(() => {});
      }

      setActiveSos(null);
      toast.success('SOS tracking stopped. HERO Command has been notified you marked Safe.');
    } finally {
      setIsStoppingSos(false);
    }
  }, [activeSos, isStoppingSos]);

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
      <main className="flex flex-col items-center justify-center p-6 space-y-8 overflow-y-auto">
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
                <span>Route Mode:</span>
                <span className="font-bold text-foreground">{activeSos.lastChannel}</span>
              </div>
              <div className="flex justify-between">
                <span>Last Ping:</span>
                <span className="font-bold text-foreground">
                  {new Date(activeSos.lastPingAt).toLocaleTimeString()}
                </span>
              </div>
            </div>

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

      <OfflineIndicator pendingCount={pendingCount} />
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
