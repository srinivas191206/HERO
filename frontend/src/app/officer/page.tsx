'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import { useI18n } from '../../context/I18nContext';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TacticalButton } from '../../components/ui/TacticalButton';
import { TacticalMap } from '../../components/shared/TacticalMap';
import { clientCommunicationEngine } from '../../services/communication/CommunicationEngine';
import { clientEventBus } from '../../services/events/EventBus';
import { EvidencePipeline } from '../../services/evidence/EvidencePipeline';
import { localDb } from '../../services/queue/OfflineDatabase';
import {
  Radio, ShieldAlert, MessageSquare, Camera, LogOut,
  MapPin, Battery, Server, User as UserIcon, Users, RefreshCw,
  Activity, Shield, Wifi, Send, CheckCheck, ChevronRight, AlertTriangle,
  Compass, HardDrive, Cpu, RadioTower, Map as MapIcon, Sliders, Settings,
  Navigation, PhoneCall, Siren, CheckCircle2, Volume2, Languages
} from 'lucide-react';
import { OfficerStatus, Message, Evidence, User, Incident, PoliceStation } from '../../types';
import { extractReporterPhone, extractSosBreadcrumbs } from '../../utils/sosTrailUtils';
import { computeNavigationVector } from '../../utils/offlineMapUtils';
import { MissionWorkspacePanel } from '../../components/officer/MissionWorkspacePanel';
import { OfflineIncidentReportPanel } from '../../components/officer/OfflineIncidentReportPanel';
import { MissionOfflineQueue, PendingMissionAction } from '../../services/mission/MissionOfflineQueue';
import { peerRelayService, OfflineIncidentRecord } from '../../services/mesh/PeerRelayService';
import { NearbyPeerStatus } from '../../plugins/HeroNearbyPeerPlugin';
import { AssignmentStatus, EnrichedAssignment, IncidentTimelineRecord } from '../../types';

export default function OfficerDashboard() {
  const router = useRouter();
  const { user, logout, token, isAuthenticated, isLoading, isForcedOffline, updateUserStatus, updateUserBattery } = useAuth();
  const { isOnline, queueSize, triggerLocalSOS, currentLocation, setCurrentLocation } = useApp();
  const { t, language, speak, translateFreeText } = useI18n();
  const [translatedMsgs, setTranslatedMsgs] = useState<Record<string, string>>({});
  const [translatingId, setTranslatingId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'home' | 'report' | 'map' | 'ptt' | 'messages' | 'evidence'>('home');
  const [isPttActive, setIsPttActive] = useState<boolean>(false);
  const [officerStatus, setOfficerStatus] = useState<OfficerStatus>('Available');
  const [localBattery, setLocalBattery] = useState<number>(94);
  const [radioChannel, setRadioChannel] = useState<'Alpha' | 'Bravo' | 'Charlie' | 'Delta' | 'Command'>('Alpha');
  const [showSettings, setShowSettings] = useState<boolean>(false);

  const [waveHeights, setWaveHeights] = useState<number[]>([12, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12]);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const isRecordingRequestedRef = useRef<boolean>(false);
  const pttStreamRef = useRef<MediaStream | null>(null);

  // Operational personnel, police stations, and incidents list
  const [peers, setPeers] = useState<User[]>([]);
  const [policeStations, setPoliceStations] = useState<PoliceStation[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const cached = localStorage.getItem('hero_officer_cached_incidents');
      return cached ? (JSON.parse(cached) as Incident[]) : [];
    } catch {
      return [];
    }
  });
  const [activeNavIncidentId, setActiveNavIncidentId] = useState<string | null>(null);
  const [missionBusyId, setMissionBusyId] = useState<string | null>(null);
  const [simulatedNavPos, setSimulatedNavPos] = useState<{ lat: number; lng: number; heading: number } | null>(null);

  // Chat State
  const [chatMessage, setChatMessage] = useState<string>('');
  const [selectedRecipient, setSelectedRecipient] = useState<string>('all');
  const [chatMessages, setChatMessages] = useState<Message[]>([
    {
      id: 'm1',
      senderId: 'u_disp1',
      recipientId: null,
      teamId: 't1',
      body: 'DISPATCH (D101): Alpha Team, verify location coordinate check near HQ Control.',
      priority: 5,
      timestamp: Date.now() - 3600000,
      isBroadcast: true
    }
  ]);

  // Evidence state
  const [evidenceList, setEvidenceList] = useState<Evidence[]>([]);
  const [evidenceDesc, setEvidenceDesc] = useState<string>('');
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [cameraAvailable, setCameraAvailable] = useState<boolean>(false);
  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [capturedThumbnail, setCapturedThumbnail] = useState<string | null>(null);

  // R1 Offline Incident Reporting & Nearby Peer Relay state
  const [offlineIncidents, setOfflineIncidents] = useState<OfflineIncidentRecord[]>([]);
  const [peerStatus, setPeerStatus] = useState<NearbyPeerStatus>(() => peerRelayService.getStatus());
  const [isSyncingPeerIncidents, setIsSyncingPeerIncidents] = useState<boolean>(false);
  const [peerSyncNotice, setPeerSyncNotice] = useState<string | null>(null);

  // Time state
  const [currentTime, setCurrentTime] = useState<string>('00:00');

  // Slide-to-SOS state
  const [sliderVal, setSliderVal] = useState<number>(0);

  // Live video stream hooks
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const lastStationsFetchRef = useRef<number>(0);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);

  useEffect(() => {
    if (activeTab === 'messages') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, activeTab]);

  // Track time clock
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const hrs = String(now.getHours()).padStart(2, '0');
      const mins = String(now.getMinutes()).padStart(2, '0');
      setCurrentTime(`${hrs}:${mins}`);
    };
    updateTime();
    const interval = setInterval(updateTime, 60000);
    return () => clearInterval(interval);
  }, []);

  // Keep AuthContext status/battery synced so AppContext's single real-GPS heartbeat transmits accurate telemetry
  useEffect(() => {
    if (!user) return;
    if (user.status !== officerStatus) {
      updateUserStatus(officerStatus);
    }
  }, [officerStatus]);

  useEffect(() => {
    if (!user) return;
    if (user.battery !== localBattery) {
      updateUserBattery(localBattery);
    }
  }, [localBattery]);

  const getBackendUrl = () => {
    if (typeof window !== 'undefined') {
      const savedIp = localStorage.getItem('tactical_server_ip');
      if (savedIp) {
        return `http://${savedIp}:5001`;
      }
      return `http://${window.location.hostname}:5001`;
    }
    return 'http://localhost:5001';
  };

  // Fetch operational telemetry from local/LAN Police Node (works offline without internet unless blackout simulated)
  const [assignments, setAssignments] = useState<EnrichedAssignment[]>([]);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string | null>(null);
  const [missionDetail, setMissionDetail] = useState<{
    timeline: IncidentTimelineRecord[];
    evidence: Evidence[];
  } | null>(null);
  const [pendingMissionActions, setPendingMissionActions] = useState<PendingMissionAction[]>([]);
  const [missionNotice, setMissionNotice] = useState<{ type: 'info' | 'warning' | 'error'; message: string } | null>(null);
  const seenAssignmentKeysRef = useRef<Set<string>>(new Set());

  const loadMissionDetail = async (assignmentId: string) => {
    if (!token || isForcedOffline || !assignmentId) return;
    try {
      const res = await fetch(`${getBackendUrl()}/api/assignments/${encodeURIComponent(assignmentId)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setMissionDetail({
          timeline: Array.isArray(data?.timeline) ? data.timeline : [],
          evidence: Array.isArray(data?.evidence) ? data.evidence : []
        });
      }
    } catch {
      // Offline detail recovery uses cached incident metadata already in assignments
    }
  };

  const fetchMissions = async () => {
    if (!user) return;
    const queued = MissionOfflineQueue.loadPendingActions(user.id);
    setPendingMissionActions(queued);

    if (!token || isForcedOffline) {
      const cached = MissionOfflineQueue.loadCachedMissions(user.id);
      if (cached.length > 0) setAssignments(cached);
      return;
    }

    try {
      const res = await fetch(`${getBackendUrl()}/api/assignments?enriched=true&limit=100`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const list = (await res.json()) as EnrichedAssignment[];
        setAssignments(list);
        MissionOfflineQueue.saveCachedMissions(user.id, list);
        if (list.length > 0) {
          setSelectedAssignmentId(prev => {
            if (prev && list.some(a => a.id === prev)) return prev;
            const preferred = list.find(a => !['completed', 'cancelled', 'unavailable'].includes(a.status)) || list[0];
            return preferred?.id || null;
          });
        }
      }
    } catch {
      const cached = MissionOfflineQueue.loadCachedMissions(user.id);
      if (cached.length > 0) setAssignments(cached);
    }
  };

  const handleSyncMissionQueue = async () => {
    if (!user || !token || isForcedOffline) return;
    const result = await MissionOfflineQueue.flushPendingActions(user.id, getBackendUrl(), token);
    setPendingMissionActions(result.remaining);
    if (result.conflictCount > 0) {
      setMissionNotice({
        type: 'warning',
        message: `${result.conflictCount} offline mission update(s) conflicted with newer command state (cancelled/reassigned). Review conflict banner.`
      });
    } else if (result.syncedCount > 0) {
      setMissionNotice({
        type: 'info',
        message: `Synced ${result.syncedCount} offline mission update(s) with command.`
      });
    }
    await fetchMissions();
    if (selectedAssignmentId) {
      await loadMissionDetail(selectedAssignmentId);
    }
  };

  const handleDismissMissionConflict = (actionId: string) => {
    if (!user) return;
    const remaining = MissionOfflineQueue.dismissConflictAction(user.id, actionId);
    setPendingMissionActions(remaining);
    void fetchMissions();
  };

  const handleTransitionMissionStatus = async (
    assignment: EnrichedAssignment,
    nextStatus: AssignmentStatus,
    notes?: string
  ) => {
    if (!user) return;
    setMissionBusyId(assignment.id);
    try {
      if (!token || isForcedOffline || (typeof window !== 'undefined' && !window.navigator.onLine)) {
        const queued = MissionOfflineQueue.enqueueAction(user.id, {
          assignmentId: assignment.id,
          kind: 'status',
          targetStatus: nextStatus,
          note: notes,
          expectedUpdatedAt: assignment.updatedAt
        });
        setPendingMissionActions(queued);
        setMissionNotice({
          type: 'warning',
          message: `Offline: Queued "${nextStatus.replace(/_/g, ' ')}" for ${assignment.incidentReferenceNumber || assignment.id}. Awaiting reconnect confirmation.`
        });
        return;
      }

      const idempotencyKey = `web_${assignment.id}_${nextStatus}_${Date.now()}`;
      const res = await fetch(`${getBackendUrl()}/api/assignments/${encodeURIComponent(assignment.id)}/status`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          status: nextStatus,
          notes,
          expectedUpdatedAt: assignment.updatedAt,
          idempotencyKey
        })
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409 || body?.conflict) {
        setMissionNotice({
          type: 'error',
          message: body?.error || 'Conflict: This assignment was modified or cancelled by command. Refreshing state.'
        });
        await fetchMissions();
        return;
      }
      if (!res.ok) {
        setMissionNotice({
          type: 'error',
          message: body?.error || `Failed to update assignment (${res.status}).`
        });
        return;
      }

      if (nextStatus === 'completed' || nextStatus === 'unavailable' || nextStatus === 'unable_to_locate') {
        setOfficerStatus('Available');
      } else {
        setOfficerStatus('Busy');
      }

      await fetchMissions();
      await loadMissionDetail(assignment.id);
    } catch {
      const queued = MissionOfflineQueue.enqueueAction(user.id, {
        assignmentId: assignment.id,
        kind: 'status',
        targetStatus: nextStatus,
        note: notes,
        expectedUpdatedAt: assignment.updatedAt
      });
      setPendingMissionActions(queued);
      setMissionNotice({
        type: 'warning',
        message: `Network unreachable: Queued "${nextStatus.replace(/_/g, ' ')}" locally for ordered sync on reconnect.`
      });
    } finally {
      setMissionBusyId(null);
    }
  };

  const handleAddMissionNote = async (assignment: EnrichedAssignment, note: string) => {
    if (!user || !note.trim()) return;
    setMissionBusyId(assignment.id);
    try {
      if (!token || isForcedOffline || (typeof window !== 'undefined' && !window.navigator.onLine)) {
        const queued = MissionOfflineQueue.enqueueAction(user.id, {
          assignmentId: assignment.id,
          kind: 'note',
          note: note.trim(),
          expectedUpdatedAt: assignment.updatedAt
        });
        setPendingMissionActions(queued);
        setMissionNotice({
          type: 'warning',
          message: 'Offline: Operational field note queued for upload on reconnect.'
        });
        return;
      }

      const res = await fetch(`${getBackendUrl()}/api/assignments/${encodeURIComponent(assignment.id)}/notes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          note: note.trim(),
          idempotencyKey: `note_${assignment.id}_${Date.now()}`
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMissionNotice({ type: 'error', message: body?.error || 'Failed to save operational note.' });
        return;
      }
      await fetchMissions();
      await loadMissionDetail(assignment.id);
    } catch {
      const queued = MissionOfflineQueue.enqueueAction(user.id, {
        assignmentId: assignment.id,
        kind: 'note',
        note: note.trim(),
        expectedUpdatedAt: assignment.updatedAt
      });
      setPendingMissionActions(queued);
    } finally {
      setMissionBusyId(null);
    }
  };

  useEffect(() => {
    if (!user) return;
    const cached = MissionOfflineQueue.loadCachedMissions(user.id);
    if (cached.length > 0 && assignments.length === 0) {
      setAssignments(cached);
    }
    setPendingMissionActions(MissionOfflineQueue.loadPendingActions(user.id));
    if (token && !isForcedOffline) {
      void fetchMissions();
    }
  }, [user?.id, token, isForcedOffline]);

  useEffect(() => {
    if (selectedAssignmentId && token && !isForcedOffline) {
      void loadMissionDetail(selectedAssignmentId);
    }
  }, [selectedAssignmentId, token, isForcedOffline]);

  useEffect(() => {
    if (!user) return;

    const handleAssignmentEvent = (payload: any) => {
      const asn = payload?.assignment;
      if (!asn) return;
      const isMine =
        (asn.assigneeType === 'officer' && asn.assigneeId === user.id) ||
        (asn.assigneeType === 'team' && Boolean(user.teamId) && asn.assigneeId === user.teamId);
      if (!isMine) return;

      const dedupKey = `${asn.id}:${asn.status}:${asn.updatedAt}`;
      if (seenAssignmentKeysRef.current.has(dedupKey)) return;
      seenAssignmentKeysRef.current.add(dedupKey);

      if (asn.status === 'cancelled') {
        setMissionNotice({
          type: 'warning',
          message: `Mission Cancelled / Reassigned by command (${asn.incidentId}). Assignment actions locked.`
        });
      } else if (asn.status === 'assigned' || asn.status === 'pending') {
        setMissionNotice({
          type: 'info',
          message: `New Dispatch Assignment received (${asn.priority}): ${asn.notes || asn.incidentId}`
        });
        setSelectedAssignmentId(asn.id);
      }

      void fetchMissions();
      if (asn.id === selectedAssignmentId) {
        void loadMissionDetail(asn.id);
      }
    };

    const unsubAsnCreated = clientEventBus.subscribe('assignment:created', handleAssignmentEvent);
    const unsubAsnUpdated = clientEventBus.subscribe('assignment:updated', handleAssignmentEvent);
    const unsubTimeline = clientEventBus.subscribe('timeline:updated', (data: any) => {
      if (selectedAssignmentId && data?.incidentId) {
        void loadMissionDetail(selectedAssignmentId);
      }
    });
    const unsubEvAck = clientEventBus.subscribe('evidence:ack', (ack: any) => {
      if (!ack?.id) return;
      setEvidenceList(prev =>
        prev.map(item =>
          item.id === ack.id
            ? {
              ...item,
              syncStatus: ack.status === 'delivered' ? 'delivered' : 'failed',
              ...(ack.hash ? { hash: ack.hash } : {}),
              ...(typeof ack.hashVerified === 'boolean' ? { hashVerified: ack.hashVerified } : {})
            }
            : item
        )
      );
      if (ack.status === 'delivered' && selectedAssignmentId) {
        void loadMissionDetail(selectedAssignmentId);
      }
    });
    const unsubEvSynced = clientEventBus.subscribe('evidence:synced', (data: any) => {
      if (!data?.id) return;
      setEvidenceList(prev =>
        prev.map(item => (item.id === data.id ? { ...item, syncStatus: 'delivered' } : item))
      );
    });
    const unsubEvFailed = clientEventBus.subscribe('evidence:failed', (data: any) => {
      if (!data?.id) return;
      setEvidenceList(prev =>
        prev.map(item => (item.id === data.id ? { ...item, syncStatus: 'failed' } : item))
      );
    });
    const unsubOnline = clientEventBus.subscribe('network:online', () => {
      void handleSyncMissionQueue();
    });

    return () => {
      unsubAsnCreated();
      unsubAsnUpdated();
      unsubTimeline();
      unsubEvAck();
      unsubEvSynced();
      unsubEvFailed();
      unsubOnline();
    };
  }, [user?.id, user?.teamId, token, isForcedOffline, selectedAssignmentId]);

  const fetchTelemetry = async () => {
    if (!token || isForcedOffline) return;
    try {
      await fetchMissions();
      const peersRes = await fetch(`${getBackendUrl()}/api/officers`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (peersRes.ok) {
        const data = await peersRes.json();
        setPeers(data.filter((u: User) => u.id !== user?.id));
      }

      const incRes = await fetch(`${getBackendUrl()}/api/incidents`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (incRes.ok) {
        const data = await incRes.json();
        setIncidents(data);
        try {
          localStorage.setItem('hero_officer_cached_incidents', JSON.stringify(data));
        } catch { }
      }

      const shouldRefreshStations =
        !lastStationsFetchRef.current || Date.now() - lastStationsFetchRef.current >= 300_000;
      const [stRes, msgRes] = await Promise.all([
        shouldRefreshStations
          ? fetch(`${getBackendUrl()}/api/police-stations`, {
              headers: { Authorization: `Bearer ${token}` }
            })
          : Promise.resolve(null),
        fetch(`${getBackendUrl()}/api/messages`, {
          headers: { Authorization: `Bearer ${token}` }
        })
      ]);
      if (stRes && stRes.ok) {
        lastStationsFetchRef.current = Date.now();
        setPoliceStations(await stRes.json());
      }
      if (msgRes.ok) {
        const serverMsgs: Message[] = await msgRes.json();
        if (serverMsgs.length > 0) {
          setChatMessages(prev => {
            const byId = new Map(prev.map(m => [m.id, m]));
            for (const m of serverMsgs) byId.set(m.id, m);
            return Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp);
          });
        }
      }
    } catch (err) {
      console.warn('Local Police Node temporarily unreachable, continuing with cached offline queue', err);
    }
  };

  useEffect(() => {
    fetchTelemetry();
    if (!isForcedOffline) {
      const pollTimer = setInterval(fetchTelemetry, 10000);
      return () => clearInterval(pollTimer);
    }
  }, [token, isForcedOffline]);

  // Sync state & messages list on startup
  useEffect(() => {
    const loadCache = async () => {
      try {
        const cachedMsgs = await localDb.cachedMessages.orderBy('timestamp').toArray();
        if (cachedMsgs.length > 0) {
          setChatMessages(cachedMsgs);
        }
        const cachedEv = await localDb.cachedEvidence.orderBy('timestamp').reverse().toArray();
        setEvidenceList(cachedEv);
      } catch (err) {
        console.warn('[OfficerDashboard] Failed to load cached telemetry data:', err);
      }
    };
    loadCache();
  }, [activeTab]);

  const playChirp = (frequency = 600, duration = 0.08) => {
    if (typeof window !== 'undefined' && window.AudioContext) {
      try {
        const audioCtx = new AudioContext();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.frequency.setValueAtTime(frequency, audioCtx.currentTime);
        gain.gain.setValueAtTime(0.01, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + duration);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + duration);
      } catch (_) { }
    }
  };

  // Event Bus listeners for Socket.IO updates
  useEffect(() => {
    const unsubMsg = clientEventBus.subscribe('message:received', (msg: Message) => {
      setChatMessages(prev => {
        if (prev.some(m => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
      // Automatically confirm per-device delivery ACK for broadcasts (R3.2)
      if (msg?.id && msg.isBroadcast && token && msg.senderId !== user?.id) {
        fetch(`${getBackendUrl()}/api/messages/${encodeURIComponent(msg.id)}/ack`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        }).catch(() => {});
      }
    });

    const unsubAck = clientEventBus.subscribe('message:synced', () => {
      localDb.cachedMessages.orderBy('timestamp').toArray().then(setChatMessages);
    });

    const unsubReceipt = clientEventBus.subscribe('message:receipt', (receipt: any) => {
      if (!receipt?.id) return;
      setChatMessages(prev =>
        prev.map(m => {
          if (m.id !== receipt.id) return m;
          const isRead = m.deliveryStatus === 'read' || receipt.deliveryStatus === 'read';
          const nextStatus: 'delivered' | 'read' = isRead ? 'read' : 'delivered';
          return {
            ...m,
            deliveryStatus: nextStatus,
            deliveredAt: m.deliveredAt || receipt.deliveredAt || Date.now(),
            readAt: isRead ? (m.readAt || receipt.readAt || Date.now()) : (m.readAt || null),
            readBy: isRead ? (m.readBy || receipt.readBy || null) : (m.readBy || null),
            syncStatus: nextStatus
          };
        })
      );
    });

    const handleVoiceStream = (data: any) => {
      if (user && data.senderId === user.id) return;
      if (data.channel && data.channel !== 'Command' && data.channel !== radioChannel) return;
      playChirp(600, 0.08);
      if (data.audioData.startsWith('MOCK_SPEECH:')) {
        const text = data.audioData.replace('MOCK_SPEECH:', '');
        if (typeof window !== 'undefined' && window.speechSynthesis) {
          const utterance = new SpeechSynthesisUtterance(text);
          const savedLang = window.localStorage.getItem('hero_language');
          utterance.lang = savedLang === 'te' ? 'te-IN' : savedLang === 'hi' ? 'hi-IN' : 'en-IN';
          utterance.rate = 0.95;
          window.speechSynthesis.speak(utterance);
        }
      } else {
        const audio = new Audio(data.audioData);
        audio.play().catch(e => console.log('Audio play failed:', e));
      }
    };

    const unsubVoice = clientEventBus.subscribe('voice:stream_received', handleVoiceStream);

    const handleStatusChange = (data: any) => {
      if (user && data.userId === user.id) {
        setOfficerStatus(data.status);
      }
    };
    const unsubStatus = clientEventBus.subscribe('officer:status_change', handleStatusChange);
    const unsubInc = clientEventBus.subscribe('incident:updated', () => {
      void fetchTelemetry();
    });

    return () => {
      unsubMsg();
      unsubAck();
      unsubReceipt();
      unsubVoice();
      unsubStatus();
      unsubInc();
    };
  }, [user]);

  // Initialize R1 PeerRelayService & auto-sync offline/peer-relayed incidents + message receipts on reconnect
  const syncPeerOfflineData = async () => {
    if (!token || isForcedOffline) return;
    setIsSyncingPeerIncidents(true);
    try {
      const res = await peerRelayService.syncAllPendingIncidents(getBackendUrl(), token);
      await peerRelayService.syncPendingMessagesAndReceipts(getBackendUrl(), token);
      if (res.syncedCount > 0) {
        setPeerSyncNotice(
          `Synced ${res.syncedCount} offline incident(s)${res.mergedCount > 0 ? ` (${res.mergedCount} duplicate(s) merged by ID)` : ''}.`
        );
        void fetchTelemetry();
      }
    } catch (err: any) {
      setPeerSyncNotice(err?.message || 'Pending sync deferred until node reachable.');
    } finally {
      setIsSyncingPeerIncidents(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    setOfflineIncidents(peerRelayService.loadOfflineIncidents());
    void peerRelayService.init(user.id, user.name);

    const unsubIncList = clientEventBus.subscribe('peer_relay:incidents_changed', (items: OfflineIncidentRecord[]) => {
      setOfflineIncidents(items);
    });
    const unsubPeerStatus = clientEventBus.subscribe('peer_relay:status', (status: NearbyPeerStatus) => {
      setPeerStatus(status);
    });
    const unsubPeerRx = clientEventBus.subscribe('peer_relay:incident_received', (ev: { from?: string }) => {
      setPeerSyncNotice(`Received relayed incident via Nearby Connections from ${ev?.from || 'peer'}.`);
    });
    const unsubOnlinePeer = clientEventBus.subscribe('network:online', () => {
      void syncPeerOfflineData();
    });

    return () => {
      unsubIncList();
      unsubPeerStatus();
      unsubPeerRx();
      unsubOnlinePeer();
    };
  }, [user?.id, token, isForcedOffline]);

  useEffect(() => {
    if (isOnline && token && !isForcedOffline) {
      void syncPeerOfflineData();
    }
  }, [isOnline, token, isForcedOffline]);

  // Emit Read Receipts whenever the officer views incoming messages
  useEffect(() => {
    if (activeTab !== 'messages' || !user) return;
    const unreadIds = chatMessages
      .filter(m => m.id !== 'm1' && m.senderId !== user.id && m.deliveryStatus !== 'read')
      .map(m => m.id);
    if (unreadIds.length > 0) {
      void clientCommunicationEngine.markMessagesRead(
        user.id,
        unreadIds,
        !isForcedOffline && token ? getBackendUrl() : undefined,
        token
      );
    }
  }, [activeTab, chatMessages, user?.id, token, isForcedOffline]);

  // Request Camera Stream when entering Evidence Tab
  useEffect(() => {
    if (activeTab === 'evidence') {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
          .then(stream => {
            setMediaStream(stream);
            setCameraAvailable(true);
            if (videoRef.current) {
              videoRef.current.srcObject = stream;
            }
          })
          .catch(() => {
            setCameraAvailable(false);
          });
      } else {
        setCameraAvailable(false);
      }
    } else {
      if (mediaStream) {
        try {
          mediaStream.getTracks().forEach(track => track.stop());
        } catch (_) { }
        setMediaStream(null);
      }
    }

    return () => {
      if (mediaStream) {
        try {
          mediaStream.getTracks().forEach(track => track.stop());
        } catch (_) { }
      }
    };
  }, [activeTab]);

  // Request Microphone Stream when entering Radio/PTT Tab
  useEffect(() => {
    if (activeTab === 'ptt') {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        navigator.mediaDevices.getUserMedia({ audio: true })
          .then(stream => {
            pttStreamRef.current = stream;
            console.log('[PTT] Microphone stream warm and active.');
          })
          .catch(err => {
            console.warn('PTT microphone access blocked or failed:', err);
          });
      }
    } else {
      if (pttStreamRef.current) {
        try {
          pttStreamRef.current.getTracks().forEach(track => track.stop());
        } catch (_) { }
        pttStreamRef.current = null;
      }
    }

    return () => {
      if (pttStreamRef.current) {
        try {
          pttStreamRef.current.getTracks().forEach(track => track.stop());
        } catch (_) { }
      }
    };
  }, [activeTab]);

  // Handle PTT Voice Chirp waves bounce interval
  useEffect(() => {
    if (isPttActive) {
      const timer = setInterval(() => {
        setWaveHeights(Array.from({ length: 11 }, () => Math.floor(Math.random() * 30) + 10));
      }, 70);
      return () => clearInterval(timer);
    } else {
      setWaveHeights([12, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12]);
    }
  }, [isPttActive]);

  // Redirect if not logged in
  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace('/login');
    }
  }, [isAuthenticated, isLoading, router]);

  if (isLoading || !user) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-slate-50 font-sans text-xs uppercase tracking-widest text-slate-400">
        <RefreshCw className="w-6 h-6 animate-spin text-sky-600 mb-2" />
        <span>Syncing terminal credentials...</span>
      </div>
    );
  }

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSliderVal(parseInt(e.target.value));
  };

  const handleSliderRelease = () => {
    if (sliderVal >= 90) {
      setSliderVal(100);
      executeSOS();
    } else {
      setSliderVal(0);
    }
  };

  const executeSOS = async () => {
    setOfficerStatus('Emergency');

    // Play dual oscillator siren chirps
    if (typeof window !== 'undefined' && window.AudioContext) {
      try {
        const audioCtx = new AudioContext();
        const osc1 = audioCtx.createOscillator();
        const osc2 = audioCtx.createOscillator();
        const gain = audioCtx.createGain();

        osc1.type = 'sawtooth';
        osc1.frequency.setValueAtTime(800, audioCtx.currentTime);
        osc1.frequency.linearRampToValueAtTime(1000, audioCtx.currentTime + 0.3);

        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(805, audioCtx.currentTime);

        gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.6);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(audioCtx.destination);

        osc1.start();
        osc2.start();
        osc1.stop(audioCtx.currentTime + 0.6);
        osc2.stop(audioCtx.currentTime + 0.6);
      } catch (_) { }
    }

    try {
      await triggerLocalSOS();
    } catch (err) {
      console.log('SOS queued locally');
    }

    setTimeout(() => {
      setSliderVal(0);
    }, 2500);
  };

  // Real-time messaging transmission enqueuing
  const handleSendMessage = async () => {
    if (!chatMessage.trim()) return;

    try {
      const isBroadcast = selectedRecipient === 'all';
      const isTeam = selectedRecipient === 'team';
      const isStation = selectedRecipient.startsWith('station:');
      const targetStationId = isStation ? selectedRecipient.slice('station:'.length) : null;

      const sent = await clientCommunicationEngine.sendMessage({
        senderId: user.id,
        recipientId: !isBroadcast && !isTeam && !isStation ? selectedRecipient : null,
        teamId: isTeam ? (user.teamId || 't1') : null,
        policeStationId: targetStationId,
        body: chatMessage,
        isBroadcast
      });

      setChatMessages(prev => [...prev, sent]);
      setChatMessage('');

      // Click sound chirp
      if (typeof window !== 'undefined' && window.AudioContext) {
        try {
          const audioCtx = new AudioContext();
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.frequency.setValueAtTime(1200, audioCtx.currentTime);
          gain.gain.setValueAtTime(0.015, audioCtx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.05);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start();
          osc.stop(audioCtx.currentTime + 0.05);
        } catch (_) { }
      }
    } catch (err) {
      console.error('Failed to dispatch message:', err);
    }
  };

  // PTT Radio chirps & recording
  const handlePttStart = async () => {
    setIsPttActive(true);
    isRecordingRequestedRef.current = true;
    if (typeof window !== 'undefined' && window.AudioContext) {
      try {
        const audioCtx = new AudioContext();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.frequency.setValueAtTime(750, audioCtx.currentTime);
        gain.gain.setValueAtTime(0.012, audioCtx.currentTime);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.04);
      } catch (_) { }
    }

    // Initialize Media Recording with pre-warmed stream
    audioChunksRef.current = [];
    if (pttStreamRef.current) {
      try {
        const mediaRecorder = new MediaRecorder(pttStreamRef.current);
        mediaRecorderRef.current = mediaRecorder;

        mediaRecorder.ondataavailable = (event) => {
          if (event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };

        mediaRecorder.onstop = () => {
          if (audioChunksRef.current.length > 0) {
            const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
            const reader = new FileReader();
            reader.readAsDataURL(audioBlob);
            reader.onloadend = () => {
              const base64Audio = reader.result as string;
              // Send base64 audio chunk via clientCommunicationEngine
              clientCommunicationEngine.sendVoiceChunk(user.id, base64Audio, radioChannel);
            };
          }
        };

        mediaRecorder.start();
      } catch (err) {
        console.warn('Failed to start MediaRecorder on pre-warmed stream:', err);
        mediaRecorderRef.current = null;
      }
    }
  };

  const handlePttEnd = () => {
    setIsPttActive(false);
    isRecordingRequestedRef.current = false;
    if (typeof window !== 'undefined' && window.AudioContext) {
      try {
        const audioCtx = new AudioContext();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.frequency.setValueAtTime(300, audioCtx.currentTime);
        gain.gain.setValueAtTime(0.008, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.06);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.06);
      } catch (_) { }
    }

    // Stop recording
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
    } else {
      // Fallback: If microphone was blocked/unsupported or request was too short to start recorder
      const displayName = user && user.role === 'officer' && !user.name.startsWith('Officer')
        ? `Officer ${user.name}`
        : (user ? user.name : 'Unknown Officer');
      const synthText = `${displayName} transmitting on Channel ${radioChannel}`;
      clientCommunicationEngine.sendVoiceChunk(user.id, `MOCK_SPEECH:${synthText}`, radioChannel);
    }
  };

  // Ingest captured photos through Evidence Pipeline
  const handleCaptureEvidence = async () => {
    if (!evidenceDesc.trim()) {
      setEvidenceError('Evidence description is required before capture.');
      return;
    }
    setEvidenceError(null);
    setIsCapturing(true);

    if (typeof window !== 'undefined' && window.AudioContext) {
      try {
        const audioCtx = new AudioContext();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(150, audioCtx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(1200, audioCtx.currentTime + 0.08);
        gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.12);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.15);
      } catch (_) { }
    }

    let base64Image = '';

    if (videoRef.current && canvasRef.current && mediaStream) {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 480;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        base64Image = canvas.toDataURL('image/jpeg', 0.6);
      }
    }

    if (!base64Image && canvasRef.current) {
      const canvas = canvasRef.current;
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(0, 0, 640, 480);
        ctx.strokeStyle = '#0284C7';
        ctx.lineWidth = 4;
        ctx.strokeRect(20, 20, 600, 440);

        ctx.beginPath();
        ctx.arc(320, 240, 80, 0, 2 * Math.PI);
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 24px sans-serif';
        ctx.fillText(`SECURE TELEMETRY FEED`, 60, 80);
        ctx.fillText(`DESC: ${evidenceDesc.toUpperCase()}`, 60, 120);
        ctx.fillText(
          currentLocation
            ? `GPS: ${currentLocation.lat.toFixed(5)} / ${currentLocation.lng.toFixed(5)}`
            : 'GPS: UNAVAILABLE',
          60,
          160
        );
        base64Image = canvas.toDataURL('image/jpeg', 0.6);
      }
    }

    try {
      const targetMission =
        assignments.find(a => a.id === selectedAssignmentId) ||
        assignments.find(a => !['completed', 'cancelled', 'unavailable'].includes(a.status)) ||
        null;
      const ev = await EvidencePipeline.processAndQueue(
        user.id,
        targetMission?.incidentId || null,
        evidenceDesc,
        base64Image,
        currentLocation ? { latitude: currentLocation.lat, longitude: currentLocation.lng } : null,
        { assignmentId: targetMission?.id || null }
      );
      if (token && !isForcedOffline) {
        EvidencePipeline.uploadViaRest(ev, getBackendUrl(), token)
          .then(result => {
            if (result.ok) {
              setEvidenceList(prev => prev.map(item => (item.id === ev.id ? { ...item, syncStatus: 'delivered' } : item)));
              if (targetMission?.id) void loadMissionDetail(targetMission.id);
            }
          })
          .catch(() => { });
      }

      setEvidenceList(prev => [ev, ...prev]);
      setCapturedThumbnail(evidenceDesc);
      setEvidenceDesc('');
    } catch (err) {
      console.error('Evidence pipeline capture failed:', err);
    } finally {
      setIsCapturing(false);
      setTimeout(() => setCapturedThumbnail(null), 3000);
    }
  };

  return (
    <div className="flex-1 bg-slate-50 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-sky-50/40 via-slate-50 to-slate-100 flex flex-col min-h-screen text-slate-800 font-sans pb-36 selection:bg-sky-200">
      {/* Hidden canvas */}
      <canvas ref={canvasRef} className="hidden" />


      {/* TOP HERO HEADER CARD */}
      <div className="bg-[#0B1739] text-white px-5 py-4 shadow-md relative overflow-hidden select-none z-20">
        {/* Tricolor accent bar */}
        <div className="absolute top-0 left-0 right-0 h-1 flex">
          <div className="flex-1 bg-[#FF9933]" />
          <div className="flex-1 bg-white" />
          <div className="flex-1 bg-[#138808]" />
        </div>

        <div className="flex items-center justify-between mt-1">
          <div className="flex items-center gap-3.5">
            <img src="/hero-logo.png" className="w-12 h-12 object-contain rounded-xl bg-white p-0.5 shadow-sm flex-shrink-0" alt="HERO Emblem" />
            <div>
              <h1 className="text-base font-black tracking-widest text-white uppercase leading-none font-sans">
                HERO
              </h1>
              <h2 className="text-[9px] text-slate-300 font-extrabold tracking-wider uppercase mt-1 leading-none">
                HYBRID EMERGENCY RESPONSE OPERATIONS
              </h2>
              <span className="text-[9.5px] text-slate-300 font-bold tracking-wider block mt-1.5 leading-none">
                सुरक्षित • समन्वित • तत्पर • प्रभावी
              </span>
            </div>
          </div>

          <div className="flex flex-col items-end gap-1.5">
            <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[9px] font-black uppercase border ${isOnline ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-400' : 'border-amber-500/40 bg-amber-950/60 text-amber-300'
              }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-emerald-400 animate-pulse shadow-[0_0_6px_#10B981]' : 'bg-amber-400'}`} />
              {isOnline ? t.officer.connectedLabel : t.officer.offlineQueueLabel}
            </span>
            <span className="text-[8.5px] font-mono text-emerald-400 font-bold tracking-tight">
              {user.districtCode || 'ELR'} • {isOnline ? t.officer.localNodeLinked : `BUFFERED (${queueSize})`}
            </span>
          </div>
        </div>
      </div>

      {/* MAIN PREMIUM APP HEADER */}
      <header className="bg-white border-b border-slate-100 px-3 sm:px-6 py-3 sm:py-4 flex justify-between items-center gap-2 shadow-sm z-10">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="min-w-0">
            <h1 className="text-sm font-black text-slate-900 tracking-tight leading-tight uppercase truncate">
              Officer {user.name.split(' ')[1] || user.name}
            </h1>
            <span className="text-[9px] text-slate-600 font-mono mt-1 block uppercase tracking-wider font-bold truncate">
              {user.badgeNumber} • {user.policeStationName ? `${user.policeStationName} PS` : user.districtName || 'District Hub'} ({user.teamId || 'HQ'})
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <StatusBadge status={officerStatus} />
          <div className="bg-sky-500 text-white p-2 rounded-xl shadow-[0_4px_12px_rgba(14,165,233,0.25)] border border-sky-400">
            <RadioTower className="w-4 h-4 animate-pulse" />
          </div>
          <button
            onClick={() => setShowSettings(!showSettings)}
            className={`p-2 border rounded-xl transition cursor-pointer shadow-sm ${showSettings ? 'bg-sky-500 border-sky-500 text-white shadow-[0_4px_12px_rgba(14,165,233,0.25)]' : 'bg-white border-slate-200/60 text-slate-500 hover:text-slate-800 hover:bg-slate-50 hover:shadow-md'
              }`}
            title="Diagnostics Dashboard"
          >
            <Sliders className="w-4 h-4" />
          </button>
          <button
            onClick={handleLogout}
            className="p-2 border border-slate-200/60 bg-white hover:bg-red-50 text-slate-450 hover:text-red-500 hover:border-red-200 rounded-xl transition cursor-pointer shadow-sm hover:shadow-md"
            title="Disconnect Terminal Link"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* DISASTER WARNING BANNER */}
      {!isOnline && (
        <div className="bg-gradient-to-r from-red-600 to-amber-600 text-white text-center py-2 px-4 flex items-center justify-center gap-2 text-[10px] font-mono font-black tracking-wider uppercase shadow-md z-10 animate-pulse">
          <ShieldAlert className="w-4 h-4" />
          <span>MESH NETWORK MODE ACTIVATED • SYNCHRONIZING OFFLINE QUEUE ({queueSize})</span>
        </div>
      )}

      {/* INNER VIEWPORT WRAPPER */}
      <main className="flex-1 max-w-5xl w-full mx-auto p-4 md:p-6 space-y-6">

        {/* SETTINGS / DIAGNOSTICS SLIDE DRAWER */}
        {showSettings && (
          <div className="bg-white border border-slate-100 rounded-3xl p-5 shadow-md space-y-4 animate-scaleUp">
            <div className="flex justify-between items-center border-b border-slate-100 pb-2">
              <h3 className="text-xs font-black uppercase text-slate-800 flex items-center gap-2">
                <Sliders className="w-4 h-4 text-sky-600" />
                Hardware Diagnostics & Telemetry
              </h3>
              <button onClick={() => setShowSettings(false)} className="text-slate-400 hover:text-slate-800 font-bold">✕</button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-slate-50/60 p-4 rounded-2xl border border-slate-100 space-y-3">
                <span className="text-[9px] font-extrabold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                  <Battery className="w-4 h-4 text-emerald-500" />
                  Battery Simulation
                </span>
                <div className="space-y-2">
                  <div className="flex justify-between text-xs font-bold text-slate-700">
                    <span>Charge:</span>
                    <span>{localBattery}%</span>
                  </div>
                  <input
                    type="range"
                    min="10"
                    max="100"
                    value={localBattery}
                    onChange={(e) => setLocalBattery(parseInt(e.target.value))}
                    className="w-full accent-sky-500 bg-slate-200 h-1.5 rounded-lg appearance-none cursor-pointer"
                  />
                </div>
              </div>

              <div className="bg-slate-50/60 p-4 rounded-2xl border border-slate-100 space-y-1.5 text-xs font-mono">
                <span className="text-[9px] font-extrabold text-slate-450 uppercase tracking-wider block font-sans mb-1">
                  System Stats
                </span>
                <div className="flex justify-between">
                  <span className="text-slate-400">CPU LOAD:</span>
                  <span className="text-slate-800 font-bold">12%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">STORAGE:</span>
                  <span className="text-slate-800 font-bold">38% USED</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">FIRMWARE:</span>
                  <span className="text-slate-800 font-bold">1.0.4-MESH</span>
                </div>
              </div>

              <div className="bg-slate-50/60 p-4 rounded-2xl border border-slate-100 space-y-1.5 text-xs font-mono">
                <span className="text-[9px] font-extrabold text-slate-455 uppercase tracking-wider block font-sans mb-1">
                  Mesh Telemetry
                </span>
                <div className="flex justify-between">
                  <span className="text-slate-400">MAC ADDR:</span>
                  <span className="text-slate-800 font-bold">2E:C5:31:0C:4A:8D</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">OUTBOUND QUEUE:</span>
                  <span className="text-sky-700 font-extrabold">{queueSize} PENDING</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">PEERS ALIVE:</span>
                  <span className="text-emerald-700 font-extrabold">{peers.length} ONLINE</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 1: OPERATIONAL TELEMETRY FEED */}
        {activeTab === 'home' && (
          <div className="space-y-6 animate-fadeIn">

            {/* AUTHORITATIVE DISPATCH MISSION INBOX & EXECUTION WORKSPACE */}
            <MissionWorkspacePanel
              user={user}
              assignments={assignments}
              selectedAssignmentId={selectedAssignmentId}
              onSelectAssignment={id => {
                setSelectedAssignmentId(id);
                const matched = assignments.find(a => a.id === id);
                if (matched) setActiveNavIncidentId(matched.incidentId);
              }}
              missionDetail={missionDetail}
              pendingActions={pendingMissionActions}
              busyAssignmentId={missionBusyId}
              missionNotice={missionNotice}
              onDismissNotice={() => setMissionNotice(null)}
              policeStations={policeStations}
              onTransitionStatus={handleTransitionMissionStatus}
              onAddNote={handleAddMissionNote}
              onSyncOfflineQueue={handleSyncMissionQueue}
              onDismissConflict={handleDismissMissionConflict}
              onNavigateIncident={asn => {
                setSelectedAssignmentId(asn.id);
                setActiveNavIncidentId(asn.incidentId);
                setActiveTab('map');
              }}
              onOpenEvidenceCapture={asn => {
                setSelectedAssignmentId(asn.id);
                setActiveNavIncidentId(asn.incidentId);
                setActiveTab('evidence');
              }}
              onOpenStationComms={asn => {
                setSelectedAssignmentId(asn.id);
                if (asn.policeStationId) {
                  setSelectedRecipient(`station:${asn.policeStationId}`);
                } else if (user.policeStationId) {
                  setSelectedRecipient(`station:${user.policeStationId}`);
                }
                setActiveTab('messages');
              }}
            />

            {/* TACTICAL PANIC ALARM TAP BUTTON — TOP PRIORITY */}
            <div className="bg-white border border-slate-100 rounded-3xl p-5 shadow-sm flex flex-col items-center justify-center text-center space-y-4 min-h-[260px] relative overflow-hidden">
              <div className="absolute inset-0 bg-red-500/[0.01] pointer-events-none" />
              <div className="absolute -top-12 -left-12 w-32 h-32 bg-red-500/5 rounded-full blur-2xl pointer-events-none" />
              <div className="absolute -bottom-12 -right-12 w-32 h-32 bg-red-500/5 rounded-full blur-2xl pointer-events-none" />

              {/* Ripple Animations */}
              <div className="relative flex items-center justify-center select-none">
                {officerStatus === 'Emergency' && (
                  <>
                    <div className="absolute w-44 h-44 border-2 border-red-500/25 rounded-full animate-ping opacity-60" />
                    <div className="absolute w-52 h-52 border border-red-500/10 rounded-full animate-ping delay-200 opacity-45" />
                  </>
                )}

                <button
                  type="button"
                  onClick={executeSOS}
                  className={`w-36 h-36 rounded-full flex flex-col items-center justify-center gap-1 transition-all duration-300 cursor-pointer select-none relative active:scale-95 ${officerStatus === 'Emergency'
                      ? 'bg-gradient-to-br from-red-600 to-red-700 shadow-[0_0_35px_rgba(239,68,68,0.7)] scale-105 border-4 border-red-300'
                      : 'bg-gradient-to-br from-red-500 to-red-650 hover:from-red-600 hover:to-red-700 border-4 border-red-100/50 shadow-[0_12px_30px_rgba(239,68,68,0.3)] hover:shadow-[0_15px_35px_rgba(239,68,68,0.45)]'
                    }`}
                >
                  <Shield className="w-12 h-12 text-white fill-white/10" />
                  <span className="text-white font-sans text-xl font-black tracking-widest leading-none">
                    SOS
                  </span>
                  <span className="text-[7px] text-red-100 font-extrabold tracking-widest uppercase font-sans mt-0.5 leading-none">
                    {t.officer.sosEmergencyWord}
                  </span>
                </button>
              </div>

              {/* Subtext */}
              <div className="flex flex-col gap-1 mt-1 z-10">
                <span className="text-[10px] font-black text-slate-450 uppercase tracking-widest leading-none font-sans">
                  {officerStatus === 'Emergency' ? `🚨 ${t.officer.sosBroadcastingLabel}` : t.officer.sosTapLabel}
                </span>
                {officerStatus === 'Emergency' ? (
                  <span className="text-[8px] font-mono text-red-500 font-extrabold animate-pulse leading-none mt-1">
                    COORD SENT: {currentLocation?.lat.toFixed(5)}, {currentLocation?.lng.toFixed(5)}
                  </span>
                ) : (
                  <span className="text-[8px] text-slate-400 font-bold leading-none mt-1 font-sans">
                    {t.officer.sosBroadcastSub}
                  </span>
                )}
              </div>
            </div>

            {/* Update Availability Status — RIGHT BELOW SOS */}
            <div className="bg-white border border-slate-100 rounded-3xl p-5 shadow-sm space-y-3">
              <span className="text-[10px] text-slate-450 font-black uppercase tracking-wider block font-sans">
                {t.officer.availabilityPrompt}
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(['Available', 'Patrolling', 'Busy'] as const).map(st => (
                  <button
                    key={st}
                    onClick={() => setOfficerStatus(st as OfficerStatus)}
                    className={`px-2.5 py-2.5 border rounded-2xl font-bold flex flex-col items-center justify-center gap-0.5 transition active:scale-95 cursor-pointer text-center ${officerStatus === st
                        ? 'border-sky-500 bg-sky-500 text-white shadow-[0_4px_12px_rgba(14,165,233,0.25)]'
                        : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                      }`}
                  >
                    <span className="text-[9px] uppercase font-black tracking-wide leading-none">{st}</span>
                    <span className={`text-[7px] font-sans font-bold leading-none mt-0.5 ${officerStatus === st ? 'text-sky-100' : 'text-slate-400'
                      }`}>{t.officer.availabilityLabels[st] || st}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Compact Telemetry Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
              <div className="col-span-2 sm:col-span-1 bg-white border border-slate-100 rounded-2xl p-3 sm:p-3.5 shadow-sm flex items-center gap-2.5 min-w-0 overflow-hidden">
                <Compass className="w-5 h-5 text-sky-600 flex-shrink-0" />
                <div className="min-w-0">
                  <span className="text-[9px] text-slate-500 font-bold block font-sans">GPS COORDS</span>
                  <span className="text-slate-800 font-extrabold text-[11px] sm:text-[10px] tracking-tight block font-mono truncate">
                    {currentLocation ? `${currentLocation.lat.toFixed(4)}, ${currentLocation.lng.toFixed(4)}` : 'SCANNING...'}
                  </span>
                </div>
              </div>
              <div className="bg-white border border-slate-100 rounded-2xl p-3 sm:p-3.5 shadow-sm flex items-center gap-2.5 min-w-0 overflow-hidden">
                <HardDrive className="w-5 h-5 text-sky-600 flex-shrink-0" />
                <div className="min-w-0">
                  <span className="text-[9px] text-slate-500 font-bold block font-sans">SYNC QUEUE</span>
                  <span className="text-sky-700 font-extrabold block text-[10px] font-mono truncate">
                    {queueSize} PENDING
                  </span>
                </div>
              </div>
              <div className="bg-white border border-slate-100 rounded-2xl p-3 sm:p-3.5 shadow-sm flex items-center gap-2.5 min-w-0 overflow-hidden">
                <Users className="w-5 h-5 text-sky-600 flex-shrink-0" />
                <div className="min-w-0">
                  <span className="text-[9px] text-slate-500 font-bold block font-sans">PEERS</span>
                  <span className="text-emerald-700 font-extrabold block text-[10px] font-mono truncate">
                    {peers.length} ONLINE
                  </span>
                </div>
              </div>
            </div>

            {/* Sector Personnel — Compact List at Bottom */}
            <div className="bg-white border border-slate-100 rounded-3xl p-4 shadow-sm space-y-3">
              <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-500 flex items-center justify-between gap-2 font-sans">
                <span className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-sky-600" />
                  {t.officer.sectorPersonnel} ({peers.length + 1})
                </span>
                <span className="text-[8px] bg-slate-50 border border-slate-150 px-2 py-0.5 rounded-full font-mono text-slate-400 font-bold uppercase">
                  MESH SEGMENT
                </span>
              </h3>

              <div className="flex flex-wrap gap-2 text-xs">
                {/* Self chip */}
                <div className="flex items-center gap-2 bg-amber-50 border border-amber-200/60 px-3 py-1.5 rounded-xl">
                  <div className="bg-amber-500 text-white p-1 rounded-md">
                    <UserIcon className="w-3 h-3" />
                  </div>
                  <span className="font-bold text-slate-800 font-sans text-[11px]">{user.name} <span className="text-amber-600 text-[9px]">(YOU)</span></span>
                </div>

                {/* Peer chips */}
                {peers.map(peer => (
                  <div key={peer.id} className="flex items-center gap-2 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl">
                    <div className="bg-slate-100 text-slate-500 border border-slate-200 p-1 rounded-md">
                      <UserIcon className="w-3 h-3" />
                    </div>
                    <span className="font-bold text-slate-700 font-sans text-[11px]">{peer.name}</span>
                    <StatusBadge status={peer.status} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: OFFLINE INCIDENT REPORTING & PEER RELAY (R1) */}
        {activeTab === 'report' && (
          <OfflineIncidentReportPanel
            user={user}
            isOnline={isOnline}
            currentLocation={currentLocation ? { lat: currentLocation.lat, lng: currentLocation.lng } : null}
            peerStatus={peerStatus}
            offlineIncidents={offlineIncidents}
            onTogglePeerMesh={async () => {
              if (peerStatus.advertising || peerStatus.discovering) {
                await peerRelayService.stopMesh();
              } else {
                await peerRelayService.startMesh(user.name);
              }
            }}
            onRecordIncident={async input => {
              await peerRelayService.recordOfflineIncident({
                ...input,
                reporterId: user.id,
                reporterName: user.name,
                districtId: user.districtId || 'd_eluru'
              });
              if (isOnline && token && !isForcedOffline) {
                await syncPeerOfflineData();
              } else {
                setPeerSyncNotice('Incident saved locally & broadcast to nearby peers.');
              }
            }}
            onSyncPending={syncPeerOfflineData}
            isSyncing={isSyncingPeerIncidents}
            syncNotice={peerSyncNotice}
          />
        )}

        {/* TAB 3: TACTICAL VECTOR MAP (With Offline Tile Cache + Mission Navigation) */}
        {activeTab === 'map' && (() => {
          const selectedAsn =
            assignments.find(a => a.id === selectedAssignmentId) ||
            assignments.find(a => !['completed', 'cancelled', 'unavailable'].includes(a.status)) ||
            null;
          const targetInc =
            incidents.find(i => i.id === (activeNavIncidentId || selectedAsn?.incidentId)) ||
            incidents.find(
              i =>
                i.status !== 'Closed' &&
                i.status !== 'Resolved' &&
                ((user && i.assigneeId === user.id) || (i.priority === 'P1' && i.status === 'Dispatched'))
            ) ||
            (selectedAsn && selectedAsn.incidentLat != null && selectedAsn.incidentLng != null
              ? ({
                id: selectedAsn.incidentId,
                title: selectedAsn.incidentTitle || `Incident ${selectedAsn.incidentId}`,
                description: selectedAsn.incidentDescription || '',
                priority: selectedAsn.priority,
                status: 'Dispatched',
                locationLat: selectedAsn.incidentLat,
                locationLng: selectedAsn.incidentLng,
                reporterId: 'dispatch',
                assigneeId: user.id,
                timestamp: selectedAsn.assignedAt,
                timeline: typeof selectedAsn.incidentTimeline === 'string' ? selectedAsn.incidentTimeline : '[]'
              } as any)
              : null);

          const assignedStation = policeStations.find(s => s.id === user?.policeStationId);
          const effectiveOfficerPos =
            simulatedNavPos ||
            currentLocation ||
            (user?.location
              ? { lat: user.location.latitude, lng: user.location.longitude, heading: user.location.heading || 0 }
              : assignedStation && assignedStation.lat != null && assignedStation.lng != null
                ? { lat: assignedStation.lat, lng: assignedStation.lng, heading: 0 }
                : null);

          const targetCoords = targetInc
            ? (() => {
              const c = extractSosBreadcrumbs(targetInc);
              const last = c[c.length - 1];
              const lat = last?.lat ?? targetInc.locationLat;
              const lng = last?.lng ?? targetInc.locationLng;
              if (lat == null || lng == null) return null;
              return {
                id: targetInc.id,
                lat,
                lng,
                label: targetInc.title,
                phone: extractReporterPhone(targetInc),
                originLat: effectiveOfficerPos?.lat ?? null,
                originLng: effectiveOfficerPos?.lng ?? null,
                originLabel: `${user.name} (${user.badgeNumber})`
              };
            })()
            : null;

          const handleStepAlongRoute = async () => {
            if (!targetCoords || !token || !effectiveOfficerPos) return;
            const nextLat = effectiveOfficerPos.lat + (targetCoords.lat - effectiveOfficerPos.lat) * 0.35;
            const nextLng = effectiveOfficerPos.lng + (targetCoords.lng - effectiveOfficerPos.lng) * 0.35;
            const moved = { lat: nextLat, lng: nextLng, heading: 0 };
            setSimulatedNavPos(moved);
            setCurrentLocation({ ...moved, accuracy: 25, isReal: false });
            setOfficerStatus('Busy');
            try {
              await fetch(`${getBackendUrl()}/api/officer/telemetry`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                  lat: nextLat,
                  lng: nextLng,
                  heading: 0,
                  speed: 35,
                  accuracy: 25,
                  battery: localBattery,
                  status: 'Busy',
                  networkQuality: 'Simulated Route Demo'
                })
              });
              await fetchTelemetry();
            } catch { }
          };

          return (
            <div className="space-y-3 animate-fadeIn">
              {targetCoords && (
                <div className="bg-slate-900 text-white rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs shadow-sm">
                  <div className="min-w-0">
                    <div className="text-[10px] font-black uppercase text-sky-400">
                      Mapped Patrol Navigation • {user.badgeNumber} → {targetCoords.label}
                    </div>
                    <div className="font-mono text-[11px] text-slate-200 truncate">
                      From:{' '}
                      {effectiveOfficerPos
                        ? `${effectiveOfficerPos.lat.toFixed(5)}, ${effectiveOfficerPos.lng.toFixed(5)}`
                        : 'GPS Unavailable'}{' '}
                      → To: {targetCoords.lat.toFixed(5)}, {targetCoords.lng.toFixed(5)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {effectiveOfficerPos && (
                      <button
                        type="button"
                        onClick={() => void handleStepAlongRoute()}
                        className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-[10px] uppercase cursor-pointer"
                      >
                        Demo Step Along Route
                      </button>
                    )}
                  </div>
                </div>
              )}
              <div className="h-[520px]">
                <TacticalMap
                  officers={[user, ...peers]}
                  incidents={incidents}
                  policeStations={policeStations}
                  currentOfficerLocation={effectiveOfficerPos}
                  selectedIncidentId={targetInc?.id || null}
                  onSelectIncident={id => setActiveNavIncidentId(id)}
                  showOfflineDownload={true}
                  navigationTarget={targetCoords}
                  isExpandable={true}
                />
              </div>
            </div>
          );
        })()}

        {/* TAB 3: PTT RADIO COMMS */}
        {activeTab === 'ptt' && (
          <div className="max-w-md mx-auto space-y-6 animate-fadeIn">
            <div className="bg-white border border-slate-100 rounded-3xl p-6 shadow-sm flex flex-col items-center gap-6 relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-1.5 bg-gradient-to-r from-sky-500 to-blue-600" />

              <div className="w-full flex justify-between items-center border-b border-slate-100 pb-3">
                <span className="font-sans text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <RadioTower className="w-4 h-4 text-sky-600 animate-pulse" />
                  HERO Broadcast Channel
                </span>
                <span className="text-[10px] font-sans text-sky-700 font-extrabold bg-sky-50 px-3 py-1 rounded-xl border border-sky-100/50 shadow-sm">
                  {radioChannel.toUpperCase()} CHANNEL
                </span>
              </div>

              {/* Channel Selector */}
              <div className="w-full grid grid-cols-5 gap-1.5 select-none font-mono">
                {(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Command'] as const).map(ch => (
                  <button
                    key={ch}
                    onClick={() => setRadioChannel(ch)}
                    className={`py-2 border text-[9px] rounded-xl font-bold transition active:scale-95 cursor-pointer ${radioChannel === ch
                        ? 'border-sky-500 bg-sky-500 text-white shadow-md'
                        : 'border-slate-200 bg-slate-50 text-slate-450 hover:bg-slate-100'
                      }`}
                  >
                    {ch.substring(0, 4).toUpperCase()}
                  </button>
                ))}
              </div>

              {/* Wave visualizer */}
              <div className="h-16 flex items-center justify-center gap-2 w-full max-w-[280px] bg-slate-50 rounded-2xl border border-slate-100 px-4 py-2 shadow-inner">
                {waveHeights.map((ht, i) => (
                  <span
                    key={i}
                    className={`w-2 bg-sky-500 rounded-full transition-all duration-150 ${isPttActive
                        ? 'opacity-100 shadow-[0_0_8px_#0EA5E9]'
                        : 'opacity-15'
                      }`}
                    style={{
                      height: `${ht}px`
                    }}
                  />
                ))}
              </div>

              {/* Hold to talk push trigger button */}
              <div className="relative p-3 bg-slate-100/50 border border-slate-200/50 rounded-full shadow-inner mb-2">
                <button
                  onMouseDown={handlePttStart}
                  onMouseUp={handlePttEnd}
                  onTouchStart={handlePttStart}
                  onTouchEnd={handlePttEnd}
                  className={`w-38 h-38 rounded-full border-[7px] flex flex-col items-center justify-center gap-2.5 transition duration-200 select-none cursor-pointer active:scale-95 ${isPttActive
                      ? 'bg-sky-500 border-sky-300 text-white shadow-[0_12px_40px_rgba(14,165,233,0.35)]'
                      : 'bg-white border-slate-100 text-sky-700 hover:bg-slate-50 hover:border-slate-200 shadow-md'
                    }`}
                >
                  <Radio className={`w-9 h-9 transition ${isPttActive ? 'animate-pulse text-white' : 'text-sky-600'}`} />
                  <span className="font-sans text-[10px] font-black uppercase tracking-widest">
                    {isPttActive ? 'PTT ACTIVE' : 'HOLD TO TALK'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: MESH CHAT */}
        {activeTab === 'messages' && (
          <div className="max-w-xl mx-auto bg-white border border-slate-100 rounded-3xl p-5 shadow-sm h-[500px] flex flex-col justify-between overflow-hidden relative animate-fadeIn">

            <div className="flex justify-between items-center border-b border-slate-100 pb-3 mb-3">
              <span className="font-sans text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-sky-600" />
                Operations Group Chat
              </span>
              <span className="text-[9px] font-sans text-emerald-600 font-extrabold bg-emerald-50 px-3 py-1 border border-emerald-100/50 rounded-full shadow-sm">
                TEAM SECURE
              </span>
            </div>

            {/* Chat bubbles */}
            <div className="flex-1 overflow-y-auto space-y-3.5 pr-2 py-2 text-xs font-sans">
              {chatMessages.map(msg => {
                const isMe = msg.senderId === user.id;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col max-w-[82%] ${isMe ? 'ml-auto items-end' : 'mr-auto items-start'
                      }`}
                  >
                    <div className={`p-3.5 rounded-2xl leading-relaxed text-[12px] shadow-sm ${isMe
                        ? 'bg-gradient-to-br from-sky-500 to-sky-600 text-white rounded-tr-sm'
                        : 'bg-slate-100 border border-slate-150 text-slate-700 rounded-tl-sm'
                      }`}>
                      {(msg.senderName || msg.policeStationName) && (
                        <div className={`text-[9px] font-black uppercase mb-1 ${isMe ? 'text-sky-100' : 'text-[#1557A6]'}`}>
                          {msg.senderName || (isMe ? user.name : msg.senderId)}
                          {msg.policeStationName ? ` → ${msg.policeStationName} PS` : ''}
                        </div>
                      )}
                      <p className="font-medium">{msg.body}</p>
                      {translatedMsgs[msg.id] && (
                        <p className={`mt-1.5 pt-1.5 border-t text-[11px] italic ${isMe ? 'border-white/25 text-sky-50' : 'border-slate-200 text-emerald-800'}`}>
                          {translatedMsgs[msg.id]}
                        </p>
                      )}
                      {!isMe && (
                        <div className="flex items-center gap-1.5 mt-2">
                          <button
                            type="button"
                            onClick={() => speak(translatedMsgs[msg.id] || msg.body)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200 text-emerald-700 text-[9px] font-bold cursor-pointer hover:bg-emerald-50"
                          >
                            <Volume2 className="w-3 h-3" />
                            {t.officer.listenAlert}
                          </button>
                          <button
                            type="button"
                            disabled={translatingId === msg.id}
                            onClick={async () => {
                              setTranslatingId(msg.id);
                              try {
                                const res = await translateFreeText(msg.body, language === 'en' ? 'te' : 'en', language);
                                setTranslatedMsgs(prev => ({
                                  ...prev,
                                  [msg.id]: res.engine === 'web_no_mlkit'
                                    ? t.officer.downloadingModel
                                    : res.translatedText
                                }));
                              } catch (err: any) {
                                setTranslatedMsgs(prev => ({
                                  ...prev,
                                  [msg.id]: err?.message || t.officer.downloadingModel
                                }));
                              } finally {
                                setTranslatingId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200 text-sky-700 text-[9px] font-bold cursor-pointer hover:bg-sky-50 disabled:opacity-50"
                          >
                            <Languages className="w-3 h-3" />
                            {translatingId === msg.id ? '...' : t.officer.translateBtn}
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-[8px] text-slate-400 mt-1.5 select-none font-bold font-mono">
                      <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      {isMe && (() => {
                        const status = msg.deliveryStatus || (msg.syncStatus === 'read' ? 'read' : msg.syncStatus === 'delivered' ? 'delivered' : 'queued');
                        if (status === 'read') {
                          return (
                            <span className="inline-flex items-center gap-0.5 text-emerald-600 font-sans">
                              <CheckCheck className="w-3.5 h-3.5 text-emerald-500" />
                              {t.common.read}
                            </span>
                          );
                        }
                        if (status === 'delivered') {
                          return (
                            <span className="inline-flex items-center gap-0.5 text-sky-600 font-sans">
                              <CheckCheck className="w-3.5 h-3.5 text-sky-500" />
                              {t.common.delivered}
                            </span>
                          );
                        }
                        return <span className="text-slate-400 font-sans">{t.common.pending}</span>;
                      })()}
                    </div>
                  </div>
                );
              })}
              <div ref={chatEndRef} />
            </div>

            {/* Message input */}
            <div className="flex flex-col gap-2.5 border-t border-slate-100 pt-4 mt-3">
              <select
                value={selectedRecipient}
                onChange={(e) => setSelectedRecipient(e.target.value)}
                className="bg-slate-700 border border-slate-600 text-white rounded-xl px-3 py-2 text-xs focus:outline-none w-full"
              >
                {user.policeStationId && (
                  <option value={`station:${user.policeStationId}`}>
                    My Police Station: {user.policeStationName || user.policeStationId} PS
                  </option>
                )}
                <option value="all">Broadcast: All District Units</option>
                <option value="team">Team Channel ({user.teamId || 't1'})</option>
                <option value="hq">Direct: District Headquarters</option>
                {policeStations
                  .filter(st => st.id !== user.policeStationId)
                  .slice(0, 60)
                  .map(st => (
                    <option key={st.id} value={`station:${st.id}`}>
                      Police Station: {st.name} PS ({st.circleName || 'Circle'})
                    </option>
                  ))}
                {peers.map(peer => (
                  <option key={peer.id} value={peer.id}>Direct: Officer {peer.name}</option>
                ))}
              </select>
              <div className="flex gap-2.5 w-full">
                <input
                  type="text"
                  value={chatMessage}
                  onChange={(e) => setChatMessage(e.target.value)}
                  placeholder={selectedRecipient === 'all' ? "Broadcast mesh text..." : "Direct message..."}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSendMessage();
                  }}
                  className="flex-1 bg-slate-50 border border-slate-200 px-4 py-3 rounded-2xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-500 focus:bg-white transition-all shadow-inner min-w-0"
                />
                <button
                  onClick={handleSendMessage}
                  className="p-3 bg-sky-500 hover:bg-sky-600 text-white rounded-2xl transition flex-shrink-0 flex items-center justify-center cursor-pointer active:scale-95 shadow-md"
                >
                  <Send className="w-4.5 h-4.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: EVIDENCE CAMERA VIEW FINDER */}
        {activeTab === 'evidence' && (
          <div className="max-w-md mx-auto space-y-6 animate-fadeIn">
            <div className="bg-white border border-slate-100 rounded-3xl p-5 shadow-sm space-y-4">
              <div className="flex justify-between items-center border-b border-slate-100 pb-3">
                <span className="font-sans text-xs font-black text-slate-800 uppercase flex items-center gap-2">
                  <Camera className="w-4 h-4 text-sky-600 animate-pulse" />
                  Secure Cryptographic Camera Feed
                </span>
                <span className="text-[9px] font-mono text-slate-400 font-extrabold bg-slate-50 border border-slate-150 px-2 py-0.5 rounded-md">SHA-256</span>
              </div>

              {/* Camera Capture Viewport */}
              <div className="h-56 border border-slate-850 rounded-2xl bg-slate-950 relative overflow-hidden flex items-center justify-center shadow-lg">
                <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-20 px-2.5 py-0.5 rounded-full bg-slate-900/90 border border-slate-700 text-[9px] font-bold uppercase tracking-wider text-slate-200 whitespace-nowrap">
                  {cameraAvailable ? 'Live Camera Feed' : 'Camera Unavailable — Telemetry Snapshot Mode'}
                </div>

                {/* Crop marks */}
                <div className="absolute top-4 left-4 w-5 h-5 border-t-2 border-l-2 border-white/50 pointer-events-none z-10" />
                <div className="absolute top-4 right-4 w-5 h-5 border-t-2 border-r-2 border-white/50 pointer-events-none z-10" />
                <div className="absolute bottom-4 left-4 w-5 h-5 border-b-2 border-l-2 border-white/50 pointer-events-none z-10" />
                <div className="absolute bottom-4 right-4 w-5 h-5 border-b-2 border-r-2 border-white/50 pointer-events-none z-10" />
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 border border-dashed border-white/35 pointer-events-none z-10" />

                {/* Live stream */}
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="absolute inset-0 w-full h-full object-cover transform scale-x-[-1]"
                />

                {isCapturing && (
                  <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center gap-2.5 z-20">
                    <RefreshCw className="w-8 h-8 text-sky-500 animate-spin" />
                    <span className="font-mono text-[9px] text-sky-450 font-black uppercase tracking-widest animate-pulse">Hashing Image Integrity...</span>
                  </div>
                )}

                {capturedThumbnail && (
                  <div className="absolute inset-0 bg-emerald-500/90 flex flex-col items-center justify-center gap-1.5 z-30 animate-fadeIn">
                    <CheckCheck className="w-9 h-9 text-white animate-bounce" />
                    <span className="font-sans text-[10px] text-white font-black uppercase tracking-widest">Integrity Hash Confirmed</span>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="officer-evidence-mission"
                  className="text-[9px] font-sans text-slate-400 font-extrabold uppercase tracking-wider block"
                >
                  Attach to Active Mission / Incident
                </label>
                <select
                  id="officer-evidence-mission"
                  value={selectedAssignmentId || ''}
                  onChange={e => setSelectedAssignmentId(e.target.value || null)}
                  className="w-full bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-sky-500"
                >
                  <option value="">General Field Log (No Mission Linked)</option>
                  {assignments
                    .filter(a => a.status !== 'cancelled')
                    .map(a => (
                      <option key={a.id} value={a.id}>
                        [{a.priority}] {a.incidentReferenceNumber || a.incidentId} — {a.incidentTitle || a.id} ({a.status})
                      </option>
                    ))}
                </select>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="officer-evidence-desc"
                  className="text-[9px] font-sans text-slate-400 font-extrabold uppercase tracking-wider block"
                >
                  Evidence Log Description *
                </label>
                <input
                  id="officer-evidence-desc"
                  type="text"
                  value={evidenceDesc}
                  onChange={(e) => {
                    setEvidenceDesc(e.target.value);
                    if (evidenceError) setEvidenceError(null);
                  }}
                  aria-invalid={Boolean(evidenceError)}
                  placeholder="Describe evidence or zone incident..."
                  className={`w-full bg-slate-50 border px-4 py-3 rounded-2xl text-xs text-slate-805 placeholder-slate-400 focus:outline-none focus:border-sky-500 focus:bg-white shadow-inner transition duration-200 ${evidenceError ? 'border-rose-400 bg-rose-50/40' : 'border-slate-200'
                    }`}
                />
                {evidenceError && (
                  <p role="alert" className="text-[11px] font-semibold text-rose-600">
                    {evidenceError}
                  </p>
                )}
              </div>

              <TacticalButton
                variant="primary"
                glow
                onClick={handleCaptureEvidence}
                disabled={isCapturing}
                className="w-full py-3 rounded-2xl text-xs"
              >
                SNAP &amp; UPLOAD EVIDENCE
              </TacticalButton>
            </div>

            {/* Evidence Roster */}
            {evidenceList.length > 0 && (
              <div className="space-y-2.5">
                <span className="font-sans text-[10px] text-slate-400 uppercase tracking-widest font-black block">Evidence Broadcast Logs ({evidenceList.length})</span>
                {evidenceList.map(ev => (
                  <div key={ev.id} className="bg-white border border-slate-100 rounded-2xl p-4 shadow-sm text-xs space-y-2 font-mono">
                    <div className="flex justify-between items-center font-bold text-slate-800 gap-2">
                      <span className="truncate font-sans font-black">LOG: {ev.description}</span>
                      <span className={`px-2.5 py-0.5 border rounded-full text-[8px] font-black shrink-0 ${ev.syncStatus === 'delivered'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-600'
                          : ev.syncStatus === 'failed'
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : 'border-sky-200 bg-sky-50 text-sky-600 animate-pulse'
                        }`}>
                        {(ev.syncStatus || 'queued').toUpperCase()}
                      </span>
                    </div>
                    {ev.assignmentId && (
                      <div className="text-[9px] text-sky-700 font-bold">
                        MISSION LINKED: {ev.assignmentId}
                      </div>
                    )}
                    <div className="text-[9px] text-slate-500 bg-slate-50 p-2.5 rounded-xl border border-slate-150/50 select-all truncate">
                      SHA-256: {ev.hash}
                    </div>
                    <div className="flex justify-between items-center text-[9px] text-slate-400 pt-1 font-sans font-bold">
                      <span>TIME: {new Date(ev.timestamp).toLocaleTimeString()}</span>
                      <span>
                        {ev.locationLat != null && ev.locationLng != null
                          ? `LAT: ${ev.locationLat.toFixed(4)} LNG: ${ev.locationLng.toFixed(4)}`
                          : 'NO GPS TAG'}
                      </span>
                    </div>
                    {ev.syncStatus !== 'delivered' && token && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await EvidencePipeline.uploadViaRest(ev, getBackendUrl(), token);
                          if (res.ok) {
                            setEvidenceList(prev => prev.map(item => (item.id === ev.id ? { ...item, syncStatus: 'delivered' } : item)));
                          } else {
                            setEvidenceList(prev => prev.map(item => (item.id === ev.id ? { ...item, syncStatus: 'failed' } : item)));
                          }
                        }}
                        className="w-full py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-sans text-[10px] font-black uppercase cursor-pointer"
                      >
                        Retry Evidence Upload
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

      </main>

      {/* BOTTOM NAVIGATION BAR */}
      <nav className="fixed bottom-0 left-0 right-0 h-20 bg-white/80 backdrop-blur-xl border-t border-slate-200/60 flex items-center justify-around pb-5 z-40 shadow-[0_-8px_30px_rgba(0,0,0,0.06)] select-none">
        {[
          { id: 'home', label: t.officer.tabs.home, icon: Shield },
          { id: 'report', label: t.officer.tabs.report, icon: AlertTriangle },
          { id: 'map', label: t.officer.tabs.map, icon: MapIcon },
          { id: 'ptt', label: t.officer.tabs.ptt, icon: Radio },
          { id: 'messages', label: t.officer.tabs.messages, icon: MessageSquare },
          { id: 'evidence', label: t.officer.tabs.evidence, icon: Camera }
        ].map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className="flex flex-col items-center justify-center flex-1 h-full text-[9px] tracking-widest cursor-pointer transition active:scale-90 relative"
            >
              {isActive && (
                <span className="absolute top-2 w-12 h-8 bg-sky-50 border border-sky-100 rounded-xl z-0 animate-scaleUp" />
              )}

              <Icon className={`w-5 h-5 mb-1 transition z-10 ${isActive ? 'text-sky-600' : 'text-slate-400'}`} />
              <span className={`z-10 tracking-widest uppercase text-[8px] ${isActive ? 'text-sky-700 font-black' : 'text-slate-400 font-extrabold'}`}>
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
