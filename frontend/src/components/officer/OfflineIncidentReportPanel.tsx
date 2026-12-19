'use client';

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  Camera,
  CheckCircle2,
  MapPin,
  Radio,
  RefreshCw,
  Upload,
  Users,
  Volume2,
  Wifi
} from 'lucide-react';
import { useI18n } from '../../context/I18nContext';
import { NearbyPeerStatus } from '../../plugins/HeroNearbyPeerPlugin';
import {
  OfflineIncidentRecord,
  OfflineIncidentType,
  peerRelayService
} from '../../services/mesh/PeerRelayService';
import { User } from '../../types';

const INCIDENT_TYPE_OPTIONS: Array<{ value: OfflineIncidentType; label: string }> = [
  { value: 'flood', label: 'Flooding / Waterlogging' },
  { value: 'fire', label: 'Fire / Explosion' },
  { value: 'accident', label: 'Road / Traffic Accident' },
  { value: 'collapse', label: 'Building / Structure Collapse' },
  { value: 'medical', label: 'Medical / Mass Casualty' },
  { value: 'landslide', label: 'Landslide / Mudslide' },
  { value: 'law_order', label: 'Law & Order / Crowd' },
  { value: 'other', label: 'Other Field Incident' }
];

interface OfflineIncidentReportPanelProps {
  user: User;
  isOnline: boolean;
  currentLocation: { lat: number; lng: number } | null;
  peerStatus: NearbyPeerStatus;
  offlineIncidents: OfflineIncidentRecord[];
  onTogglePeerMesh: () => Promise<void>;
  onRecordIncident: (input: {
    incidentType: OfflineIncidentType | string;
    title: string;
    description: string;
    locationLat: number | null;
    locationLng: number | null;
    photoData: string | null;
    peopleAffected: number;
  }) => Promise<void>;
  onSyncPending: () => Promise<void>;
  isSyncing: boolean;
  syncNotice: string | null;
}

export const OfflineIncidentReportPanel: React.FC<OfflineIncidentReportPanelProps> = ({
  user,
  isOnline,
  currentLocation,
  peerStatus,
  offlineIncidents,
  onTogglePeerMesh,
  onRecordIncident,
  onSyncPending,
  isSyncing,
  syncNotice
}) => {
  const { language, t, speak, formatAlert } = useI18n();
  const [incidentType, setIncidentType] = useState<OfflineIncidentType>('flood');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [peopleAffected, setPeopleAffected] = useState<number>(1);
  const [manualLat, setManualLat] = useState('');
  const [manualLng, setManualLng] = useState('');
  const [photoData, setPhotoData] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [meshBusy, setMeshBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const resolvedLat =
    currentLocation?.lat ?? (manualLat.trim() !== '' && Number.isFinite(Number(manualLat)) ? Number(manualLat) : null);
  const resolvedLng =
    currentLocation?.lng ?? (manualLng.trim() !== '' && Number.isFinite(Number(manualLng)) ? Number(manualLng) : null);

  const pendingCount = offlineIncidents.filter(i => i.syncStatus !== 'synced').length;
  const isMeshActive = peerStatus.advertising || peerStatus.discovering;
  const isNativeAndroid = peerRelayService.isNativeAndroid();

  const handlePhotoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoData(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCaptureFallbackSnapshot = () => {
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 320;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, 480, 320);
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 3;
    ctx.strokeRect(12, 12, 456, 296);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(`FIELD INCIDENT: ${incidentType.toUpperCase()}`, 28, 56);
    ctx.font = '14px monospace';
    ctx.fillText(`OFFICER: ${user.name} (${user.badgeNumber})`, 28, 92);
    ctx.fillText(`PEOPLE AFFECTED: ${peopleAffected}`, 28, 120);
    ctx.fillText(
      resolvedLat != null && resolvedLng != null
        ? `GPS: ${resolvedLat.toFixed(5)}, ${resolvedLng.toFixed(5)}`
        : 'GPS: OFFLINE FIX',
      28,
      148
    );
    ctx.fillText(`TIME: ${new Date().toLocaleString()}`, 28, 176);
    setPhotoData(canvas.toDataURL('image/jpeg', 0.65));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!title.trim() && !description.trim()) {
      setFormError(
        language === 'te'
          ? 'సేవ్ చేసే ముందు సంఘటన శీర్షిక లేదా సారాంశాన్ని నమోదు చేయండి.'
          : language === 'hi'
            ? 'सहेजने से पहले घटना का शीर्षक या विवरण दर्ज करें।'
            : 'Enter an incident title or field summary before saving.'
      );
      return;
    }

    setSubmitting(true);
    try {
      await onRecordIncident({
        incidentType,
        title: title.trim() || `${t.officer.incidentTypes[incidentType] || INCIDENT_TYPE_OPTIONS.find(o => o.value === incidentType)?.label || incidentType}`,
        description: description.trim(),
        locationLat: resolvedLat,
        locationLng: resolvedLng,
        photoData,
        peopleAffected: Math.max(0, Math.round(Number(peopleAffected) || 0))
      });
      setTitle('');
      setDescription('');
      setPeopleAffected(1);
      setPhotoData(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err: any) {
      setFormError(
        err?.message ||
          (language === 'te'
            ? 'సంఘటనను సేవ్ చేయలేకపోయాము.'
            : language === 'hi'
              ? 'घटना सहेजने में विफल।'
              : 'Failed to save incident.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleMeshClick = async () => {
    setMeshBusy(true);
    try {
      await onTogglePeerMesh();
    } finally {
      setMeshBusy(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5 animate-fadeIn">
      {/* NEARBY PEER RELAY (WI-FI DIRECT / BLUETOOTH) CARD */}
      <div className="bg-white border border-slate-200 rounded-3xl p-4 sm:p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-900 flex items-center gap-2">
              <Bluetooth className="w-4 h-4 text-sky-600" />
              {t.officer.peerRelayTitle}
            </h2>
            <p className="text-[11px] text-slate-500">
              {isNativeAndroid
                ? t.officer.peerRelaySubtitleNative
                : t.officer.peerRelaySubtitleWeb}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {isNativeAndroid && (
              <button
                type="button"
                disabled={meshBusy}
                onClick={handleMeshClick}
                className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase cursor-pointer transition flex items-center gap-1.5 ${
                  isMeshActive
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-sky-600 text-white hover:bg-sky-700'
                }`}
              >
                <Radio className={`w-3.5 h-3.5 ${isMeshActive ? 'animate-pulse' : ''}`} />
                {meshBusy ? t.officer.updating : isMeshActive ? t.officer.peerMeshOn : t.officer.startPeerMesh}
              </button>
            )}

            <button
              type="button"
              disabled={isSyncing || pendingCount === 0}
              onClick={onSyncPending}
              className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-[10px] font-black uppercase hover:bg-slate-800 disabled:opacity-40 cursor-pointer flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              {t.officer.sync} ({pendingCount})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-[10px] font-mono">
          <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5">
            <span className="text-slate-400 block font-sans font-bold uppercase text-[8px]">{t.officer.p2pStatus}</span>
            <span className={`font-black ${isMeshActive ? 'text-emerald-700' : 'text-slate-700'}`}>
              {isMeshActive ? t.officer.activeP2p : isNativeAndroid ? t.officer.standby : t.officer.webQueue}
            </span>
          </div>
          <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5">
            <span className="text-slate-400 block font-sans font-bold uppercase text-[8px]">{t.officer.nearbyPhones}</span>
            <span className="font-black text-sky-700">{peerStatus.connectedCount} {t.officer.linked}</span>
          </div>
          <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5">
            <span className="text-slate-400 block font-sans font-bold uppercase text-[8px]">{t.officer.queuedSync}</span>
            <span className="font-black text-amber-700">{pendingCount} {t.officer.pendingWord}</span>
          </div>
        </div>

        {peerStatus.connectedPeers.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {peerStatus.connectedPeers.map(p => (
              <span
                key={p.endpointId}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold"
              >
                <Wifi className="w-3 h-3" />
                {p.endpointName}
              </span>
            ))}
          </div>
        )}

        {(peerStatus.lastError || syncNotice) && (
          <div className="text-[11px] px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 font-medium">
            {syncNotice || peerStatus.lastError}
          </div>
        )}
      </div>

      {/* OFFLINE INCIDENT REPORTING FORM */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-3xl p-4 sm:p-5 shadow-sm space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            {t.officer.reportFormTitle}
          </h3>
          <span
            className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase border ${
              isOnline
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            {isOnline ? t.common.online : t.common.offline}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="r1-inc-type" className="text-[10px] font-black uppercase text-slate-500 block">
              {t.officer.incidentTypeLabel} *
            </label>
            <select
              id="r1-inc-type"
              value={incidentType}
              onChange={e => setIncidentType(e.target.value as OfflineIncidentType)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-sky-500"
            >
              {INCIDENT_TYPE_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {t.officer.incidentTypes[opt.value] || opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="r1-people-affected" className="text-[10px] font-black uppercase text-slate-500 block">
              {t.officer.peopleAffectedLabel} *
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPeopleAffected(v => Math.max(0, v - 1))}
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 font-black text-slate-700 cursor-pointer"
              >
                -
              </button>
              <input
                id="r1-people-affected"
                type="number"
                min={0}
                value={peopleAffected}
                onChange={e => setPeopleAffected(Math.max(0, parseInt(e.target.value || '0', 10) || 0))}
                className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-center font-bold text-slate-900 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => setPeopleAffected(v => v + 1)}
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 font-black text-slate-700 cursor-pointer"
              >
                +
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="r1-inc-title" className="text-[10px] font-black uppercase text-slate-500 block">
            {t.officer.titleLabel} *
          </label>
          <input
            id="r1-inc-title"
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder={t.officer.titlePlaceholder}
            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-sky-500"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="r1-inc-desc" className="text-[10px] font-black uppercase text-slate-500 block">
            {t.officer.summaryLabel}
          </label>
          <textarea
            id="r1-inc-desc"
            rows={2}
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder={t.officer.summaryPlaceholder}
            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-900 focus:outline-none focus:border-sky-500"
          />
        </div>

        {/* Location */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase text-slate-600 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-sky-600" />
              {t.officer.locationLabel}
            </span>
            <span className="text-[10px] font-mono font-bold text-slate-700">
              {currentLocation
                ? `GPS: ${currentLocation.lat.toFixed(5)}, ${currentLocation.lng.toFixed(5)}`
                : language === 'te'
                  ? 'మాన్యువల్ / GPS పొందుతోంది'
                  : language === 'hi'
                    ? 'मैनुअल / GPS खोज रहा है'
                    : 'Manual / Acquiring GPS'}
            </span>
          </div>
          {!currentLocation && (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={manualLat}
                onChange={e => setManualLat(e.target.value)}
                placeholder={language === 'te' ? 'అక్షాంశం (ఉదా. 16.7107)' : language === 'hi' ? 'अक्षांश (उदा. 16.7107)' : 'Latitude (e.g. 16.7107)'}
                className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-800"
              />
              <input
                type="text"
                value={manualLng}
                onChange={e => setManualLng(e.target.value)}
                placeholder={language === 'te' ? 'రేఖాంశం (ఉదా. 81.0952)' : language === 'hi' ? 'देशांतर (उदा. 81.0952)' : 'Longitude (e.g. 81.0952)'}
                className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-800"
              />
            </div>
          )}
        </div>

        {/* Photo Attachment */}
        <div className="space-y-2">
          <span className="text-[10px] font-black uppercase text-slate-500 block">{t.officer.photoLabel}</span>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              {t.officer.capturePhoto}
            </button>
            <button
              type="button"
              onClick={handleCaptureFallbackSnapshot}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {t.officer.stampSnapshot}
            </button>
            {photoData && (
              <button
                type="button"
                onClick={() => setPhotoData(null)}
                className="px-2.5 py-2 rounded-xl text-rose-600 text-[11px] font-bold hover:bg-rose-50 cursor-pointer"
              >
                ×
              </button>
            )}
          </div>
          {photoData && (
            <img
              src={photoData}
              alt="Incident preview"
              className="w-full max-h-44 object-cover rounded-2xl border border-slate-200"
            />
          )}
        </div>

        {formError && (
          <div className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
            {formError}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-3 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black uppercase tracking-wider shadow-md disabled:opacity-50 cursor-pointer"
        >
          {submitting ? t.officer.savingBtn : t.officer.saveOfflineBtn}
        </button>
      </form>

      {/* QUEUED & PEER-RELAYED INCIDENTS */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">
            {t.officer.savedReportsTitle} ({offlineIncidents.length})
          </span>
        </div>
        {offlineIncidents.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-4 text-center text-xs text-slate-500">
            {t.officer.noReportsYet}
          </div>
        ) : (
          offlineIncidents.map(item => (
            <div
              key={item.id}
              className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-sm space-y-2 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-black text-slate-900">
                    {t.officer.incidentTypes[item.incidentType] || item.title}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    ID: {item.id.slice(0, 14)} • {item.title}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      speak(
                        formatAlert({
                          incidentType: item.incidentType,
                          peopleAffected: item.peopleAffected,
                          status: item.syncStatus === 'synced' ? 'acknowledged' : 'assigned'
                        })
                      )
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[9px] font-black cursor-pointer hover:bg-emerald-100"
                  >
                    <Volume2 className="w-3 h-3" />
                    {t.officer.listenAlert}
                  </button>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase border ${
                      item.syncStatus === 'synced'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : item.syncStatus === 'relayed_from_peer'
                          ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                          : item.syncStatus === 'relayed_to_peer'
                            ? 'bg-sky-50 border-sky-200 text-sky-700'
                            : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                  >
                    {item.syncStatus.replace(/_/g, ' ')}
                  </span>
                </div>
              </div>

              {item.description && <p className="text-slate-600 text-[11px]">{item.description}</p>}

              {item.photoData && (
                <img
                  src={item.photoData}
                  alt={item.title}
                  className="w-full max-h-36 object-cover rounded-xl border border-slate-100"
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 font-semibold pt-1">
                <span className="inline-flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-slate-400" />
                  {item.peopleAffected} {t.officer.peopleAffectedLabel}
                </span>
                <span>
                  {item.locationLat != null && item.locationLng != null
                    ? `${item.locationLat.toFixed(4)}, ${item.locationLng.toFixed(4)}`
                    : 'No GPS'}
                </span>
                <span>{new Date(item.timestamp).toLocaleTimeString()}</span>
              </div>

              {(item.relayedByPeers?.length > 0 || item.serverReferenceNumber) && (
                <div className="text-[10px] font-mono bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5 text-slate-600 flex flex-wrap items-center justify-between gap-1">
                  {item.relayedByPeers?.length > 0 && (
                    <span>Relayed via: {item.relayedByPeers.join(', ')}</span>
                  )}
                  {item.serverReferenceNumber && (
                    <span className="text-emerald-700 font-bold inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" />
                      {item.serverReferenceNumber}
                    </span>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
