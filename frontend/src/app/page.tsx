'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../context/AuthContext';
import HeroSmsGateway from '../plugins/HeroSmsGatewayPlugin';

export default function Home() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading } = useAuth();

  useEffect(() => {
    let cancelled = false;

    const routeByFlavorAndAuth = async () => {
      const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
      if (isNativeAndroid) {
        try {
          const profile = await HeroSmsGateway.getAppProfile();
          if (!cancelled && profile?.flavor === 'receiver') {
            router.replace('/receiver');
            return;
          }
        } catch {
          // Ignore on legacy builds
        }
      }

      if (isLoading || cancelled) return;

      if (!isAuthenticated) {
        router.replace('/login');
      } else if (isNativeAndroid) {
        // Mobile Police APK only enters mobile /officer app — Web Admin/Command portals stay desktop web-only
        router.replace('/officer');
      } else if (user?.role === 'state_admin') {
        router.replace('/admin');
      } else if (user?.role === 'dispatcher') {
        router.replace('/command');
      } else if (user?.role === 'station_commander') {
        router.replace('/station');
      } else {
        router.replace('/officer');
      }
    };

    void routeByFlavorAndAuth();
    return () => {
      cancelled = true;
    };
  }, [user, isAuthenticated, isLoading, router]);

  return (
    <div className="flex-1 flex flex-col items-center justify-center bg-tactical-black">
      <div className="flex flex-col items-center gap-3">
        {/* Glowing Tactical Telemetry Spinner */}
        <span className="w-8 h-8 rounded-full border-2 border-tactical-cyan/15 border-t-tactical-cyan animate-spin" />
        <span className="font-mono text-xs uppercase tracking-widest text-slate-500">
          Syncing secure telemetry link...
        </span>
      </div>
    </div>
  );
}
