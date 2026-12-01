'use client';

import dynamic from 'next/dynamic';
import type CityOperationalMapCanvas from './CityOperationalMapCanvas';

export type {
  BasemapMode,
  CityGisLayerToggles,
  CityMapLayerToggles,
  CityMapSelection
} from './CityOperationalMapCanvas';

export const CityOperationalMap = dynamic(
  () => import('./CityOperationalMapCanvas'),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full min-h-[540px] w-full items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-600">
        Initializing City Operational GIS Map...
      </div>
    )
  }
) as typeof CityOperationalMapCanvas;

export default CityOperationalMap;
