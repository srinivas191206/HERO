'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Building2,
  ExternalLink,
  HeartPulse,
  KeyRound,
  MapPin,
  Phone,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  Siren,
  Users
} from 'lucide-react';
import { FacilitiesSummary, Facility, FacilityCategory, PoliceStation } from '../../types';

interface FacilitiesAndStationsPanelProps {
  districtId: string;
  districtName: string;
  policeStations: PoliceStation[];
  facilities: Facility[];
  facilitySummary: FacilitiesSummary | null;
  canManageStations?: boolean;
  onCreateStation?: (input: {
    name: string;
    code?: string;
    circleName?: string;
    mandalName?: string;
    phoneNo?: string;
    lat?: number;
    lng?: number;
  }) => Promise<void>;
  onCreateCommander?: (stationId: string) => Promise<{ badgeNumber: string; pin: string; policeStationName: string } | null>;
  onCreateFacility?: (input: {
    category: FacilityCategory;
    subType: string;
    name: string;
    policeStationId?: string | null;
    totalCapacity: number;
    availableCount: number;
    personnelCount: number;
    contactNo?: string;
    address?: string;
    notes?: string;
  }) => Promise<void>;
  onUpdateFacility?: (
    facilityId: string,
    patch: { status?: Facility['status']; availableCount?: number; totalCapacity?: number; personnelCount?: number }
  ) => Promise<void>;
  onFocusStationOnMap?: (station: PoliceStation) => void;
}

const CATEGORY_META: Record<
  FacilityCategory,
  { label: string; bg: string; border: string; text: string; icon: React.ReactNode }
> = {
  police: {
    label: 'Police Units',
    bg: 'bg-blue-50',
    border: 'border-blue-200',
    text: 'text-blue-800',
    icon: <Shield className="w-4 h-4 text-blue-700" />
  },
  crpf: {
    label: 'CRPF / Armed',
    bg: 'bg-purple-50',
    border: 'border-purple-200',
    text: 'text-purple-800',
    icon: <ShieldAlert className="w-4 h-4 text-purple-700" />
  },
  rescue: {
    label: 'Rescue / SDRF / Fire',
    bg: 'bg-orange-50',
    border: 'border-orange-200',
    text: 'text-orange-800',
    icon: <Siren className="w-4 h-4 text-orange-700" />
  },
  medical: {
    label: 'Medical / Hospitals',
    bg: 'bg-emerald-50',
    border: 'border-emerald-200',
    text: 'text-emerald-800',
    icon: <HeartPulse className="w-4 h-4 text-emerald-700" />
  }
};

export const FacilitiesAndStationsPanel: React.FC<FacilitiesAndStationsPanelProps> = ({
  districtId,
  districtName,
  policeStations,
  facilities,
  facilitySummary,
  canManageStations = false,
  onCreateStation,
  onCreateCommander,
  onCreateFacility,
  onUpdateFacility,
  onFocusStationOnMap
}) => {
  const router = useRouter();
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCircle, setSelectedCircle] = useState('all');
  const [facCatFilter, setFacCatFilter] = useState<'all' | FacilityCategory>('all');
  const [showAddStation, setShowAddStation] = useState(false);
  const [showAddFacility, setShowAddFacility] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // New Station form
  const [stName, setStName] = useState('');
  const [stCode, setStCode] = useState('');
  const [stCircle, setStCircle] = useState('');
  const [stMandal, setStMandal] = useState('');
  const [stPhone, setStPhone] = useState('');
  const [stLat, setStLat] = useState('');
  const [stLng, setStLng] = useState('');

  // New Facility form
  const [facCat, setFacCat] = useState<FacilityCategory>('police');
  const [facSubType, setFacSubType] = useState('Patrol Mobile Unit');
  const [facName, setFacName] = useState('');
  const [facStationId, setFacStationId] = useState('');
  const [facCap, setFacCap] = useState('10');
  const [facAvail, setFacAvail] = useState('10');
  const [facPers, setFacPers] = useState('12');
  const [facPhone, setFacPhone] = useState('');
  const [facAddress, setFacAddress] = useState('');

  const circles = useMemo(() => {
    const set = new Set<string>();
    policeStations.forEach(s => {
      if (s.circleName) set.add(s.circleName);
    });
    return Array.from(set).sort();
  }, [policeStations]);

  const filteredStations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return policeStations.filter(s => {
      if (selectedCircle !== 'all' && s.circleName !== selectedCircle) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.circleName || '').toLowerCase().includes(q) ||
        (s.mandalName || '').toLowerCase().includes(q) ||
        (s.code || '').toLowerCase().includes(q)
      );
    });
  }, [policeStations, selectedCircle, searchTerm]);

  const filteredFacilities = useMemo(() => {
    return facilities.filter(f => facCatFilter === 'all' || f.category === facCatFilter);
  }, [facilities, facCatFilter]);

  const handleStationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateStation || !stName.trim()) return;
    setNotice(null);
    await onCreateStation({
      name: stName.trim(),
      code: stCode.trim() || undefined,
      circleName: stCircle.trim() || undefined,
      mandalName: stMandal.trim() || undefined,
      phoneNo: stPhone.trim() || undefined,
      lat: stLat ? Number(stLat) : undefined,
      lng: stLng ? Number(stLng) : undefined
    });
    setNotice(`Police Station "${stName.trim()}" added to ${districtName} (queued for online State sync).`);
    setStName('');
    setStCode('');
    setStCircle('');
    setStMandal('');
    setStPhone('');
    setShowAddStation(false);
  };

  const handleFacilitySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateFacility || !facName.trim()) return;
    setNotice(null);
    await onCreateFacility({
      category: facCat,
      subType: facSubType.trim() || facCat.toUpperCase(),
      name: facName.trim(),
      policeStationId: facStationId || null,
      totalCapacity: Math.max(0, Number(facCap) || 0),
      availableCount: Math.max(0, Number(facAvail) || 0),
      personnelCount: Math.max(0, Number(facPers) || 0),
      contactNo: facPhone.trim() || undefined,
      address: facAddress.trim() || undefined
    });
    setNotice(`Added ${facCat.toUpperCase()} resource "${facName.trim()}" offline.`);
    setFacName('');
    setFacPhone('');
    setFacAddress('');
    setShowAddFacility(false);
  };

  return (
    <div className="space-y-5">
      {notice && (
        <div className="px-4 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-bold">
          {notice}
        </div>
      )}

      {/* 4-Category Force & Emergency Facility Availability Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-blue-800">
            <span className="text-[10px] font-black uppercase tracking-wider">Police Stations &amp; Force</span>
            <Shield className="w-4 h-4" />
          </div>
          <div className="mt-2 text-2xl font-black text-slate-900 tabular-nums">
            {facilitySummary?.policeStationsCount ?? policeStations.length}
            <span className="text-xs font-bold text-slate-500 ml-1">PS</span>
          </div>
          <div className="mt-1 text-[11px] font-semibold text-slate-600">
            {facilitySummary?.onlineOfficers ?? 0}/{facilitySummary?.totalOfficers ?? 0} Officers Live •{' '}
            {facilitySummary?.police.units ?? 0} Extra Units ({facilitySummary?.police.personnelCount ?? 0} Staff)
          </div>
        </div>

        <div className="bg-purple-50/70 border border-purple-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-purple-800">
            <span className="text-[10px] font-black uppercase tracking-wider">CRPF / Armed Reserve</span>
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div className="mt-2 text-2xl font-black text-slate-900 tabular-nums">
            {facilitySummary?.crpf.availableCount ?? 0}
            <span className="text-xs font-bold text-slate-500 ml-1">
              / {facilitySummary?.crpf.totalCapacity ?? 0} Units
            </span>
          </div>
          <div className="mt-1 text-[11px] font-semibold text-slate-600">
            {facilitySummary?.crpf.units ?? 0} Camps • {facilitySummary?.crpf.personnelCount ?? 0} Personnel
          </div>
        </div>

        <div className="bg-orange-50/70 border border-orange-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-orange-800">
            <span className="text-[10px] font-black uppercase tracking-wider">Rescue / SDRF / Fire</span>
            <Siren className="w-4 h-4" />
          </div>
          <div className="mt-2 text-2xl font-black text-slate-900 tabular-nums">
            {facilitySummary?.rescue.availableCount ?? 0}
            <span className="text-xs font-bold text-slate-500 ml-1">
              / {facilitySummary?.rescue.totalCapacity ?? 0} Units
            </span>
          </div>
          <div className="mt-1 text-[11px] font-semibold text-slate-600">
            {facilitySummary?.rescue.units ?? 0} Squads • {facilitySummary?.rescue.personnelCount ?? 0} Rescuers
          </div>
        </div>

        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-emerald-800">
            <span className="text-[10px] font-black uppercase tracking-wider">Medical &amp; Beds</span>
            <HeartPulse className="w-4 h-4" />
          </div>
          <div className="mt-2 text-2xl font-black text-slate-900 tabular-nums">
            {facilitySummary?.medical.availableCount ?? 0}
            <span className="text-xs font-bold text-slate-500 ml-1">
              / {facilitySummary?.medical.totalCapacity ?? 0} Beds
            </span>
          </div>
          <div className="mt-1 text-[11px] font-semibold text-slate-600">
            {facilitySummary?.medical.units ?? 0} Hospitals / Clinics Listed
          </div>
        </div>
      </div>

      {/* SECTION A: District -> Police Stations Directory (Replaces Municipalities) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black uppercase tracking-tight text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#1557A6]" />
              <span>Police Stations Jurisdiction Directory — {districtName}</span>
            </h3>
            <p className="text-[11px] text-slate-500 font-medium">
              {policeStations.length} Police Stations (APSAC + District Outposts) • Offline-First • Click any station to open its dedicated Police Station Portal
            </p>
          </div>
          {canManageStations && onCreateStation && (
            <button
              type="button"
              onClick={() => setShowAddStation(prev => !prev)}
              className="px-3 py-1.5 rounded-xl bg-[#0B2348] hover:bg-[#1557A6] text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Police Station</span>
            </button>
          )}
        </div>

        {showAddStation && (
          <form onSubmit={handleStationSubmit} className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
            <input
              type="text"
              required
              placeholder="Station Name (e.g., Eluru III-Town PS)"
              value={stName}
              onChange={e => setStName(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg font-semibold"
            />
            <input
              type="text"
              placeholder="Station Code (e.g., ELR-3T)"
              value={stCode}
              onChange={e => setStCode(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              placeholder="Circle Name"
              value={stCircle}
              onChange={e => setStCircle(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              placeholder="Mandal / Area"
              value={stMandal}
              onChange={e => setStMandal(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              placeholder="Phone Number"
              value={stPhone}
              onChange={e => setStPhone(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="number"
              step="any"
              placeholder="Latitude (optional)"
              value={stLat}
              onChange={e => setStLat(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="number"
              step="any"
              placeholder="Longitude (optional)"
              value={stLng}
              onChange={e => setStLng(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <button
              type="submit"
              className="px-3 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold uppercase rounded-lg cursor-pointer"
            >
              Save Station Offline
            </button>
          </form>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search police station, circle, or mandal..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-sky-500"
            />
          </div>
          <select
            value={selectedCircle}
            onChange={e => setSelectedCircle(e.target.value)}
            className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-700"
          >
            <option value="all">All Circles ({circles.length})</option>
            {circles.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 max-h-[420px] overflow-y-auto pr-1">
          {filteredStations.map(st => (
            <div
              key={st.id}
              className="border border-slate-200 rounded-xl p-3 bg-slate-50/50 hover:bg-white hover:border-sky-300 transition flex flex-col justify-between gap-2.5"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-xs font-black text-slate-900 truncate">
                      {st.id === 'ps_kkd_aditya_hackathon' ? st.name : `${st.name} PS`}
                    </h4>
                    {st.id === 'ps_kkd_aditya_hackathon' && (
                      <span className="inline-block mt-0.5 px-2 py-0.5 rounded bg-violet-100 border border-violet-300 text-violet-900 text-[9px] font-black uppercase">
                        Campus Test / Hackathon Workspace
                      </span>
                    )}
                    <div className="text-[10px] text-slate-500 font-semibold truncate">
                      {st.circleName ? `Circle: ${st.circleName}` : st.districtName}
                      {st.mandalName ? ` • ${st.mandalName}` : ''}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                      (st.activeIncidentCount || 0) > 0
                        ? 'bg-red-100 text-red-700'
                        : 'bg-sky-100 text-sky-800'
                    }`}
                  >
                    {st.activeIncidentCount || 0} Active
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-slate-600 font-mono">
                  <span className="inline-flex items-center gap-1">
                    <Users className="w-3 h-3 text-blue-600" />
                    {st.onlineOfficerCount || 0}/{st.officerCount || 0} Officers
                  </span>
                  {st.phoneNo && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="w-3 h-3 text-emerald-600" />
                      {st.phoneNo}
                    </span>
                  )}
                  <span className="text-slate-400">
                    {st.lat.toFixed(3)}, {st.lng.toFixed(3)}
                  </span>
                </div>
                <div className="mt-1.5 px-2 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-mono text-slate-700 flex items-center justify-between gap-2">
                  <span className="truncate">
                    ID: <strong className="text-[#0B2348]">{st.commanderBadgeNumber || `sho_${st.id.replace(/^ps_/, '')}`}</strong> • PIN: <strong>police</strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/80">
                <button
                  type="button"
                  onClick={() => router.push(`/station?stationId=${encodeURIComponent(st.id)}&districtId=${encodeURIComponent(districtId)}`)}
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0B2348] hover:bg-[#1557A6] text-white text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Station Portal</span>
                </button>
                {onFocusStationOnMap && (
                  <button
                    type="button"
                    onClick={() => onFocusStationOnMap(st)}
                    className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    title="View jurisdiction boundary on map"
                  >
                    <MapPin className="w-3 h-3 text-sky-600" />
                    <span>Map</span>
                  </button>
                )}
                {canManageStations && onCreateCommander && (
                  <button
                    type="button"
                    onClick={async () => {
                      const creds = await onCreateCommander(st.id);
                      if (creds) {
                        setNotice(`Station Commander created: Login ID "${creds.badgeNumber}" / PIN "${creds.pin}" for ${creds.policeStationName}.`);
                      }
                    }}
                    className="px-2 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    title="Create offline SHO / Station Commander login"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>SHO ID</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* SECTION B: Police / CRPF / Rescue / Medical Facility Availability Registry */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black uppercase tracking-tight text-slate-900">
              District Emergency Resources &amp; Facilities Readiness
            </h3>
            <p className="text-[11px] text-slate-500 font-medium">
              Track Police Units, CRPF/Armed Reserve Camps, Fire/SDRF Rescue Squads, and Medical/Hospital Bed availability offline.
            </p>
          </div>
          {onCreateFacility && (
            <button
              type="button"
              onClick={() => setShowAddFacility(prev => !prev)}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Facility / Unit</span>
            </button>
          )}
        </div>

        {showAddFacility && (
          <form onSubmit={handleFacilitySubmit} className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
            <select
              value={facCat}
              onChange={e => setFacCat(e.target.value as FacilityCategory)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg font-bold"
            >
              <option value="police">Police Unit / Outpost</option>
              <option value="crpf">CRPF / Armed Force</option>
              <option value="rescue">Rescue / SDRF / NDRF / Fire</option>
              <option value="medical">Medical / Hospital</option>
            </select>
            <input
              type="text"
              required
              placeholder="Name (e.g., 1st Bn CRPF Camp / SDRF Team 2 / GGH)"
              value={facName}
              onChange={e => setFacName(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg font-semibold md:col-span-2"
            />
            <input
              type="text"
              placeholder="Type (e.g., Trauma Hospital, Quick Response Team)"
              value={facSubType}
              onChange={e => setFacSubType(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <select
              value={facStationId}
              onChange={e => setFacStationId(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            >
              <option value="">District-wide (No Specific Station)</option>
              {policeStations.map(s => (
                <option key={s.id} value={s.id}>
                  {s.name} PS
                </option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              placeholder="Total Capacity / Beds / Vehicles"
              value={facCap}
              onChange={e => setFacCap(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="number"
              min={0}
              placeholder="Currently Available"
              value={facAvail}
              onChange={e => setFacAvail(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="number"
              min={0}
              placeholder="Personnel Count"
              value={facPers}
              onChange={e => setFacPers(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              placeholder="Contact Number"
              value={facPhone}
              onChange={e => setFacPhone(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              placeholder="Address / Location Notes"
              value={facAddress}
              onChange={e => setFacAddress(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg md:col-span-2"
            />
            <button
              type="submit"
              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold uppercase rounded-lg cursor-pointer"
            >
              Save Resource
            </button>
          </form>
        )}

        <div className="flex flex-wrap gap-1.5">
          {(['all', 'police', 'crpf', 'rescue', 'medical'] as const).map(cat => (
            <button
              key={cat}
              type="button"
              onClick={() => setFacCatFilter(cat)}
              className={`px-3 py-1 rounded-full text-[11px] font-bold uppercase cursor-pointer border transition ${
                facCatFilter === cat
                  ? 'bg-[#0B2348] text-white border-[#0B2348]'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {cat === 'all' ? `All (${facilities.length})` : CATEGORY_META[cat].label}
            </button>
          ))}
        </div>

        {filteredFacilities.length === 0 ? (
          <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
            No {facCatFilter === 'all' ? '' : facCatFilter.toUpperCase()} facilities configured in {districtName} yet. Use &ldquo;Add Facility / Unit&rdquo; above to record real local availability.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredFacilities.map(f => {
              const meta = CATEGORY_META[f.category];
              return (
                <div key={f.id} className={`rounded-xl border p-3.5 ${meta.bg} ${meta.border} space-y-2`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {meta.icon}
                      <div className="min-w-0">
                        <div className="text-xs font-black text-slate-900 truncate">{f.name}</div>
                        <div className="text-[10px] font-semibold text-slate-600 truncate">
                          {f.subType} {f.policeStationName ? `• ${f.policeStationName} PS` : '• District Pool'}
                        </div>
                      </div>
                    </div>
                    <select
                      value={f.status}
                      onChange={e => onUpdateFacility?.(f.id, { status: e.target.value as Facility['status'] })}
                      className="px-2 py-0.5 rounded-lg border border-slate-300 bg-white text-[10px] font-black uppercase text-slate-800 cursor-pointer"
                    >
                      <option value="available">Available</option>
                      <option value="partial">Partial</option>
                      <option value="busy">Busy</option>
                      <option value="offline">Offline</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-700 pt-1 border-t border-black/10">
                    <span>
                      Avail: {f.availableCount}/{f.totalCapacity} • Personnel: {f.personnelCount}
                    </span>
                    {onUpdateFacility && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onUpdateFacility(f.id, { availableCount: Math.max(0, f.availableCount - 1) })}
                          className="px-2 py-0.5 bg-white border border-slate-300 rounded text-[10px] cursor-pointer"
                        >
                          -1
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateFacility(f.id, { availableCount: f.availableCount + 1 })}
                          className="px-2 py-0.5 bg-white border border-slate-300 rounded text-[10px] cursor-pointer"
                        >
                          +1
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
