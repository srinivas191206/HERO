'use client';

import React, { useState } from 'react';
import {
  Building2,
  FileText,
  Shield,
  Truck,
  UserPlus,
  Users
} from 'lucide-react';
import type { City, DistrictFacilitySummary, DistrictSummary, User } from '../../types';
import { StateResourceOverviewSection } from './StateResourceOverviewSection';
import { StateGovernanceSection } from './StateGovernanceSection';

export type ResourcesGovernanceSectionId =
  | 'resource_overview'
  | 'district_provisioning'
  | 'personnel_deployment'
  | 'user_access_governance'
  | 'statewide_audit';

interface StateResourcesGovernanceWorkspaceProps {
  token: string | null;
  currentUserId?: string;
  authMode: 'local' | 'cloud';
  backendUrl: string;
  districts: DistrictSummary[];
  cities: City[];
  officers: User[];
  districtFacilityRows: DistrictFacilitySummary[];
  mappedStations: number;
  unmappedStations: number;
  refreshKey?: number;
  onRefreshState: () => Promise<void> | void;
  onInspectDistrict: (districtId: string) => void;
  onExportBundle: (district: DistrictSummary) => Promise<void> | void;
  onReturnToDashboard: () => void;
}

const SECTIONS: Array<{
  id: ResourcesGovernanceSectionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'resource_overview', label: 'Resource Overview', icon: Truck },
  { id: 'district_provisioning', label: 'District Provisioning', icon: Building2 },
  { id: 'personnel_deployment', label: 'Personnel Deployment', icon: UserPlus },
  { id: 'user_access_governance', label: 'User & Access Governance', icon: Users },
  { id: 'statewide_audit', label: 'Statewide Audit', icon: FileText }
];

export function StateResourcesGovernanceWorkspace({
  token,
  currentUserId,
  authMode,
  backendUrl,
  districts,
  cities,
  officers,
  districtFacilityRows,
  mappedStations,
  unmappedStations,
  refreshKey = 0,
  onRefreshState,
  onInspectDistrict,
  onExportBundle,
  onReturnToDashboard
}: StateResourcesGovernanceWorkspaceProps) {
  const [activeSection, setActiveSection] = useState<ResourcesGovernanceSectionId>('resource_overview');

  return (
    <div className="space-y-5">
      {/* Unified Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
        <div>
          <h1 className="text-base sm:text-lg font-black uppercase tracking-tight text-[#0B1C3D] flex items-center gap-2">
            <Shield className="w-5 h-5 text-[#0E5AD6]" />
            RESOURCES &amp; GOVERNANCE
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Statewide resource visibility, personnel administration and organisational governance.
          </p>
        </div>

        {/* 5 Internal Sections Navigation */}
        <nav
          aria-label="Resources and Governance Sections"
          className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100"
        >
          {SECTIONS.map(sec => {
            const Icon = sec.icon;
            const active = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveSection(sec.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  active
                    ? 'bg-[#0E5AD6] border-[#0E5AD6] text-white shadow-xs'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {sec.label}
              </button>
            );
          })}
        </nav>
      </div>

      {activeSection === 'resource_overview' ? (
        <StateResourceOverviewSection
          token={token}
          districtFacilityRows={districtFacilityRows}
          refreshKey={refreshKey}
        />
      ) : (
        <StateGovernanceSection
          token={token}
          currentUserId={currentUserId}
          authMode={authMode}
          backendUrl={backendUrl}
          districts={districts}
          cities={cities}
          officers={officers}
          mappedStations={mappedStations}
          unmappedStations={unmappedStations}
          onRefreshState={onRefreshState}
          onInspectDistrict={onInspectDistrict}
          onExportBundle={onExportBundle}
          onReturnToDashboard={onReturnToDashboard}
          forcedSection={activeSection}
        />
      )}
    </div>
  );
}
