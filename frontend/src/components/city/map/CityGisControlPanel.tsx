'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Database, Info, Layers, ShieldAlert, Waves } from 'lucide-react';
import {
  CityGisIntelligenceResponse,
  GisLayerCatalogEntry
} from '../../../services/city/CityPortalService';
import {
  CityGisLayerToggles,
  CityMapLayerToggles
} from './CityOperationalMap';

interface CityGisControlPanelProps {
  opLayers: CityMapLayerToggles;
  onToggleOpLayer: (key: keyof CityMapLayerToggles) => void;
  gisLayers: CityGisLayerToggles;
  onToggleGisLayer: (key: keyof CityGisLayerToggles) => void;
  gisData: CityGisIntelligenceResponse | null;
  isOffline: boolean;
}

const GIS_TOGGLE_TO_CATALOG: Array<{
  toggleKey: keyof CityGisLayerToggles;
  catalogId: string;
  shortLabel: string;
}> = [
  { toggleKey: 'water', catalogId: 'env_water_bodies', shortLabel: 'Water & Canals' },
  { toggleKey: 'roads', catalogId: 'env_transport_corridors', shortLabel: 'Roads & Transit' },
  { toggleKey: 'hospitals', catalogId: 'infra_hospitals', shortLabel: 'Hospitals (Ref)' },
  { toggleKey: 'hazards', catalogId: 'hazard_salt_creek_ref', shortLabel: 'Flood Ref Envelope' },
  { toggleKey: 'concentration', catalogId: 'ref_concentration', shortLabel: 'Incident Density' },
  { toggleKey: 'coverageGaps', catalogId: 'ref_coverage_gaps', shortLabel: 'Coverage Gaps' },
  { toggleKey: 'weatherRadar', catalogId: 'weather_radar_optional', shortLabel: 'Live Rain Radar' }
];

export default function CityGisControlPanel({
  opLayers,
  onToggleOpLayer,
  gisLayers,
  onToggleGisLayer,
  gisData,
  isOffline
}: CityGisControlPanelProps) {
  const [expandedCatalog, setExpandedCatalog] = useState<boolean>(false);
  const [selectedMetadataId, setSelectedMetadataId] = useState<string | null>(null);

  const catalogById = new Map<string, GisLayerCatalogEntry>();
  for (const entry of gisData?.layerCatalog || []) {
    catalogById.set(entry.id, entry);
  }

  const unavailableLayers = (gisData?.layerCatalog || []).filter(
    (l) => l.status === 'dataset_unavailable' || l.status === 'outside_jurisdiction_coverage'
  );

  const selectedMeta = selectedMetadataId ? catalogById.get(selectedMetadataId) || null : null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-sm space-y-2.5 text-xs">
      {/* Row 1: Operational Layers (Prompt 16 Preserved) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-slate-600 font-semibold mr-1">
            <Layers className="w-3.5 h-3.5 text-blue-700" />
            Operational Layers:
          </span>
          {(
            [
              ['boundaries', 'Boundaries'],
              ['incidents', 'Incidents'],
              ['events', 'Events'],
              ['stations', 'Stations'],
              ['officers', 'Units'],
              ['facilities', 'Facilities']
            ] as Array<[keyof CityMapLayerToggles, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => onToggleOpLayer(key)}
              className={`rounded-full border px-2.5 py-1 font-medium transition-colors ${
                opLayers[key]
                  ? 'border-blue-300 bg-blue-50 text-blue-900'
                  : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setExpandedCatalog((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
        >
          <Database className="w-3.5 h-3.5 text-slate-600" />
          Data Inventory & Sources
          {expandedCatalog ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Row 2: Environmental, Disaster Reference & Analysis Overlays (Prompt 17) */}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
        <span className="inline-flex items-center gap-1 text-slate-600 font-semibold mr-1">
          <Waves className="w-3.5 h-3.5 text-teal-700" />
          GIS Reference & Intel:
        </span>
        {GIS_TOGGLE_TO_CATALOG.map(({ toggleKey, catalogId, shortLabel }) => {
          const entry = catalogById.get(catalogId);
          const outsideCoverage =
            entry?.status === 'outside_jurisdiction_coverage' ||
            entry?.status === 'dataset_unavailable';
          const disabledOffline = toggleKey === 'weatherRadar' && isOffline;

          return (
            <div key={toggleKey} className="inline-flex items-center">
              <button
                type="button"
                disabled={outsideCoverage || disabledOffline}
                onClick={() => onToggleGisLayer(toggleKey)}
                title={
                  outsideCoverage
                    ? `${entry?.name || shortLabel}: Outside jurisdiction dataset coverage`
                    : disabledOffline
                      ? 'Live weather radar requires internet connectivity'
                      : entry?.limitations || shortLabel
                }
                className={`rounded-l-full border px-2.5 py-1 font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                  gisLayers[toggleKey] && !outsideCoverage
                    ? toggleKey === 'hazards'
                      ? 'border-amber-400 bg-amber-50 text-amber-950 font-semibold'
                      : 'border-teal-300 bg-teal-50 text-teal-900 font-semibold'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {shortLabel}
                {toggleKey === 'hazards' && !outsideCoverage ? ' (Static Ref)' : ''}
              </button>
              {entry && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedMetadataId((prev) => (prev === entry.id ? null : entry.id))
                  }
                  className="rounded-r-full border border-l-0 border-slate-200 bg-slate-50 px-1.5 py-1 text-slate-500 hover:bg-slate-100"
                  title="Inspect source attribution, CRS, date & limitations"
                >
                  <Info className="w-3 h-3" />
                </button>
              )}
              {!entry && (
                <span className="rounded-r-full border border-l-0 border-slate-200 bg-slate-50 px-1 py-1 text-slate-400 text-[10px]">
                  ·
                </span>
              )}
            </div>
          );
        })}

        {unavailableLayers.length > 0 && (
          <span className="ml-auto text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5 font-medium">
            {unavailableLayers.filter((l) => l.status === 'dataset_unavailable').length} official
            hazard feeds unprovisioned
          </span>
        )}
      </div>

      {/* Selected Single-Layer Source Transparency Card */}
      {selectedMeta && (
        <div className="rounded-lg border border-slate-300 bg-slate-50 p-2.5 space-y-1 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-900">{selectedMeta.name}</span>
            <button
              type="button"
              onClick={() => setSelectedMetadataId(null)}
              className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-600"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-1 text-slate-700">
            <div>
              <span className="font-semibold">Source:</span> {selectedMeta.sourceOrganization}
            </div>
            <div>
              <span className="font-semibold">Dataset:</span> {selectedMeta.datasetName} ({selectedMeta.crs})
            </div>
            <div>
              <span className="font-semibold">Updated / Resolution:</span> {selectedMeta.lastUpdated} ·{' '}
              {selectedMeta.resolutionOrAccuracy}
            </div>
          </div>
          <div className="text-slate-600">
            <span className="font-semibold">License:</span> {selectedMeta.licenseAndRestrictions}
          </div>
          <div className="text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-1">
            <span className="font-semibold">Limitations:</span> {selectedMeta.limitations}
          </div>
        </div>
      )}

      {/* Expandable Full Geographic Data Inventory & Unavailable Official Hazard Disclosure */}
      {expandedCatalog && (
        <div className="border-t border-slate-200 pt-2.5 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>
              Decision-support reference only: HERO does NOT fabricate official government hazard
              zones, population figures, or automatic dispatch scores where upstream datasets are
              absent.
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
            {(gisData?.layerCatalog || []).map((layer) => (
              <div
                key={layer.id}
                className={`rounded-lg border p-2.5 text-[11px] space-y-1 ${
                  layer.status === 'available'
                    ? 'border-slate-200 bg-white'
                    : 'border-amber-200 bg-amber-50/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-slate-900">{layer.name}</div>
                  <span
                    className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                      layer.status === 'available'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                        : layer.status === 'outside_jurisdiction_coverage'
                          ? 'border-slate-300 bg-slate-100 text-slate-700'
                          : 'border-amber-300 bg-amber-100 text-amber-900'
                    }`}
                  >
                    {layer.status === 'available'
                      ? layer.temporalMode
                      : layer.status === 'outside_jurisdiction_coverage'
                        ? 'Out of Extent'
                        : 'Unavailable'}
                  </span>
                </div>
                <div className="text-slate-600">
                  <span className="font-semibold">Source:</span> {layer.sourceOrganization}
                </div>
                <div className="text-slate-600">
                  <span className="font-semibold">CRS / Updated:</span> {layer.crs} ·{' '}
                  {layer.lastUpdated}
                </div>
                <div className="text-slate-500 leading-snug">{layer.limitations}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
