import React from 'react';
import { CityPortalProvider } from '../../components/city/CityPortalContext';
import { CityPortalShell } from '../../components/city/CityPortalShell';

export default function CityLayout({ children }: { children: React.ReactNode }) {
  return (
    <CityPortalProvider>
      <CityPortalShell>{children}</CityPortalShell>
    </CityPortalProvider>
  );
}
