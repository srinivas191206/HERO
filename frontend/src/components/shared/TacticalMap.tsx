'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { User, Incident, DistrictSummary, PoliceStation, Facility } from '../../types';
import { RefreshCw } from 'lucide-react';

interface TacticalMapProps {
  officers?: User[];
  incidents?: Incident[];
  districts?: DistrictSummary[];
  policeStations?: PoliceStation[];
  facilities?: Facility[];
  selectedStationId?: string | null;
  onSelectStation?: (stationId: string) => void;
  showPoliceStationBoundaries?: boolean;
  stationFilterDistrictId?: string | null;
  currentOfficerLocation?: { lat: number; lng: number; heading: number; isReal?: boolean } | null;
  districtCenter?: { lat: number; lng: number } | null;
  onDispatchOfficer?: (officerId: string, incidentId: string) => void;
  selectedIncidentId?: string | null;
  onSelectIncident?: (incidentId: string | null) => void;
  onOpenDistrictHub?: (districtId: string) => void;
  onOpenIncident?: (incident: Incident) => void;
  onInspectIn3D?: (target: {
    id?: string;
    name: string;
    lat: number;
    lng: number;
    kind: 'station' | 'incident' | 'shelter' | 'landmark' | 'officer';
    description?: string;
    levels?: number;
  }) => void;
  isCommandCenter?: boolean;
  strictRealCoordinates?: boolean;
  showApDistrictGeoJson?: boolean;
  defaultBasemap?: 'osm' | 'street' | 'satellite' | 'topo';
  isExpandable?: boolean;
  showOfflineDownload?: boolean;
  navigationTarget?: {
    id?: string;
    lat: number;
    lng: number;
    label: string;
    phone?: string | null;
    originLat?: number | null;
    originLng?: number | null;
    originLabel?: string | null;
  } | null;
  // 2D/3D Camera synchronization
  onCameraChange?: (camera: { lat: number; lng: number; zoom: number; heading?: number; pitch?: number }) => void;
  cameraFrom2D?: { lat: number; lng: number; zoom: number; heading?: number; pitch?: number } | null;
}

// Dynamically load the Real Leaflet Map component, disabling SSR so 'window' is available
const LeafletMap = dynamic(
  () => import('./RealLeafletMap'),
  { 
    ssr: false,
    loading: () => (
      <div className="w-full h-full min-h-[300px] bg-slate-50 border border-slate-200 rounded-2xl flex flex-col items-center justify-center gap-3 text-slate-400 font-sans text-xs">
        <RefreshCw className="w-6 h-6 animate-spin text-sky-500" />
        <span>Synchronizing live Leaflet spatial layers...</span>
      </div>
    )
  }
);

export const TacticalMap: React.FC<TacticalMapProps> = (props) => {
  return <LeafletMap {...props} />;
};
