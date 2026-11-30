'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronRight,
  Clock,
  CloudUpload,
  Crosshair,
  ExternalLink,
  Home,
  MapPin,
  MessageSquare,
  PhoneCall,
  Play,
  Radio,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Square
} from 'lucide-react';
import HeroSmsGateway, {
  DeliveryStatus,
  HeroGatewayStatus,
  NativeSmsAlertRow
} from '../../plugins/HeroSmsGatewayPlugin';
import { Incident, SosVerificationStatus } from '../../types';
import { matchApDistrict, matchApDistrictByCoords } from '../../utils/apDistricts';
import {
  deriveSosVerificationState,
  extractReporterPhone,
  extractSosBreadcrumbs,
  hasCitizenStopSignal,
  parseIncidentTimeline
} from '../../utils/sosTrailUtils';

const DEFAULT_GATEWAY_KEY = 'hero-gateway-dev-key';
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://fwfkiyuclcvjrtmhthls.supabase.co')
  .trim()
  .replace(/\/$/, '');
const SUPABASE_ANON_KEY = (
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ3ZmtpeXVjbGN2anJ0bWh0aGxzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU3NDU4NTQsImV4cCI6MjExMTMyMTg1NH0.sDlgyN_4VXyXGbVPGxGjIVpJys1dxGOZi7rPLcroXIw'
).trim();

type NavTab = 'home' | 'alerts' | 'analytics' | 'settings';
type AlertFilter = 'active' | 'forwarded' | 'failed' | 'all';

interface NativeMetaEntry {
  sender: string;
  smsSentCount: number;
  replyStatus: string;
  messageBody: string;
  deliveryStatus?: DeliveryStatus;
  backendIncidentId?: string;
  lastRelayError?: string;
  forwardedAt?: number;
  forwardingAttempts?: number;
  firstSeenAt?: number;
  lastUpdatedAt?: number;
}

function resolveBackendUrl(): string {
  if (typeof window !== 'undefined') {
    const savedIp = localStorage.getItem('tactical_server_ip');
    if (savedIp && savedIp.trim()) {
      const cleaned = savedIp.trim().replace(/^https?:\/\//, '').replace(/:\d+$/, '');
      return `http://${cleaned}:5001`;
    }
    return `http://${window.location.hostname}:5001`;
  }
  return 'http://localhost:5001';
}

function mapDistrictCodeToId(code?: string | null): string {
  const c = (code || '').toUpperCase();
  if (c === 'VZG') return 'd_vzg';
  if (c === 'EGD' || c === 'RJY') return 'd_rjy';
  return 'd_eluru';
}

function formatAlertDateTime(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase();
  const date = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  return `${time}, ${date}`;
}

function formatPhoneDisplay(raw: string): string {
  const cleaned = (raw || '').trim();
  if (/^\+91\d{10}$/.test(cleaned)) {
    return `+91 ${cleaned.slice(3, 8)} ${cleaned.slice(8)}`;
  }
  return cleaned || 'Unknown Caller';
}

function summarizeSmsBody(raw?: string): string {
  if (!raw || !raw.trim()) return 'SOS Emergency Alert Received';
  const oneLine = raw
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\u{1F1E6}-\u{1F1FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (oneLine.startsWith('HERO-SOS|')) {
    return 'SafeWalk Live SOS • Emergency Beacon';
  }
  if (oneLine.startsWith('HERO-STOP|')) {
    return 'SafeWalk Stop Signal • Citizen Safe';
  }
  const clean = oneLine.replace(/^[-•[\]]+\s*/, '').trim();
  if (!clean) return 'Emergency SOS Detected';
  return clean.length > 56 ? `${clean.slice(0, 56)}…` : clean;
}

function nativeRowToIncident(row: NativeSmsAlertRow): Incident {
  const timeline = (row.breadcrumbs || []).map((pt, idx) => ({
    lat: pt.lat,
    lng: pt.lng,
    timestamp: pt.timestamp,
    userPhone: row.userPhone || row.sender,
    trigger: row.trigger,
    rawMessage: pt.messageBody || row.messageBody,
    mapsUrl: pt.mapsUrl,
    isStopSignal: Boolean(pt.isStop),
    pingCount: idx + 1,
    verificationStatus: (row.localStatus as SosVerificationStatus) || 'pending_call',
    event: pt.isStop
      ? 'Citizen Stop SOS (HERO-STOP): Reporter marked Safe'
      : idx === 0
        ? `HERO SOS Triggered (${row.trigger})`
        : 'Location Ping'
  }));

  const status: Incident['status'] = row.localStatus === 'safe' ? 'Closed' : 'Open';
  const msgPreview = row.messageBody?.trim()
    ? row.messageBody.trim()
    : `SOS Notification [${row.alertId}] from ${row.sender || row.userPhone}`;

  const phoneOrSender =
    row.userPhone && row.userPhone !== 'anonymous' ? row.userPhone : row.sender || 'anonymous';

  return {
    id: row.alertId,
    title: `SOS: ${phoneOrSender}`,
    description: msgPreview,
    priority: 'P1',
    status,
    locationLat: Number.isFinite(row.lat) && Math.abs(row.lat) >= 0.0001 ? row.lat : null,
    locationLng: Number.isFinite(row.lng) && Math.abs(row.lng) >= 0.0001 ? row.lng : null,
    reporterId: phoneOrSender,
    assigneeId: null,
    timestamp: row.lastUpdatedAt || row.firstSeenAt || Date.now(),
    timeline,
    pingCount: row.pingCount,
    callAttempts: row.callAttempts,
    verificationStatus: (row.localStatus as SosVerificationStatus) || 'pending_call'
  };
}

function HeroShieldLogo() {
  return (
    <svg width="36" height="36" viewBox="0 0 40 40" fill="none" aria-hidden="true" className="shrink-0">
      <path
        d="M20 3L6 8.6V19.2C6 28.1 12 35.9 20 38C28 35.9 34 28.1 34 19.2V8.6L20 3Z"
        fill="#FFFFFF"
      />
      <path
        d="M20 5.4L8.5 10V19.1C8.5 26.5 13.4 33 20 34.9C26.6 33 31.5 26.5 31.5 19.1V10L20 5.4Z"
        fill="#1D4ED8"
      />
      <circle cx="20" cy="19.5" r="7.5" fill="#DC2626" stroke="#FFFFFF" strokeWidth="1.5" />
      <path
        d="M14.5 19.5H17L18.6 15.8L20.8 23.2L22.5 18.2L23.8 19.5H25.5"
        stroke="#FFFFFF"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function ReceiverNotificationScraperPage() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [filterTab, setFilterTab] = useState<AlertFilter>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);

  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [gatewayStatus, setGatewayStatus] = useState<HeroGatewayStatus | null>(null);
  const [isNativeAndroid] = useState(
    () => typeof window !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
  );
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number>(() => Date.now());
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [serverIp, setServerIp] = useState(() =>
    typeof window !== 'undefined'
      ? localStorage.getItem('tactical_server_ip') || window.location.hostname || 'localhost'
      : 'localhost'
  );
  const [sharedKey] = useState(() =>
    typeof window !== 'undefined' ? localStorage.getItem('hero_gateway_key') || DEFAULT_GATEWAY_KEY : DEFAULT_GATEWAY_KEY
  );
  const [backendConnected, setBackendConnected] = useState(false);

  const [cloudEmail, setCloudEmail] = useState('admin@herolab.in');
  const [cloudPassword, setCloudPassword] = useState('');
  const [cloudToken, setCloudToken] = useState(() =>
    typeof window !== 'undefined' ? localStorage.getItem('hero_receiver_cloud_token') || '' : ''
  );

  const [nativeSmsMeta, setNativeSmsMeta] = useState<Record<string, NativeMetaEntry>>({});
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Test notification injector in Settings tab
  const [simPhone, setSimPhone] = useState('+919704915150');
  const [simMessage, setSimMessage] = useState('SOS Need urgent help at 16.9781, 82.2492');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onUp = () => setIsOnline(true);
    const onDown = () => setIsOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  useEffect(() => {
    if (!isNativeAndroid) return;
    HeroSmsGateway.configureRelay({
      cloudUrl: SUPABASE_URL,
      cloudAnonKey: SUPABASE_ANON_KEY,
      ...(cloudToken ? { cloudToken } : {})
    })
      .then(status => setGatewayStatus(status))
      .catch(() => {});
  }, [isNativeAndroid, cloudToken]);

  const pushAlertToCloudState = useCallback(
    async (
      inc: Incident,
      verificationAction?: 'calling' | 'safe' | 'no_response' | 'escalate'
    ): Promise<boolean> => {
      if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return false;
      const distMeta = matchApDistrictByCoords(inc.locationLat, inc.locationLng);
      const targetDistrictId =
        inc.districtId || mapDistrictCodeToId(distMeta?.code || matchApDistrict(distMeta?.district)?.code);
      const crumbs = extractSosBreadcrumbs(inc);
      const latest = crumbs[crumbs.length - 1];
      const stopSignal = hasCitizenStopSignal(inc);

      try {
        const baseParams = {
          p_gateway_key: sharedKey || DEFAULT_GATEWAY_KEY,
          p_alert_id: inc.id,
          p_lat: latest?.lat ?? inc.locationLat ?? null,
          p_lng: latest?.lng ?? inc.locationLng ?? null,
          p_trigger: 'sms-notif',
          p_user_phone: inc.reporterId,
          p_timestamp: latest?.timestamp ?? inc.timestamp,
          p_status: stopSignal ? 'stop' : 'ping',
          p_verification_action: verificationAction || null,
          p_district_id: targetDistrictId
        };
        const rpcHeaders = {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          'Content-Type': 'application/json'
        };
        let rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ingest_safewalk_sos`, {
          method: 'POST',
          headers: rpcHeaders,
          body: JSON.stringify({ ...baseParams, p_raw_message: inc.description })
        });
        if (rpcRes.status === 404) {
          rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ingest_safewalk_sos`, {
            method: 'POST',
            headers: rpcHeaders,
            body: JSON.stringify(baseParams)
          });
        }
        if (rpcRes.ok) {
          return true;
        }
      } catch {
        // Offline or network blocked
      }
      return false;
    },
    [sharedKey]
  );

  const fetchAllQueue = useCallback(async () => {
    setIsRefreshing(true);
    const mergedMap = new Map<string, Incident>();
    let latestNativeAlerts: NativeSmsAlertRow[] = [];

    try {
      if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
        try {
          const currentStatus = await HeroSmsGateway.getRelayStatus();
          if (currentStatus.enabled) {
            await HeroSmsGateway.scanDeviceSmsInbox().catch(() => null);
          }
          const [status, inbox] = await Promise.all([
            HeroSmsGateway.getRelayStatus(),
            HeroSmsGateway.getInboxAlerts()
          ]);
          setGatewayStatus(status);
          const rawAlerts = inbox.alerts || [];
          const phoneRows = rawAlerts.filter(r => /\d{7,}/.test(r.userPhone || ''));
          latestNativeAlerts = rawAlerts.filter(r => {
            if (/\d{7,}/.test(r.userPhone || '')) return true;
            const prefix = (r.messageBody || '').trim().slice(0, 18);
            if (!prefix) return true;
            return !phoneRows.some(
              pr =>
                Math.abs((pr.firstSeenAt || pr.lastUpdatedAt) - (r.firstSeenAt || r.lastUpdatedAt)) < 120000 &&
                (pr.messageBody || '').trim().startsWith(prefix)
            );
          });

          const nextMeta: Record<string, NativeMetaEntry> = {};
          for (const row of latestNativeAlerts) {
            nextMeta[row.alertId] = {
              sender: row.sender || row.userPhone,
              smsSentCount: row.smsSentCount ?? 0,
              replyStatus: row.replyStatus || 'none',
              messageBody: row.messageBody || '',
              deliveryStatus: row.deliveryStatus,
              backendIncidentId: row.backendIncidentId,
              lastRelayError: row.lastRelayError,
              forwardedAt: row.forwardedAt,
              forwardingAttempts: row.forwardingAttempts,
              firstSeenAt: row.firstSeenAt,
              lastUpdatedAt: row.lastUpdatedAt
            };
            const mapped = nativeRowToIncident(row);
            mergedMap.set(mapped.id, mapped);
          }
          setNativeSmsMeta(nextMeta);
        } catch (err) {
          console.warn('[HERO Monitor] Native SMS read warning:', err);
        }
      }

      try {
        const res = await fetch(`${resolveBackendUrl()}/api/incidents/sos-queue`, {
          headers: { 'x-hero-gateway-key': sharedKey || DEFAULT_GATEWAY_KEY }
        });
        if (res.ok) {
          const remote = (await res.json()) as Incident[];
          setBackendConnected(true);
          for (const inc of remote || []) {
            const existingLocal = mergedMap.get(inc.id);
            if (!existingLocal) {
              mergedMap.set(inc.id, inc);
            } else {
              const localState = deriveSosVerificationState(existingLocal);
              const remoteState = deriveSosVerificationState(inc);
              mergedMap.set(inc.id, {
                ...inc,
                description: existingLocal.description || inc.description,
                pingCount: Math.max(localState.pingCount, remoteState.pingCount),
                callAttempts: Math.max(localState.callAttempts, remoteState.callAttempts),
                verificationStatus:
                  remoteState.verificationStatus === 'dispatched_rescue' ||
                  remoteState.verificationStatus === 'assigned_district' ||
                  remoteState.verificationStatus === 'resolved'
                    ? remoteState.verificationStatus
                    : remoteState.verificationStatus === 'escalated_state' ||
                        localState.verificationStatus === 'escalated_state'
                      ? 'escalated_state'
                      : remoteState.verificationStatus
              });
            }
          }
        } else {
          setBackendConnected(false);
        }
      } catch {
        setBackendConnected(false);
      }

      const list = Array.from(mergedMap.values()).sort((a, b) => {
        const aClosed = a.status === 'Closed' || a.status === 'Resolved' ? 1 : 0;
        const bClosed = b.status === 'Closed' || b.status === 'Resolved' ? 1 : 0;
        if (aClosed !== bClosed) return aClosed - bClosed;
        return b.timestamp - a.timestamp;
      });
      setIncidents(list);
      setLastUpdatedAt(Date.now());
    } finally {
      setIsRefreshing(false);
    }
  }, [sharedKey]);

  const isMonitorStopped = gatewayStatus?.enabled === false;

  useEffect(() => {
    const init = setTimeout(() => {
      void fetchAllQueue();
    }, 0);
    if (isMonitorStopped) {
      return () => {
        clearTimeout(init);
      };
    }
    const timer = setInterval(() => {
      void fetchAllQueue();
    }, 4000);
    return () => {
      clearTimeout(init);
      clearInterval(timer);
    };
  }, [fetchAllQueue, isMonitorStopped]);

  const getDeliveryState = useCallback(
    (inc: Incident): DeliveryStatus => {
      const meta = nativeSmsMeta[inc.id];
      if (meta?.deliveryStatus) return meta.deliveryStatus;
      if (meta?.backendIncidentId) return 'FORWARDED';
      if (!isNativeAndroid && backendConnected) return 'FORWARDED';
      return 'QUEUED';
    },
    [nativeSmsMeta, isNativeAndroid, backendConnected]
  );

  const activeAlerts = useMemo(
    () => incidents.filter(inc => inc.status !== 'Closed' && inc.status !== 'Resolved'),
    [incidents]
  );

  const forwardedAlerts = useMemo(
    () => incidents.filter(inc => getDeliveryState(inc) === 'FORWARDED'),
    [incidents, getDeliveryState]
  );

  const failedAlerts = useMemo(
    () =>
      incidents.filter(inc => {
        const ds = getDeliveryState(inc);
        return ds === 'FAILED' || ds === 'RETRY_PENDING';
      }),
    [incidents, getDeliveryState]
  );

  const forwardedTodayCount = useMemo(() => {
    if (typeof gatewayStatus?.forwardedTodayCount === 'number') {
      return gatewayStatus.forwardedTodayCount;
    }
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const startMs = midnight.getTime();
    return forwardedAlerts.filter(inc => {
      const meta = nativeSmsMeta[inc.id];
      const ts = meta?.forwardedAt || inc.timestamp;
      return ts >= startMs;
    }).length;
  }, [gatewayStatus, forwardedAlerts, nativeSmsMeta]);

  const autoForwardState: 'ON' | 'PAUSED' | 'ERROR' = useMemo(() => {
    if (isMonitorStopped) return 'PAUSED';
    if (gatewayStatus?.lastError && gatewayStatus.lastError.trim()) return 'ERROR';
    if (!isOnline && (gatewayStatus?.pendingCount || 0) > 0) return 'ERROR';
    return 'ON';
  }, [isMonitorStopped, gatewayStatus, isOnline]);

  const filteredAlerts = useMemo(() => {
    let base: Incident[] = incidents;
    if (filterTab === 'active') base = activeAlerts;
    else if (filterTab === 'forwarded') base = forwardedAlerts;
    else if (filterTab === 'failed') base = failedAlerts;

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(inc => {
      const phone = (extractReporterPhone(inc) || inc.reporterId || '').toLowerCase();
      const desc = (nativeSmsMeta[inc.id]?.messageBody || inc.description || '').toLowerCase();
      return phone.includes(q) || desc.includes(q) || inc.id.toLowerCase().includes(q);
    });
  }, [incidents, activeAlerts, forwardedAlerts, failedAlerts, filterTab, searchQuery, nativeSmsMeta]);

  const selectedIncident = useMemo(
    () => (selectedIncidentId ? incidents.find(i => i.id === selectedIncidentId) || null : null),
    [selectedIncidentId, incidents]
  );

  const handleToggleMonitor = async () => {
    try {
      if (isMonitorStopped) {
        if (isNativeAndroid) {
          const st = await HeroSmsGateway.startGateway();
          setGatewayStatus(st);
        } else {
          setGatewayStatus(prev => (prev ? { ...prev, enabled: true } : prev));
        }
        setFeedback({ type: 'ok', text: 'Auto Forwarding started.' });
        void fetchAllQueue();
      } else {
        if (isNativeAndroid) {
          const st = await HeroSmsGateway.stopGateway();
          setGatewayStatus(st);
        } else {
          setGatewayStatus(prev => (prev ? { ...prev, enabled: false } : prev));
        }
        setFeedback({ type: 'ok', text: 'Auto Forwarding paused & background service stopped.' });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Unable to toggle monitor' });
    }
  };

  const handleCallAlert = async (inc: Incident) => {
    const phone = extractReporterPhone(inc);
    setBusyActionId(inc.id);
    try {
      if (isNativeAndroid) {
        await HeroSmsGateway.updateLocalAlertState({
          alertId: inc.id,
          localStatus: 'calling',
          incrementCall: true
        }).catch(() => {});
      }
      await fetch(`${resolveBackendUrl()}/api/incidents/${encodeURIComponent(inc.id)}/verify-call`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hero-gateway-key': sharedKey || DEFAULT_GATEWAY_KEY
        },
        body: JSON.stringify({ action: 'calling' })
      }).catch(() => {});
      await fetchAllQueue();
      if (phone) {
        window.location.href = `tel:${phone}`;
      } else {
        setFeedback({ type: 'err', text: 'No callable phone number found on this alert.' });
      }
    } finally {
      setBusyActionId(null);
    }
  };

  const handleMessageAlert = async (inc: Incident) => {
    const phone = extractReporterPhone(inc);
    if (!phone) {
      setFeedback({ type: 'err', text: 'No phone number available to message.' });
      return;
    }
    setBusyActionId(inc.id);
    const checkMsg = `HERO SOS CHECK: We received your emergency alert. Reply SAFE if you are okay, otherwise rescue teams are responding.`;
    try {
      if (isNativeAndroid) {
        await HeroSmsGateway.sendFollowUpSms({
          phoneNumber: phone,
          alertId: inc.id,
          message: checkMsg
        });
        setFeedback({ type: 'ok', text: `Follow-up SMS sent to ${phone}.` });
      } else {
        window.location.href = `sms:${phone}?body=${encodeURIComponent(checkMsg)}`;
      }
      await fetchAllQueue();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Check SEND_SMS permission'
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleMarkSafe = async (inc: Incident) => {
    setBusyActionId(inc.id);
    try {
      if (isNativeAndroid) {
        await HeroSmsGateway.updateLocalAlertState({
          alertId: inc.id,
          localStatus: 'safe',
          incrementCall: false
        }).catch(() => {});
      }
      await fetch(`${resolveBackendUrl()}/api/incidents/${encodeURIComponent(inc.id)}/verify-call`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hero-gateway-key': sharedKey || DEFAULT_GATEWAY_KEY
        },
        body: JSON.stringify({ action: 'safe', notes: 'Marked safe on HERO SOS Monitor' })
      }).catch(() => {});
      await pushAlertToCloudState(inc, 'safe').catch(() => {});
      setFeedback({ type: 'ok', text: `Marked ${extractReporterPhone(inc) || inc.reporterId} Safe.` });
      await fetchAllQueue();
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRetryForward = async (alertId: string) => {
    const target = incidents.find(i => i.id === alertId);
    if (target && getDeliveryState(target) === 'FORWARDED') {
      setFeedback({ type: 'ok', text: 'Already acknowledged by HERO Command Center.' });
      return;
    }
    setBusyActionId(alertId);
    try {
      if (isNativeAndroid) {
        const st = await HeroSmsGateway.retryFailedForwards({ alertId });
        setGatewayStatus(st);
        setFeedback({ type: 'ok', text: 'Queued for immediate delivery.' });
      } else if (target) {
        const ok = await pushAlertToCloudState(target);
        setFeedback({
          type: ok ? 'ok' : 'err',
          text: ok ? 'Forwarded to HERO Command Center.' : 'Failed to reach HERO backend.'
        });
      }
      await fetchAllQueue();
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSimulateNotification = async () => {
    const body = simMessage.trim();
    if (!body) return;
    if (isNativeAndroid) {
      await HeroSmsGateway.simulateIncomingSms({ body, sender: simPhone }).catch(err => {
        setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Missing SOS/HERO tag' });
      });
    } else {
      const m = body.match(/(-?\d{1,2}\.\d{3,7})\s*,\s*(-?\d{1,3}\.\d{3,7})/);
      await fetch(`${resolveBackendUrl()}/api/incidents/sos-ping`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hero-gateway-key': sharedKey || DEFAULT_GATEWAY_KEY
        },
        body: JSON.stringify({
          alertId: `notif-${simPhone.replace(/\D/g, '')}-${Math.floor(Date.now() / 1000)}`,
          lat: m ? Number(m[1]) : null,
          lng: m ? Number(m[2]) : null,
          trigger: 'sms-notif',
          userPhone: simPhone,
          rawMessage: body,
          timestamp: Math.floor(Date.now() / 1000),
          status: 'ping'
        })
      }).catch(() => {});
    }
    setFeedback({ type: 'ok', text: `Captured & queued SOS for ${simPhone}.` });
    void fetchAllQueue();
  };

  const saveServerConfig = async () => {
    const cleanHost = serverIp.trim().replace(/^https?:\/\//, '').replace(/:\d+$/, '') || 'localhost';
    localStorage.setItem('tactical_server_ip', cleanHost);
    if (isNativeAndroid) {
      await HeroSmsGateway.configureRelay({
        backendUrl: `http://${cleanHost}:5001`,
        cloudUrl: SUPABASE_URL,
        cloudAnonKey: SUPABASE_ANON_KEY
      }).catch(() => {});
    }
    setFeedback({ type: 'ok', text: `Command Server set to http://${cleanHost}:5001` });
    void fetchAllQueue();
  };

  const renderStatusPill = (status: DeliveryStatus) => {
    if (status === 'FORWARDED') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold shrink-0 whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3" />
          Forwarded
        </span>
      );
    }
    if (status === 'FORWARDING') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold shrink-0 whitespace-nowrap">
          <RefreshCw className="w-3 h-3 animate-spin" />
          Processing
        </span>
      );
    }
    if (status === 'FAILED') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold shrink-0 whitespace-nowrap">
          <AlertCircle className="w-3 h-3" />
          Failed
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold shrink-0 whitespace-nowrap">
        <Clock className="w-3 h-3" />
        {status === 'RETRY_PENDING' ? 'Queued' : 'Pending'}
      </span>
    );
  };

  const renderAlertCard = (inc: Incident, highlightActive: boolean) => {
    const phone = extractReporterPhone(inc) || inc.reporterId;
    const crumbs = extractSosBreadcrumbs(inc);
    const latest = crumbs[crumbs.length - 1];
    const lat = latest?.lat ?? inc.locationLat;
    const lng = latest?.lng ?? inc.locationLng;
    const dist = matchApDistrictByCoords(lat, lng);
    const meta = nativeSmsMeta[inc.id];
    const dStatus = getDeliveryState(inc);
    const isUrgentCard = highlightActive && inc.status !== 'Closed' && inc.status !== 'Resolved';

    return (
      <button
        key={inc.id}
        type="button"
        onClick={() => setSelectedIncidentId(inc.id)}
        className={`w-full text-left rounded-2xl border transition active:scale-[0.99] overflow-hidden cursor-pointer ${
          isUrgentCard
            ? 'bg-[#FFF5F5] border-red-200/80 shadow-2xs'
            : 'bg-slate-50/90 border-slate-200/80 hover:bg-white'
        }`}
      >
        <div className={`p-3 ${isUrgentCard ? 'border-l-4 border-l-red-600' : ''}`}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <span className="mt-0.5 px-1.5 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-black tracking-wide shrink-0">
                SOS
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="text-[14px] font-extrabold text-[#0B2249] leading-tight truncate">
                    {formatPhoneDisplay(phone)}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {renderStatusPill(dStatus)}
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </div>
                </div>
                <p className="text-xs font-medium text-slate-600 mt-0.5 truncate">
                  {summarizeSmsBody(meta?.messageBody || inc.description)}
                </p>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-1 whitespace-nowrap">
                  <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                  <span>{formatAlertDateTime(inc.timestamp)}</span>
                  {crumbs.length > 1 && (
                    <span className="px-1.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold">
                      {crumbs.length} pts (A→{String.fromCharCode(64 + Math.min(crumbs.length, 26))})
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-2.5 pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1 min-w-0 truncate">
              <MapPin className="w-3.5 h-3.5 text-red-500 shrink-0" />
              <span className="truncate font-medium">
                {dist ? `${dist.district}, AP` : 'Location unavailable'}
              </span>
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-700 shrink-0">
              <Crosshair className="w-3 h-3 text-slate-400" />
              {lat != null && lng != null ? `${lat.toFixed(4)}, ${lng.toFixed(4)}` : '—'}
            </span>
          </div>
        </div>
      </button>
    );
  };

  // Analytics computed strictly from real incidents/SQLite state
  const districtBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const inc of incidents) {
      const crumbs = extractSosBreadcrumbs(inc);
      const last = crumbs[crumbs.length - 1];
      const d = matchApDistrictByCoords(last?.lat ?? inc.locationLat, last?.lng ?? inc.locationLng);
      const key = d?.district || 'Location unavailable';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [incidents]);

  return (
    <div className="min-h-screen bg-[#EEF4FB] text-[#0B2249] flex flex-col pb-24">
      {/* HEADER + AUTO-FORWARDING STATUS BLOCK */}
      <header className="bg-gradient-to-b from-[#0A1F44] to-[#0F2C5C] text-white px-4 pt-4 pb-5 rounded-b-3xl shadow-md">
        <div className="max-w-md mx-auto space-y-3.5">
          {/* A. Header / Branding */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <HeroShieldLogo />
              <div className="min-w-0">
                <h1 className="text-lg font-extrabold tracking-tight leading-tight text-white truncate">
                  HERO SOS Monitor
                </h1>
                <p className="text-xs text-blue-100/85 truncate">Automatic SOS Capture &amp; Forwarding</p>
              </div>
            </div>

            {isNativeAndroid &&
              (!gatewayStatus?.notificationScraperEnabled || gatewayStatus?.listenerBound === false) && (
                <button
                  type="button"
                  onClick={() => void HeroSmsGateway.openNotificationAccessSettings().catch(() => {})}
                  className="px-2.5 py-1.5 rounded-xl bg-amber-400 text-[#0A1F44] text-[10px] font-black shrink-0 cursor-pointer"
                >
                  {gatewayStatus?.notificationScraperEnabled ? 'Reconnect Scraper' : 'Enable Access'}
                </button>
              )}
          </div>

          {/* B. Automatic Forwarding Status Banner */}
          <div
            className={`rounded-2xl px-3.5 py-2.5 border flex items-center justify-between gap-3 ${
              autoForwardState === 'ON'
                ? 'bg-[#0F4A2B] border-emerald-400/35 text-white'
                : autoForwardState === 'PAUSED'
                  ? 'bg-slate-800/90 border-slate-500/40 text-slate-100'
                  : 'bg-[#5B1620] border-red-400/40 text-white'
            }`}
          >
            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`w-3 h-3 rounded-full ${
                  autoForwardState === 'ON'
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(74,222,128,0.8)]'
                    : autoForwardState === 'PAUSED'
                      ? 'bg-amber-400'
                      : 'bg-red-400'
                }`}
              />
              <span className="text-xs sm:text-sm font-bold whitespace-nowrap">
                Auto Forwarding: {autoForwardState}
              </span>
            </div>

            <div className="h-6 w-px bg-white/20 shrink-0" />

            <div className="flex items-center gap-2 min-w-0 flex-1">
              <CloudUpload className="w-4 h-4 text-white/90 shrink-0" />
              <span className="text-[11px] leading-snug text-white/90 line-clamp-2">
                {autoForwardState === 'ON'
                  ? 'Messages are automatically sent to HERO Command Center'
                  : autoForwardState === 'PAUSED'
                    ? 'Background monitoring paused. Open Settings to resume.'
                    : gatewayStatus?.lastError || 'Waiting for internet connection to sync queued alerts.'}
              </span>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-md w-full mx-auto px-3.5 -mt-2.5 space-y-3.5 flex-1">
        {feedback && (
          <div
            className={`mt-4 px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} className="font-bold px-1.5">
              ✕
            </button>
          </div>
        )}

        {/* TAB 1: HOME DASHBOARD */}
        {activeTab === 'home' && (
          <>
            {/* C. Three Compact Statistics Cards */}
            <section className="grid grid-cols-3 gap-2.5 pt-4">
              <div className="bg-[#FDF1F2] border border-red-100 rounded-2xl p-3 shadow-xs">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-full bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                    <Radio className="w-4 h-4" />
                  </span>
                  <span className="text-xl font-extrabold text-[#0B2249] leading-none">
                    {activeAlerts.length}
                  </span>
                </div>
                <p className="text-[11px] font-bold text-[#0B2249] mt-2 leading-tight">
                  Active Alerts
                </p>
              </div>

              <div className="bg-[#EFF6FF] border border-blue-100 rounded-2xl p-3 shadow-xs">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-full bg-blue-100 text-[#1D63DC] flex items-center justify-center shrink-0">
                    <Send className="w-3.5 h-3.5" />
                  </span>
                  <span className="text-xl font-extrabold text-[#0B2249] leading-none">
                    {forwardedTodayCount}
                  </span>
                </div>
                <p className="text-[11px] font-bold text-[#0B2249] mt-2 leading-tight">
                  Forwarded Today
                </p>
              </div>

              <div className="bg-[#ECFDF5] border border-emerald-100 rounded-2xl p-3 shadow-xs">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </span>
                  <span className="text-base font-extrabold text-[#0B2249] leading-none">
                    {isOnline ? '100%' : 'OFF'}
                  </span>
                </div>
                <p className="text-[11px] font-bold text-[#0B2249] mt-2 leading-tight">
                  {isOnline ? 'System Online' : 'Offline Mode'}
                </p>
              </div>
            </section>

            {/* D & E. Live SOS Alerts (Moves directly from Stats to Live SOS Alerts — NO How It Works) */}
            <section className="bg-white border border-slate-200/80 rounded-2xl p-3.5 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Radio className="w-4 h-4 text-red-600" />
                  <h2 className="text-[15px] font-extrabold text-[#0B2249]">Live SOS Alerts</h2>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <span>
                    Last updated:{' '}
                    {new Date(lastUpdatedAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: true
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => void fetchAllQueue()}
                    className="p-1.5 rounded-lg hover:bg-slate-100 text-[#0B2249] cursor-pointer"
                    title="Refresh Alerts"
                  >
                    <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* 4 Working Filters */}
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'active', label: `Active (${activeAlerts.length})` },
                    { id: 'forwarded', label: 'Forwarded' },
                    { id: 'failed', label: failedAlerts.length > 0 ? `Failed (${failedAlerts.length})` : 'Failed' },
                    { id: 'all', label: 'All' }
                  ] as Array<{ id: AlertFilter; label: string }>
                ).map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterTab(tab.id)}
                    className={`py-2 px-1.5 rounded-xl text-[11px] font-bold transition truncate cursor-pointer ${
                      filterTab === tab.id
                        ? 'bg-[#1D63DC] text-white shadow-2xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Alert Cards List */}
              <div className="space-y-2.5">
                {filteredAlerts.length === 0 ? (
                  <div className="py-8 text-center space-y-1.5 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                    <ShieldCheck className="w-8 h-8 text-emerald-500 mx-auto" />
                    <p className="text-xs font-bold text-slate-700">No alerts match this filter</p>
                    <p className="text-[11px] text-slate-500 px-4">
                      Incoming SOS &amp; HERO SMS notifications are captured and forwarded automatically.
                    </p>
                  </div>
                ) : (
                  filteredAlerts.slice(0, 6).map((inc, idx) => renderAlertCard(inc, idx === 0 && filterTab === 'active'))
                )}
              </div>

              {/* F. Full-Width View All Alerts */}
              <button
                type="button"
                onClick={() => {
                  setFilterTab('all');
                  setActiveTab('alerts');
                }}
                className="w-full py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[#1D63DC] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>View All Alerts</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </section>
          </>
        )}

        {/* TAB 2: COMPLETE ALERTS HISTORY */}
        {activeTab === 'alerts' && (
          <section className="pt-4 space-y-3">
            <div className="bg-white border border-slate-200/80 rounded-2xl p-3.5 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-[#0B2249]">
                  All Captured SOS Alerts ({incidents.length})
                </h2>
                <button
                  type="button"
                  onClick={() => void fetchAllQueue()}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-xs font-bold text-[#0B2249] flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                  Sync
                </button>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search phone number, message, or event ID..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:border-[#1D63DC]"
                />
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'active', label: `Active (${activeAlerts.length})` },
                    { id: 'forwarded', label: 'Forwarded' },
                    { id: 'failed', label: `Failed (${failedAlerts.length})` },
                    { id: 'all', label: `All (${incidents.length})` }
                  ] as Array<{ id: AlertFilter; label: string }>
                ).map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterTab(tab.id)}
                    className={`py-2 px-1 rounded-xl text-[11px] font-bold transition truncate cursor-pointer ${
                      filterTab === tab.id
                        ? 'bg-[#1D63DC] text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="space-y-2.5">
                {filteredAlerts.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">No alert history matching filter.</p>
                ) : (
                  filteredAlerts.map((inc, idx) => renderAlertCard(inc, idx === 0))
                )}
              </div>
            </div>
          </section>
        )}

        {/* TAB 3: REAL ANALYTICS */}
        {activeTab === 'analytics' && (
          <section className="pt-4 space-y-3">
            <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm space-y-3">
              <h2 className="text-sm font-extrabold text-[#0B2249] flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#1D63DC]" />
                Real-Time Delivery &amp; Path Analytics
              </h2>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100">
                  <div className="text-lg font-extrabold text-emerald-800">{forwardedAlerts.length}</div>
                  <div className="text-[11px] font-semibold text-emerald-700">Total Acknowledged</div>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-100">
                  <div className="text-lg font-extrabold text-amber-800">
                    {gatewayStatus?.pendingCount ?? failedAlerts.length}
                  </div>
                  <div className="text-[11px] font-semibold text-amber-700">Pending / Retry Queue</div>
                </div>
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-100">
                  <div className="text-lg font-extrabold text-[#1D63DC]">
                    {incidents.filter(i => extractSosBreadcrumbs(i).length > 1).length}
                  </div>
                  <div className="text-[11px] font-semibold text-blue-700">Multi-Point A→B→C Paths</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-lg font-extrabold text-[#0B2249]">
                    {gatewayStatus?.relayedCount ?? forwardedAlerts.length}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-600">Lifetime Pings Relayed</div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-2">
                <h3 className="text-xs font-extrabold text-slate-700">Alerts by District / Location</h3>
                {districtBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-400">No SOS location data yet.</p>
                ) : (
                  districtBreakdown.map(([district, count]) => (
                    <div key={district} className="flex items-center justify-between text-xs py-1">
                      <span className="font-semibold text-slate-700">{district}</span>
                      <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#1D63DC] font-bold">
                        {count}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        )}

        {/* TAB 4: SETTINGS & SERVICE CONTROL */}
        {activeTab === 'settings' && (
          <section className="pt-4 space-y-3">
            <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm space-y-4">
              <h2 className="text-sm font-extrabold text-[#0B2249]">Background Service &amp; Scraper</h2>

              <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <div className="text-xs font-extrabold text-[#0B2249]">
                    Background Auto-Forwarding
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {isMonitorStopped ? 'Service & notification stopped' : 'Running live background relay'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleMonitor()}
                  className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer ${
                    isMonitorStopped
                      ? 'bg-emerald-600 text-white'
                      : 'bg-red-600 text-white'
                  }`}
                >
                  {isMonitorStopped ? (
                    <>
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Start App
                    </>
                  ) : (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Stop App
                    </>
                  )}
                </button>
              </div>

              {isNativeAndroid && (
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <div className="text-xs font-extrabold text-[#0B2249]">Android Notification Access</div>
                    <div className="text-[11px] text-slate-500">
                      {gatewayStatus?.notificationScraperEnabled
                        ? 'Granted — monitoring incoming SMS banners'
                        : 'Required to scrape Truecaller/SMS notifications'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void HeroSmsGateway.openNotificationAccessSettings().catch(() => {})}
                    className="px-3 py-2 rounded-xl bg-[#1D63DC] text-white text-xs font-bold cursor-pointer"
                  >
                    {gatewayStatus?.notificationScraperEnabled ? 'Enabled ✓' : 'Grant'}
                  </button>
                </div>
              )}

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <label className="text-xs font-bold text-slate-700 block">Command Center Server IP / Host</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={serverIp}
                    onChange={e => setServerIp(e.target.value)}
                    placeholder="192.168.1.10"
                    className="flex-1 px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl bg-slate-50"
                  />
                  <button
                    type="button"
                    onClick={() => void saveServerConfig()}
                    className="px-4 py-2 rounded-xl bg-[#0B2249] text-white text-xs font-bold cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <label className="text-xs font-bold text-slate-700 block">State Cloud Link (Mobile Data Sync)</label>
                <input
                  type="email"
                  value={cloudEmail}
                  onChange={e => setCloudEmail(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-slate-50"
                />
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={cloudPassword}
                    onChange={e => setCloudPassword(e.target.value)}
                    placeholder="State Admin Password"
                    className="flex-1 px-3 py-2 text-xs border border-slate-200 rounded-xl bg-slate-50"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
                          method: 'POST',
                          headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
                          body: JSON.stringify({ email: cloudEmail.trim(), password: cloudPassword })
                        });
                        const data = await res.json();
                        if (!res.ok || !data?.access_token) {
                          setFeedback({ type: 'err', text: data?.msg || 'Cloud link failed' });
                          return;
                        }
                        localStorage.setItem('hero_receiver_cloud_token', data.access_token);
                        setCloudToken(data.access_token);
                        setFeedback({ type: 'ok', text: 'State Cloud linked.' });
                      } catch {
                        setFeedback({ type: 'err', text: 'Network error reaching State Cloud.' });
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-[#1D63DC] text-white text-xs font-bold cursor-pointer"
                  >
                    Link
                  </button>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <label className="text-xs font-bold text-slate-700 block">Test SOS Notification Capture</label>
                <input
                  type="text"
                  value={simPhone}
                  onChange={e => setSimPhone(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl bg-slate-50"
                />
                <input
                  type="text"
                  value={simMessage}
                  onChange={e => setSimMessage(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl bg-slate-50"
                />
                <button
                  type="button"
                  onClick={() => void handleSimulateNotification()}
                  className="w-full py-2.5 rounded-xl bg-red-600 text-white text-xs font-extrabold cursor-pointer"
                >
                  Trigger Test SOS Capture
                </button>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <label className="text-xs font-bold text-slate-700 block">Reset / Clear Old Test Data</label>
                <button
                  type="button"
                  onClick={async () => {
                    if (isNativeAndroid) {
                      const st = await HeroSmsGateway.clearAllAlerts();
                      setGatewayStatus(st);
                    }
                    setIncidents([]);
                    setNativeSmsMeta({});
                    setSelectedIncidentId(null);
                    setFeedback({ type: 'ok', text: 'Cleared all old local SOS alerts. Ready for new live messages.' });
                  }}
                  className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-extrabold cursor-pointer"
                >
                  Clear All Old Alerts &amp; Start Fresh
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* SECTION 5: ALERT DETAILS SCREEN (MODAL OVERLAY WHEN TAPPING AN SOS CARD) */}
      {selectedIncident && (
        <div className="fixed inset-0 z-50 bg-[#EEF4FB] flex flex-col overflow-y-auto">
          <div className="bg-[#0B2249] text-white px-4 py-3.5 sticky top-0 z-10 flex items-center justify-between gap-2 shadow-sm">
            <button
              type="button"
              onClick={() => setSelectedIncidentId(null)}
              className="flex items-center gap-1.5 text-sm font-bold text-white cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
              Back
            </button>
            <span className="text-sm font-extrabold">SOS Alert Details</span>
            {renderStatusPill(getDeliveryState(selectedIncident))}
          </div>

          {(() => {
            const inc = selectedIncident;
            const phone = extractReporterPhone(inc) || inc.reporterId;
            const meta = nativeSmsMeta[inc.id];
            const crumbs = extractSosBreadcrumbs(inc);
            const latest = crumbs[crumbs.length - 1];
            const lat = latest?.lat ?? inc.locationLat;
            const lng = latest?.lng ?? inc.locationLng;
            const dist = matchApDistrictByCoords(lat, lng);
            const dStatus = getDeliveryState(inc);
            const timelineEntries = parseIncidentTimeline(inc.timeline);
            const mapsUrl =
              timelineEntries.find(e => e.mapsUrl)?.mapsUrl ||
              (lat != null && lng != null ? `https://www.google.com/maps?q=${lat},${lng}` : '');

            return (
              <div className="max-w-md w-full mx-auto p-4 space-y-3.5 pb-12">
                {/* Sender & Audit Identifiers */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase text-slate-400">Sender</div>
                      <div className="text-lg font-extrabold text-[#0B2249]">{formatPhoneDisplay(phone)}</div>
                      {meta?.sender && meta.sender !== phone && (
                        <div className="text-xs text-slate-500">Contact: {meta.sender}</div>
                      )}
                    </div>
                    <span className="px-2.5 py-1 rounded-md bg-red-600 text-white text-xs font-black">SOS</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
                    <div>
                      <span className="text-slate-400 block text-[10px] font-bold uppercase">Event ID</span>
                      <span className="font-mono text-[#0B2249] break-all">{inc.id}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px] font-bold uppercase">
                        Command Incident ID
                      </span>
                      <span className="font-mono text-[#0B2249] break-all">
                        {meta?.backendIncidentId || (dStatus === 'FORWARDED' ? inc.id : 'Pending Ack')}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Location & Open in Map App */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-extrabold uppercase text-slate-500">Parsed Location</h3>
                    {lat != null && lng != null && (
                      <a
                        href={`geo:${lat},${lng}?q=${lat},${lng}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1D63DC] text-white text-[11px] font-bold"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Open in Map App
                      </a>
                    )}
                  </div>
                  <div className="text-sm font-bold text-[#0B2249]">
                    {dist ? `${dist.district}, Andhra Pradesh` : 'Location unavailable'}
                  </div>
                  <div className="text-xs font-mono text-slate-600">
                    Coordinates: {lat != null && lng != null ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : 'Location unavailable'}
                  </div>
                  {mapsUrl && (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="block text-xs font-mono text-[#1D63DC] underline break-all"
                    >
                      {mapsUrl}
                    </a>
                  )}
                </div>

                {/* Delivery, Timestamps & Forwarding Attempts */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2 text-xs">
                  <h3 className="text-xs font-extrabold uppercase text-slate-500">Forwarding &amp; Timestamps</h3>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Delivery Status</span>
                    <span className="font-bold text-[#0B2249]">{dStatus}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Backend Acknowledgement</span>
                    <span className="font-bold text-[#0B2249]">
                      {dStatus === 'FORWARDED'
                        ? meta?.forwardedAt
                          ? `Acked at ${formatAlertDateTime(meta.forwardedAt)}`
                          : 'Acknowledged ✓'
                        : 'Not yet acknowledged'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Forwarding Attempts</span>
                    <span className="font-bold font-mono text-[#0B2249]">
                      {meta?.forwardingAttempts ?? (dStatus === 'FORWARDED' ? 1 : 0)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Event Timestamp</span>
                    <span className="font-mono text-[#0B2249]">{formatAlertDateTime(inc.timestamp)}</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">Notification Captured</span>
                    <span className="font-mono text-[#0B2249]">
                      {formatAlertDateTime(meta?.firstSeenAt || inc.timestamp)}
                    </span>
                  </div>
                  {meta?.lastRelayError && (
                    <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-[11px] text-red-700 font-mono">
                      Last Error: {meta.lastRelayError}
                    </div>
                  )}
                </div>

                {/* Ordered Chronological Path (A -> B -> C) */}
                {crumbs.length > 0 && (
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2">
                    <h3 className="text-xs font-extrabold uppercase text-slate-500">
                      Ordered Caller Trail ({crumbs.length} point{crumbs.length > 1 ? 's' : ''})
                    </h3>
                    <div className="space-y-1.5">
                      {crumbs.map((pt, idx) => {
                        const lbl = idx < 26 ? String.fromCharCode(65 + idx) : `${idx + 1}`;
                        return (
                          <div
                            key={`${inc.id}-crumb-${idx}`}
                            className="flex items-center justify-between text-xs p-2 rounded-xl bg-slate-50 border border-slate-200/70"
                          >
                            <span className="font-bold text-[#0B2249]">
                              Point {lbl} • {formatAlertDateTime(pt.timestamp)}
                            </span>
                            <span className="font-mono text-slate-600">
                              {pt.lat.toFixed(4)}, {pt.lng.toFixed(4)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Original SMS Content (Auditing) */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2">
                  <h3 className="text-xs font-extrabold uppercase text-slate-500">Original SMS Content</h3>
                  <pre className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800 whitespace-pre-wrap break-words">
                    {meta?.messageBody || inc.description}
                  </pre>
                </div>

                {/* Operator Verification & Retry Actions */}
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={busyActionId === inc.id}
                    onClick={() => void handleCallAlert(inc)}
                    className="py-3 rounded-xl bg-[#1D63DC] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <PhoneCall className="w-4 h-4" />
                    Call Sender
                  </button>
                  <button
                    type="button"
                    disabled={busyActionId === inc.id}
                    onClick={() => void handleMessageAlert(inc)}
                    className="py-3 rounded-xl bg-amber-600 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <MessageSquare className="w-4 h-4" />
                    Follow-Up SMS
                  </button>
                  {dStatus !== 'FORWARDED' && (
                    <button
                      type="button"
                      disabled={busyActionId === inc.id}
                      onClick={() => void handleRetryForward(inc.id)}
                      className="col-span-2 py-3 rounded-xl bg-[#0B2249] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-4 h-4" />
                      Retry Automatic Forward Now
                    </button>
                  )}
                  {inc.status !== 'Closed' && (
                    <button
                      type="button"
                      disabled={busyActionId === inc.id}
                      onClick={() => void handleMarkSafe(inc)}
                      className="col-span-2 py-3 rounded-xl bg-emerald-600 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Mark Citizen Safe / Close Alert
                    </button>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* G. FIXED BOTTOM NAVIGATION (Home | Alerts | Analytics | Settings) */}
      <nav
        aria-label="Primary Navigation"
        className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 px-3 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(11,34,73,0.06)]"
      >
        <div className="max-w-md mx-auto grid grid-cols-4 gap-1">
          {(
            [
              { id: 'home', label: 'Home', Icon: Home },
              { id: 'alerts', label: 'Alerts', Icon: Bell },
              { id: 'analytics', label: 'Analytics', Icon: BarChart3 },
              { id: 'settings', label: 'Settings', Icon: Settings }
            ] as Array<{ id: NavTab; label: string; Icon: React.ComponentType<{ className?: string }> }>
          ).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setSelectedIncidentId(null);
                  setActiveTab(id);
                }}
                className={`flex flex-col items-center justify-center py-1.5 px-2 rounded-2xl transition cursor-pointer ${
                  active ? 'bg-[#E8F0FE] text-[#1D63DC]' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className={`text-[11px] mt-0.5 ${active ? 'font-extrabold' : 'font-semibold'}`}>
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
