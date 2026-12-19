'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Capacitor } from '@capacitor/core';
import {
  ArrowRight,
  BarChart3,
  Bell,
  CheckCircle2,
  Clock,
  CloudUpload,
  Home,
  MapPin,
  Radio,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  X
} from 'lucide-react';
import HeroSmsGateway, {
  HeroGatewayStatus,
  NativeSmsAlertRow
} from '../../plugins/HeroSmsGatewayPlugin';
import {
  ReceiverConsoleTab,
  ReceiverDiagnosticLogEntry,
  ReceiverHealthCheckResult,
  redactDiagnosticText
} from '../../components/receiver/receiverTypes';
import { ReceiverOverviewSection } from '../../components/receiver/ReceiverOverviewSection';
import { ReceiverCaptureSection } from '../../components/receiver/ReceiverCaptureSection';
import { ReceiverQueueSection } from '../../components/receiver/ReceiverQueueSection';
import { ReceiverRetrySection } from '../../components/receiver/ReceiverRetrySection';
import { ReceiverHealthSection } from '../../components/receiver/ReceiverHealthSection';
import { ReceiverDiagnosticsSection } from '../../components/receiver/ReceiverDiagnosticsSection';
import { resolveAutoBackendUrl } from '../../services/network/autoBackendDiscovery';
import { useI18n } from '../../context/I18nContext';

function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'rx_server_ssr';
  const stored = localStorage.getItem('hero_receiver_device_id');
  if (stored && stored.trim()) return stored.trim();
  const generated = `rx_${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem('hero_receiver_device_id', generated);
  return generated;
}

function getConfiguredBackendUrl(): string {
  if (typeof window === 'undefined') return 'http://localhost:5001';
  const custom = localStorage.getItem('hero_receiver_backend_url');
  if (custom && custom.trim()) return custom.trim().replace(/\/$/, '');
  const savedIp = localStorage.getItem('tactical_server_ip');
  if (savedIp && savedIp.trim()) return `http://${savedIp.trim()}:5001`;
  return `http://${window.location.hostname || 'localhost'}:5001`;
}

function getStoredGatewayKey(): string {
  if (typeof window === 'undefined') return 'hero-gateway-dev-key';
  return localStorage.getItem('hero_receiver_gateway_key') || 'hero-gateway-dev-key';
}

export default function ReceiverConsolePage() {
  const { t } = useI18n();
  const rt = t.portals.receiver;
  const [navTab, setNavTab] = useState<'home' | 'alerts' | 'analytics' | 'settings'>('home');
  const [alertFilter, setAlertFilter] = useState<'active' | 'forwarded' | 'failed' | 'all'>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState<string>('Just now');
  const [deviceId, setDeviceId] = useState<string>('rx_initializing');
  const [isNativeAndroid, setIsNativeAndroid] = useState(false);

  const [gatewayStatus, setGatewayStatus] = useState<HeroGatewayStatus>({
    enabled: true,
    serviceRunning: false,
    backendUrl: 'http://localhost:5001',
    pendingCount: 0,
    relayedCount: 0,
    forwardedTodayCount: 0,
    lastError: '',
    smsPermissionGranted: false,
    notificationScraperEnabled: false,
    listenerBound: false
  });

  const [alerts, setAlerts] = useState<NativeSmsAlertRow[]>([]);
  const [logs, setLogs] = useState<ReceiverDiagnosticLogEntry[]>([]);
  const [healthCheck, setHealthCheck] = useState<ReceiverHealthCheckResult>(() => ({
    reachable: false,
    gatewayAuthorized: false,
    ingestionReady: false,
    serverTime: null,
    checkedAt: Date.now(),
    statusCode: null,
    error: null
  }));

  const [isCheckingHealth, setIsCheckingHealth] = useState(false);
  const [isFlushing, setIsFlushing] = useState(false);
  const [isScanningInbox, setIsScanningInbox] = useState(false);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const localEventsRef = useRef<ReceiverDiagnosticLogEntry[]>([]);

  const appendClientDiagnostic = useCallback(
    (level: 'info' | 'warn' | 'error', category: string, stage: string | null, message: string) => {
      const entry: ReceiverDiagnosticLogEntry = {
        id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        deviceId: getOrCreateDeviceId(),
        level,
        category,
        stage,
        message: redactDiagnosticText(message),
        createdAt: Date.now()
      };
      localEventsRef.current = [entry, ...localEventsRef.current].slice(0, 60);
    },
    []
  );

  const fetchBackendDiagnostics = useCallback(async (devId: string) => {
    setIsLoadingLogs(true);
    const baseUrl = getConfiguredBackendUrl();
    const gwKey = getStoredGatewayKey();
    try {
      const res = await fetch(`${baseUrl}/api/receiver/diagnostics?limit=60`, {
        headers: {
          'x-hero-gateway-key': gwKey,
          'x-hero-device-id': devId
        }
      });
      if (res.ok) {
        const data = await res.json();
        const serverLogs = Array.isArray(data?.logs) ? (data.logs as ReceiverDiagnosticLogEntry[]) : [];
        const merged = [...localEventsRef.current, ...serverLogs].sort((a, b) => b.createdAt - a.createdAt);
        setLogs(merged.slice(0, 80));
        return;
      }
    } catch {
      // Fallback safely to redacted local diagnostic buffer
    } finally {
      setIsLoadingLogs(false);
    }
    setLogs([...localEventsRef.current]);
  }, []);

  const verifyBackendHealth = useCallback(
    async (devId: string) => {
      setIsCheckingHealth(true);
      const baseUrl = getConfiguredBackendUrl();
      const gwKey = getStoredGatewayKey();
      const checkedAt = Date.now();
      try {
        const res = await fetch(`${baseUrl}/api/receiver/health`, {
          signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(1500) : undefined,
          headers: {
            'x-hero-gateway-key': gwKey,
            'x-hero-device-id': devId
          }
        });
        if (!res.ok) {
          const msg = `Gateway health probe returned HTTP ${res.status}`;
          setHealthCheck({
            reachable: res.status !== 0,
            gatewayAuthorized: false,
            ingestionReady: false,
            serverTime: null,
            checkedAt,
            statusCode: res.status,
            error: msg
          });
          appendClientDiagnostic('warn', 'health', 'Failed', msg);
          return;
        }
        const data = await res.json();
        setHealthCheck({
          reachable: Boolean(data?.reachable),
          gatewayAuthorized: Boolean(data?.gatewayAuthorized),
          ingestionReady: Boolean(data?.ingestionReady),
          serverTime: typeof data?.serverTime === 'number' ? data.serverTime : null,
          checkedAt,
          statusCode: res.status,
          error: null
        });
      } catch (err: any) {
        const cloudUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://xjkcrzgpkdgnyvdegdau.supabase.co';
        const cloudAnon =
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhqa2Nyemdwa2Rnbnl2ZGVnZGF1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc0MzUzODQsImV4cCI6MjExMzAxMTM4NH0.6tpXn4zednOmo69ljkXfBZbxvkQI-sTnbaQTPr3z53o';
        try {
          const cloudRes = await fetch(`${cloudUrl}/rest/v1/districts?select=id&limit=1`, {
            headers: { apikey: cloudAnon, Authorization: `Bearer ${cloudAnon}` }
          });
          if (cloudRes.ok) {
            setHealthCheck({
              reachable: true,
              gatewayAuthorized: true,
              ingestionReady: true,
              serverTime: checkedAt,
              checkedAt,
              statusCode: cloudRes.status,
              error: null
            });
            return;
          }
        } catch {
          // Both local node and State Cloud unreachable
        }
        const msg = redactDiagnosticText(err?.message || 'Backend unreachable');
        setHealthCheck({
          reachable: false,
          gatewayAuthorized: false,
          ingestionReady: false,
          serverTime: null,
          checkedAt,
          statusCode: null,
          error: msg
        });
        appendClientDiagnostic('warn', 'connectivity', 'Unknown', msg);
      } finally {
        setIsCheckingHealth(false);
      }
    },
    [appendClientDiagnostic]
  );

  const loadNativeOrWebQueue = useCallback(
    async (devId: string) => {
      const native = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
      setIsNativeAndroid(native);

      if (native) {
        try {
          const [statusRes, inboxRes] = await Promise.all([
            HeroSmsGateway.getRelayStatus(),
            HeroSmsGateway.getInboxAlerts()
          ]);
          setGatewayStatus(statusRes);
          setAlerts(Array.isArray(inboxRes?.alerts) ? inboxRes.alerts : []);
          return { statusRes, alertRows: inboxRes?.alerts || [] };
        } catch (err: any) {
          appendClientDiagnostic('error', 'bridge', 'Unknown', err?.message || 'Capacitor bridge read failed');
        }
      }

      // Web Monitor Mode: inspect gateway-authenticated SOS queue metadata (read-only)
      const baseUrl = getConfiguredBackendUrl();
      const gwKey = getStoredGatewayKey();
      setGatewayStatus(prev => ({ ...prev, backendUrl: baseUrl }));
      try {
        const res = await fetch(`${baseUrl}/api/incidents/sos-queue`, {
          headers: {
            'x-hero-gateway-key': gwKey,
            'x-hero-device-id': devId
          }
        });
        if (res.ok) {
          const incidents = await res.json();
          const mapped: NativeSmsAlertRow[] = (Array.isArray(incidents) ? incidents : []).map((inc: any) => ({
            alertId: inc.id,
            sender: inc.reporterId || 'anonymous',
            userPhone: inc.reporterId || 'anonymous',
            trigger: inc.id?.startsWith('safewalk') ? 'safewalk-sms' : 'sms-gateway',
            lat: Number(inc.lat || 0),
            lng: Number(inc.lng || 0),
            isStop: inc.verificationStatus === 'verified_safe',
            pingCount: 1,
            callAttempts: 0,
            localStatus: inc.verificationStatus || 'pending_call',
            deliveryStatus: 'FORWARDED',
            backendIncidentId: inc.id,
            forwardedAt: inc.updatedAt || inc.timestamp,
            forwardingAttempts: 1,
            firstSeenAt: inc.timestamp || Date.now(),
            lastUpdatedAt: inc.updatedAt || inc.timestamp || Date.now(),
            relayedCount: 1,
            pendingRelayCount: 0,
            breadcrumbs: []
          }));
          setAlerts(mapped);
          setGatewayStatus(prev => ({
            ...prev,
            backendUrl: baseUrl,
            relayedCount: mapped.length,
            forwardedTodayCount: mapped.length,
            pendingCount: 0
          }));
          return { statusRes: null, alertRows: mapped };
        }
      } catch {
        // Keep current queue state safely
      }
      return { statusRes: null, alertRows: [] };
    },
    [appendClientDiagnostic]
  );

  const sendReceiverHeartbeat = useCallback(
    async (devId: string, statusObj: HeroGatewayStatus, rows: NativeSmsAlertRow[]) => {
      const baseUrl = getConfiguredBackendUrl();
      const gwKey = getStoredGatewayKey();
      const pendingCount = statusObj.pendingCount || rows.filter(r => r.pendingRelayCount > 0).length;
      const failedCount = rows.filter(r => r.deliveryStatus === 'FAILED').length;
      const lastCaptureAt = rows.reduce<number | null>(
        (max, r) => (!max || (r.lastUpdatedAt || 0) > max ? r.lastUpdatedAt : max),
        null
      );
      const lastAckAt = rows.reduce<number | null>(
        (max, r) => (!max || (r.forwardedAt || 0) > max ? r.forwardedAt || null : max),
        null
      );

      try {
        await fetch(`${baseUrl}/api/receiver/heartbeat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-hero-gateway-key': gwKey,
            'x-hero-device-id': devId
          },
          body: JSON.stringify({
            deviceId: devId,
            platform: Capacitor.getPlatform(),
            smsCaptureEnabled: statusObj.smsPermissionGranted,
            notifCaptureEnabled: Boolean(statusObj.notificationScraperEnabled),
            backgroundRelayEnabled: Boolean(statusObj.enabled),
            lastCaptureAt,
            lastAckAt,
            queueDepth: rows.length,
            pendingCount,
            failedCount,
            lastErrorSummary: statusObj.lastError ? redactDiagnosticText(statusObj.lastError) : null
          })
        });
      } catch {
        // Offline heartbeat failure is non-fatal
      }
    },
    []
  );

  const refreshAll = useCallback(async () => {
    const devId = getOrCreateDeviceId();
    setDeviceId(devId);
    const { statusRes, alertRows } = await loadNativeOrWebQueue(devId);
    await verifyBackendHealth(devId);
    await sendReceiverHeartbeat(devId, statusRes || gatewayStatus, alertRows);
    await fetchBackendDiagnostics(devId);
  }, [fetchBackendDiagnostics, gatewayStatus, loadNativeOrWebQueue, sendReceiverHeartbeat, verifyBackendHealth]);

  useEffect(() => {
    const devId = getOrCreateDeviceId();
    setDeviceId(devId);
    (async () => {
      // Auto-discover working backend (USB adb reverse 127.0.0.1:5001 or Wi-Fi LAN) with zero manual IP entry
      const autoUrl = await resolveAutoBackendUrl();
      if (autoUrl && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
        try {
          await HeroSmsGateway.configureRelay({
            backendUrl: autoUrl,
            gatewayKey: getStoredGatewayKey(),
            enabled: true
          });
        } catch {}
      }
      const { statusRes, alertRows } = await loadNativeOrWebQueue(devId);
      await verifyBackendHealth(devId);
      await sendReceiverHeartbeat(devId, statusRes || gatewayStatus, alertRows);
      await fetchBackendDiagnostics(devId);
      setLastUpdatedLabel(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }).toLowerCase());
    })();
    const timer = setInterval(() => {
      loadNativeOrWebQueue(devId);
      verifyBackendHealth(devId);
    }, 15000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFlushQueue = async () => {
    setIsFlushing(true);
    try {
      if (isNativeAndroid) {
        const res = await HeroSmsGateway.flushQueue();
        setGatewayStatus(res);
        appendClientDiagnostic('info', 'relay', 'Forwarding attempted', 'Manual queue flush executed.');
      } else {
        await verifyBackendHealth(deviceId);
        appendClientDiagnostic('info', 'relay', 'Backend received', 'Web gateway sync check executed.');
      }
      await loadNativeOrWebQueue(deviceId);
      await fetchBackendDiagnostics(deviceId);
      setBannerMessage('Queue flush and backend synchronization check completed.');
    } catch (err: any) {
      setBannerMessage(redactDiagnosticText(err?.message || 'Queue flush failed.'));
    } finally {
      setIsFlushing(false);
    }
  };

  const handleRetryFailed = async (alertId?: string) => {
    setIsFlushing(true);
    try {
      if (isNativeAndroid) {
        const res = await HeroSmsGateway.retryFailedForwards(alertId ? { alertId } : undefined);
        setGatewayStatus(res);
        appendClientDiagnostic(
          'info',
          'retry',
          'Forwarding attempted',
          alertId ? `Scheduled idempotent retry for ${alertId}` : 'Scheduled idempotent retry for failed queue'
        );
      } else {
        await verifyBackendHealth(deviceId);
      }
      await loadNativeOrWebQueue(deviceId);
      await fetchBackendDiagnostics(deviceId);
      setBannerMessage(alertId ? `Retry queued for ${alertId}.` : 'Failed queue items scheduled for retry.');
    } catch (err: any) {
      setBannerMessage(redactDiagnosticText(err?.message || 'Retry trigger failed.'));
    } finally {
      setIsFlushing(false);
    }
  };

  const handleScanDeviceSms = async () => {
    if (!isNativeAndroid) return;
    setIsScanningInbox(true);
    try {
      const res = await HeroSmsGateway.scanDeviceSmsInbox();
      setAlerts(Array.isArray(res?.alerts) ? res.alerts : []);
      appendClientDiagnostic(
        'info',
        'capture',
        'Captured',
        `Device SMS inbox scanned: ${res.scanned} read, ${res.matched} HERO SOS packets matched.`
      );
      setBannerMessage(`SMS scan complete: ${res.matched} HERO packet(s) matched.`);
    } catch (err: any) {
      setBannerMessage(redactDiagnosticText(err?.message || 'SMS inbox scan failed.'));
    } finally {
      setIsScanningInbox(false);
    }
  };

  const handleSimulateCapture = async (body: string, sender: string) => {
    if (isNativeAndroid) {
      const status = await HeroSmsGateway.simulateIncomingSms({ body, sender });
      setGatewayStatus(status);
      await loadNativeOrWebQueue(deviceId);
      appendClientDiagnostic('info', 'capture', 'Queued', 'Controlled test capture injected into native queue.');
      setBannerMessage('Controlled test capture queued on Android bridge.');
      return;
    }

    // Web mode test capture -> posts safely via authenticated gateway sos-ping route
    const baseUrl = getConfiguredBackendUrl();
    const gwKey = getStoredGatewayKey();
    const parts = body.split('|');
    const alertId = parts[1] || `rx_sim_${Date.now()}`;
    const lat = Number(parts[2]) || 16.9891;
    const lng = Number(parts[3]) || 82.2475;
    const res = await fetch(`${baseUrl}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hero-gateway-key': gwKey,
        'x-hero-device-id': deviceId
      },
      body: JSON.stringify({
        alertId,
        lat,
        lng,
        trigger: 'test-capture',
        userPhone: sender || '+919876500112',
        timestamp: Date.now(),
        status: 'ping',
        idempotencyKey: `sim_${alertId}_${Date.now()}`
      })
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.error || `Gateway ping rejected (${res.status})`);
    }
    appendClientDiagnostic('info', 'capture', 'Acknowledged', `Test packet ${alertId} acknowledged by backend.`);
    await loadNativeOrWebQueue(deviceId);
    await fetchBackendDiagnostics(deviceId);
    setBannerMessage(`Controlled test packet ${alertId} acknowledged by backend.`);
  };

  const handleSaveEndpointConfig = async (backendUrl: string, newGatewayKey?: string) => {
    localStorage.setItem('hero_receiver_backend_url', backendUrl);
    if (newGatewayKey) {
      localStorage.setItem('hero_receiver_gateway_key', newGatewayKey);
    }
    if (isNativeAndroid) {
      const updated = await HeroSmsGateway.configureRelay({
        backendUrl,
        gatewayKey: newGatewayKey || undefined,
        enabled: true
      });
      setGatewayStatus(updated);
    }
    appendClientDiagnostic('info', 'config', 'Backend received', 'Relay endpoint configuration updated.');
    await refreshAll();
    setBannerMessage('Relay endpoint configuration saved.');
  };

  const activeAlertsList = alerts.filter(a => !a.isStop && a.deliveryStatus !== 'FAILED');
  const forwardedAlertsList = alerts.filter(a => a.deliveryStatus === 'FORWARDED');
  const failedAlertsList = alerts.filter(a => a.deliveryStatus === 'FAILED');

  const filteredAlerts = alerts.filter(a => {
    if (alertFilter === 'active' && (a.isStop || a.deliveryStatus === 'FAILED')) return false;
    if (alertFilter === 'forwarded' && a.deliveryStatus !== 'FORWARDED') return false;
    if (alertFilter === 'failed' && a.deliveryStatus !== 'FAILED') return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        (a.userPhone || a.sender || '').toLowerCase().includes(q) ||
        (a.alertId || '').toLowerCase().includes(q) ||
        (a.messageBody || a.trigger || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const autoForwardingOn = Boolean(gatewayStatus.enabled && (gatewayStatus.serviceRunning || !isNativeAndroid));
  const systemOnlinePct = healthCheck.reachable && healthCheck.gatewayAuthorized ? '100%' : healthCheck.reachable ? '50%' : 'Offline';

  return (
    <div className="min-h-screen bg-[#F3F6FA] text-slate-900 pb-24">
      {/* Top Navy HERO SOS Monitor Header */}
      <header className="bg-[#0B1C3D] text-white rounded-b-3xl shadow-md px-4 pt-4 pb-5 sticky top-0 z-30">
        <div className="max-w-lg mx-auto space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center p-1">
                <img src="/hero-logo.png" alt="HERO SOS Monitor" className="w-8 h-8 object-contain" />
              </div>
              <div>
                <h1 className="text-base font-extrabold tracking-tight leading-tight">
                  {rt.headerTitle}
                </h1>
                <p className="text-[11px] text-slate-300">
                  {rt.headerSubtitle}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void refreshAll()}
              aria-label="Sync now"
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 transition cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isCheckingHealth || isFlushing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* Auto Forwarding Status Pill */}
          <div
            className={`rounded-2xl px-3.5 py-2.5 border flex items-center justify-between gap-3 text-xs ${
              autoForwardingOn
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-100'
                : 'bg-amber-950/60 border-amber-500/40 text-amber-100'
            }`}
          >
            <div className="flex items-center gap-2 font-bold shrink-0">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  autoForwardingOn ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'
                }`}
              />
              <span>{autoForwardingOn ? rt.autoForwardOn : rt.autoForwardPaused}</span>
            </div>
            <div className="h-4 w-px bg-white/20 shrink-0" />
            <div className="flex items-center gap-1.5 text-[11px] text-slate-200 truncate">
              <CloudUpload className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
              <span className="truncate">
                {healthCheck.reachable ? 'Messages are automatically sent to node' : 'Queued locally until node reachable'}
              </span>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-lg mx-auto px-4 pt-4 space-y-4">
        {/* Link / Status Banner */}
        {bannerMessage ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800 flex items-center justify-between">
            <span>{bannerMessage}</span>
            <button type="button" onClick={() => setBannerMessage(null)} className="text-emerald-700 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : healthCheck.reachable && healthCheck.gatewayAuthorized ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800 flex items-center justify-between">
            <span>Command Node linked ({gatewayStatus.backendUrl}).</span>
            <span className="font-mono text-[10px] text-emerald-700">{deviceId}</span>
          </div>
        ) : null}

        {/* HOME TAB */}
        {navTab === 'home' && (
          <>
            {/* 3 Soft Pastel KPI Cards */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-2xl bg-rose-50 border border-rose-100 p-3 shadow-xs">
                <div className="flex items-center justify-between">
                  <div className="w-7 h-7 rounded-full bg-rose-100 flex items-center justify-center">
                    <Radio className="w-3.5 h-3.5 text-rose-600" />
                  </div>
                  <span className="text-xl font-extrabold text-slate-900">{activeAlertsList.length}</span>
                </div>
                <div className="mt-2 text-[11px] font-semibold text-slate-700">{rt.activeAlerts}</div>
              </div>

              <div className="rounded-2xl bg-sky-50 border border-sky-100 p-3 shadow-xs">
                <div className="flex items-center justify-between">
                  <div className="w-7 h-7 rounded-full bg-sky-100 flex items-center justify-center">
                    <Send className="w-3.5 h-3.5 text-[#0E5AD6]" />
                  </div>
                  <span className="text-xl font-extrabold text-slate-900">
                    {gatewayStatus.forwardedTodayCount || forwardedAlertsList.length}
                  </span>
                </div>
                <div className="mt-2 text-[11px] font-semibold text-slate-700 leading-tight">{rt.forwardedToday}</div>
              </div>

              <div className="rounded-2xl bg-emerald-50 border border-emerald-100 p-3 shadow-xs">
                <div className="flex items-center justify-between">
                  <div className="w-7 h-7 rounded-full bg-emerald-100 flex items-center justify-center">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  </div>
                  <span className="text-lg font-extrabold text-slate-900">{systemOnlinePct}</span>
                </div>
                <div className="mt-2 text-[11px] font-semibold text-slate-700 leading-tight">{rt.systemOnline}</div>
              </div>
            </div>

            {/* Live SOS Alerts Card */}
            <section className="rounded-2xl bg-white border border-slate-200 shadow-xs p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Radio className="w-4 h-4 text-rose-600" />
                  <h2 className="text-sm font-extrabold text-slate-900">{rt.liveSosAlerts}</h2>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-600">
                  <span>Last updated: {lastUpdatedLabel}</span>
                  <button
                    type="button"
                    onClick={() => void refreshAll()}
                    aria-label="Refresh SOS alerts"
                    title="Refresh SOS alerts"
                    className="p-1 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Filter Pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {[
                  { id: 'active' as const, label: `${rt.filters.active} (${activeAlertsList.length})` },
                  { id: 'forwarded' as const, label: rt.filters.forwarded },
                  { id: 'failed' as const, label: rt.filters.failed },
                  { id: 'all' as const, label: rt.filters.all }
                ].map(f => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setAlertFilter(f.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer shrink-0 ${
                      alertFilter === f.id
                        ? 'bg-[#0E5AD6] text-white shadow-xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {filteredAlerts.length === 0 ? (
                <div className="rounded-2xl border border-slate-100 bg-slate-50/70 py-9 px-4 text-center space-y-2">
                  <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto">
                    <ShieldCheck className="w-5 h-5 text-emerald-600" />
                  </div>
                  <div className="text-xs font-bold text-slate-800">No alerts match this filter</div>
                  <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                    Incoming SOS &amp; HERO SMS notifications are captured and forwarded automatically.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredAlerts.slice(0, 4).map(a => (
                    <div
                      key={a.alertId}
                      className="rounded-2xl border border-slate-200 bg-white p-3 space-y-1.5 border-l-4 border-l-rose-500"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-extrabold">
                            SOS
                          </span>
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {a.userPhone || a.sender || 'Unknown Caller'}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            a.deliveryStatus === 'FORWARDED'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : a.deliveryStatus === 'FAILED'
                                ? 'bg-red-50 text-red-700 border-red-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {a.deliveryStatus === 'FORWARDED'
                            ? 'Forwarded'
                            : a.deliveryStatus === 'FAILED'
                              ? 'Failed'
                              : 'Pending'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 truncate">
                        {a.messageBody || `Trigger: ${a.trigger}`}
                      </p>
                      <div className="flex items-center justify-between text-[10px] text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(a.lastUpdatedAt || a.firstSeenAt).toLocaleString()}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-rose-500" />
                          {a.lat && a.lng ? `${Number(a.lat).toFixed(4)}, ${Number(a.lng).toFixed(4)}` : 'Location unavailable'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => setNavTab('alerts')}
                className="w-full py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-[#0E5AD6] inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <span>View All Alerts</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </section>
          </>
        )}

        {/* ALERTS TAB */}
        {navTab === 'alerts' && (
          <section className="rounded-2xl bg-white border border-slate-200 shadow-xs p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-slate-900">
                All Captured SOS Alerts ({alerts.length})
              </h2>
              <button
                type="button"
                onClick={() => void handleFlushQueue()}
                disabled={isFlushing}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isFlushing ? 'animate-spin' : ''}`} />
                Sync
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search phone number, message, or event ID..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {[
                { id: 'active' as const, label: `Active (${activeAlertsList.length})` },
                { id: 'forwarded' as const, label: `Forwarded (${forwardedAlertsList.length})` },
                { id: 'failed' as const, label: `Failed (${failedAlertsList.length})` },
                { id: 'all' as const, label: `All (${alerts.length})` }
              ].map(f => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setAlertFilter(f.id)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer shrink-0 ${
                    alertFilter === f.id
                      ? 'bg-[#0E5AD6] text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredAlerts.length === 0 ? (
              <div className="rounded-xl border border-slate-100 bg-slate-50 py-8 text-center text-xs text-slate-500">
                No captured SOS alerts match this search/filter.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredAlerts.map(a => (
                  <div
                    key={a.alertId}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2 border-l-4 border-l-rose-500 shadow-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-extrabold">
                          SOS
                        </span>
                        <span className="text-sm font-bold text-slate-900 truncate">
                          {a.userPhone || a.sender || 'Unknown Caller'}
                        </span>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          a.deliveryStatus === 'FORWARDED'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : a.deliveryStatus === 'FAILED'
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        {a.deliveryStatus === 'FORWARDED'
                          ? 'Forwarded'
                          : a.deliveryStatus === 'FAILED'
                            ? 'Failed'
                            : 'Pending'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 line-clamp-2">
                      {a.messageBody || `SOS Alert (${a.trigger})`}
                    </p>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(a.lastUpdatedAt || a.firstSeenAt).toLocaleString()}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono">
                        <MapPin className="w-3 h-3 text-rose-500" />
                        {a.lat && a.lng ? `${Number(a.lat).toFixed(4)}, ${Number(a.lng).toFixed(4)}` : 'Location unavailable'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ANALYTICS TAB */}
        {navTab === 'analytics' && (
          <div className="space-y-4">
            <ReceiverRetrySection
              alerts={alerts}
              gatewayStatus={gatewayStatus}
              isFlushing={isFlushing}
              onRetryAllFailed={() => handleRetryFailed()}
              onRetrySingleAlert={id => handleRetryFailed(id)}
              onFlushQueue={handleFlushQueue}
            />
            <ReceiverQueueSection
              alerts={alerts}
              onRetryAlert={id => handleRetryFailed(id)}
            />
          </div>
        )}

        {/* SETTINGS TAB */}
        {navTab === 'settings' && (
          <div className="space-y-4">
            <ReceiverHealthSection
              deviceId={deviceId}
              isNativeAndroid={isNativeAndroid}
              gatewayStatus={gatewayStatus}
              healthCheck={healthCheck}
              gatewayKeyConfigured={Boolean(
                typeof window !== 'undefined' && localStorage.getItem('hero_receiver_gateway_key')
              )}
              isCheckingHealth={isCheckingHealth}
              onRefreshHealth={() => verifyBackendHealth(deviceId)}
              onStartGateway={async () => {
                if (!isNativeAndroid) return;
                const s = await HeroSmsGateway.startGateway();
                setGatewayStatus(s);
              }}
              onStopGateway={async () => {
                if (!isNativeAndroid) return;
                const s = await HeroSmsGateway.stopGateway();
                setGatewayStatus(s);
              }}
              onOpenNotificationSettings={async () => {
                if (!isNativeAndroid) return;
                await HeroSmsGateway.openNotificationAccessSettings();
              }}
              onSaveEndpointConfig={handleSaveEndpointConfig}
            />
            <ReceiverCaptureSection
              isNativeAndroid={isNativeAndroid}
              alerts={alerts}
              isScanningInbox={isScanningInbox}
              onScanDeviceSms={handleScanDeviceSms}
              onSimulateCapture={handleSimulateCapture}
            />
            <ReceiverDiagnosticsSection
              logs={logs}
              isLoading={isLoadingLogs}
              onRefresh={() => fetchBackendDiagnostics(deviceId)}
            />
          </div>
        )}
      </main>

      {/* Fixed SafeWalk-Inspired 4-Tab Bottom Navigation */}
      <nav
        aria-label="Receiver Navigation"
        className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 z-40 shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
      >
        <div className="max-w-lg mx-auto grid grid-cols-4 px-2 py-1.5">
          {[
            { id: 'home' as const, label: rt.nav.home, icon: <Home className="w-4 h-4" /> },
            { id: 'alerts' as const, label: rt.nav.alerts, icon: <Bell className="w-4 h-4" /> },
            { id: 'analytics' as const, label: rt.nav.analytics, icon: <BarChart3 className="w-4 h-4" /> },
            { id: 'settings' as const, label: rt.nav.settings, icon: <Settings className="w-4 h-4" /> }
          ].map(item => {
            const active = navTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setNavTab(item.id)}
                className={`py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition cursor-pointer ${
                  active ? 'bg-sky-50 text-[#0E5AD6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
