'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Capacitor } from '@capacitor/core';
import {
  Activity,
  AlertOctagon,
  ArrowLeft,
  FileTerminal,
  HeartPulse,
  ListChecks,
  Radio,
  ShieldCheck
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
  const [activeTab, setActiveTab] = useState<ReceiverConsoleTab>('overview');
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
  const [healthCheck, setHealthCheck] = useState<ReceiverHealthCheckResult>({
    reachable: false,
    gatewayAuthorized: false,
    ingestionReady: false,
    serverTime: null,
    checkedAt: Date.now(),
    statusCode: null,
    error: null
  });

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
      const { statusRes, alertRows } = await loadNativeOrWebQueue(devId);
      await verifyBackendHealth(devId);
      await sendReceiverHeartbeat(devId, statusRes || gatewayStatus, alertRows);
      await fetchBackendDiagnostics(devId);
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

  const tabs: Array<{ id: ReceiverConsoleTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'A. Overview', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'captures', label: 'B. Capture Monitoring', icon: <Radio className="w-3.5 h-3.5" /> },
    { id: 'queue', label: 'C. Delivery Queue', icon: <ListChecks className="w-3.5 h-3.5" /> },
    { id: 'retries', label: 'D. Retry & Failures', icon: <AlertOctagon className="w-3.5 h-3.5" /> },
    { id: 'health', label: 'E. Connectivity & Health', icon: <HeartPulse className="w-3.5 h-3.5" /> },
    { id: 'diagnostics', label: 'F. Logs & Diagnostics', icon: <FileTerminal className="w-3.5 h-3.5" /> }
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              aria-label="Back to HERO Portal Home"
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
              title="Back to HERO Portal Selector"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-sky-400" />
                <h1 className="text-base sm:text-lg font-bold tracking-tight">
                  HERO Receiver — Gateway &amp; Delivery Console
                </h1>
              </div>
              <p className="text-[11px] text-slate-400">
                Dedicated Capture, Queueing, Relay Retry &amp; Technical Health Subsystem
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span
              className={`px-2.5 py-1 rounded-full border font-medium ${
                healthCheck.reachable && healthCheck.gatewayAuthorized
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
              }`}
            >
              {healthCheck.reachable && healthCheck.gatewayAuthorized ? 'Gateway Authorized' : 'Check Link'}
            </span>
            <span className="hidden sm:inline font-mono text-[11px] px-2 py-1 rounded bg-slate-900 border border-slate-800 text-slate-300">
              {deviceId}
            </span>
          </div>
        </div>

        <nav className="max-w-7xl mx-auto px-4 flex overflow-x-auto gap-1.5 pb-2.5">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border transition ${
                activeTab === t.id
                  ? 'bg-sky-600 text-white border-sky-500'
                  : 'bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-5 space-y-4">
        {bannerMessage && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-950/30 px-4 py-2.5 text-xs text-sky-200 flex items-center justify-between">
            <span>{bannerMessage}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              className="text-sky-300 hover:text-white underline text-[11px]"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'overview' && (
          <ReceiverOverviewSection
            deviceId={deviceId}
            isNativeAndroid={isNativeAndroid}
            gatewayStatus={gatewayStatus}
            healthCheck={healthCheck}
            alerts={alerts}
            isCheckingHealth={isCheckingHealth}
            isFlushing={isFlushing}
            onRefreshHealth={() => verifyBackendHealth(deviceId)}
            onFlushQueue={handleFlushQueue}
            onOpenTab={setActiveTab}
          />
        )}

        {activeTab === 'captures' && (
          <ReceiverCaptureSection
            isNativeAndroid={isNativeAndroid}
            alerts={alerts}
            isScanningInbox={isScanningInbox}
            onScanDeviceSms={handleScanDeviceSms}
            onSimulateCapture={handleSimulateCapture}
          />
        )}

        {activeTab === 'queue' && (
          <ReceiverQueueSection
            alerts={alerts}
            onRetryAlert={id => handleRetryFailed(id)}
          />
        )}

        {activeTab === 'retries' && (
          <ReceiverRetrySection
            alerts={alerts}
            gatewayStatus={gatewayStatus}
            isFlushing={isFlushing}
            onRetryAllFailed={() => handleRetryFailed()}
            onRetrySingleAlert={id => handleRetryFailed(id)}
            onFlushQueue={handleFlushQueue}
          />
        )}

        {activeTab === 'health' && (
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
        )}

        {activeTab === 'diagnostics' && (
          <ReceiverDiagnosticsSection
            logs={logs}
            isLoading={isLoadingLogs}
            onRefresh={() => fetchBackendDiagnostics(deviceId)}
          />
        )}
      </main>
    </div>
  );
}
