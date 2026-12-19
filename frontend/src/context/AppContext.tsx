'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { useAuth } from './AuthContext';
import { clientEventBus } from '../services/events/EventBus';
import { clientCommunicationEngine } from '../services/communication/CommunicationEngine';
import { localDb } from '../services/queue/OfflineDatabase';
import { clientPriorityEngine } from '../services/priority/PriorityEngine';
import { safeRandomUUID } from '../utils/uuid';
import { Capacitor } from '@capacitor/core';
import HeroSmsGateway from '../plugins/HeroSmsGatewayPlugin';

import { LocationFixStatus } from '../types';

interface AlertItem {
  id: string;
  title: string;
  message: string;
  timestamp: number;
  type: 'emergency' | 'warning' | 'info';
}

export interface OfficerLocationFix {
  lat: number;
  lng: number;
  heading: number;
  accuracy?: number | null;
  timestamp?: number | null;
  isReal?: boolean;
}

interface AppContextType {
  isOnline: boolean;
  isDisasterMode: boolean;
  queueSize: number;
  activeAlerts: AlertItem[];
  clearAlerts: () => void;
  triggerLocalSOS: () => Promise<void>;
  currentLocation: OfficerLocationFix | null;
  setCurrentLocation: (loc: OfficerLocationFix) => void;
  locationStatus: LocationFixStatus;
  locationAccuracy: number | null;
  locationTimestamp: number | null;
  locationError: string | null;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isForcedOffline } = useAuth();
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [isDisasterMode, setIsDisasterMode] = useState<boolean>(false);
  const [queueSize, setQueueSize] = useState<number>(0);
  const [activeAlerts, setActiveAlerts] = useState<AlertItem[]>([]);

  // Real GPS position state; remains null when denied/unavailable rather than fabricating coordinates
  const [currentLocation, setCurrentLocationState] = useState<OfficerLocationFix | null>(null);
  const [locationStatus, setLocationStatus] = useState<LocationFixStatus>('acquiring');
  const [locationAccuracy, setLocationAccuracy] = useState<number | null>(null);
  const [locationTimestamp, setLocationTimestamp] = useState<number | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);

  const latestLocationRef = React.useRef<OfficerLocationFix | null>(null);
  const lastLivePushRef = React.useRef<number>(0);
  const lastPushedCoordsRef = React.useRef<{ lat: number; lng: number } | null>(null);

  const setCurrentLocation = React.useCallback((loc: OfficerLocationFix) => {
    const now = loc.timestamp ?? Date.now();
    const normalized: OfficerLocationFix = {
      ...loc,
      accuracy: loc.accuracy ?? null,
      timestamp: now,
      isReal: loc.isReal ?? true
    };
    latestLocationRef.current = normalized;
    setCurrentLocationState(normalized);
    setLocationAccuracy(normalized.accuracy ?? null);
    setLocationTimestamp(now);
    setLocationStatus('live');
    setLocationError(null);
  }, []);

  // Watch real GPS position using HTML5 Geolocation API and push live updates
  useEffect(() => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      setLocationStatus('unavailable');
      setLocationError('Geolocation API unavailable on this device.');
      return;
    }

    let watchId: number;

    const updateRealCoords = (position: GeolocationPosition) => {
      const now = position.timestamp || Date.now();
      const acc = typeof position.coords.accuracy === 'number' && Number.isFinite(position.coords.accuracy)
        ? position.coords.accuracy
        : null;
      const nextLoc: OfficerLocationFix = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        heading: position.coords.heading || 0,
        accuracy: acc,
        timestamp: now,
        isReal: true
      };
      latestLocationRef.current = nextLoc;
      setCurrentLocationState(nextLoc);
      setLocationAccuracy(acc);
      setLocationTimestamp(now);
      setLocationStatus('live');
      setLocationError(null);

      // Push live GPS update when meaningfully moved (>= 10m) and throttled to max 1 update / 5s (or keepalive every 15s)
      const pushTs = Date.now();
      const prevCoords = lastPushedCoordsRef.current;
      const movedEnough =
        !prevCoords ||
        Math.hypot((nextLoc.lat - prevCoords.lat) * 111320, (nextLoc.lng - prevCoords.lng) * 111320 * Math.cos((nextLoc.lat * Math.PI) / 180)) >= 10;
      const elapsedSincePush = pushTs - lastLivePushRef.current;
      if (user && user.role === 'officer' && ((movedEnough && elapsedSincePush >= 5000) || elapsedSincePush >= 15000)) {
        lastLivePushRef.current = pushTs;
        lastPushedCoordsRef.current = { lat: nextLoc.lat, lng: nextLoc.lng };
        clientCommunicationEngine.sendLocation(
          user.id,
          user.battery,
          user.status,
          isOnline ? 'LTE/Wi-Fi' : 'Offline local mesh',
          {
            lat: nextLoc.lat,
            lng: nextLoc.lng,
            heading: nextLoc.heading,
            speed: position.coords.speed ?? 0,
            accuracy: acc ?? 10
          }
        );
      }
    };

    const handleGeoError = (err: GeolocationPositionError) => {
      console.warn('[AppContext] GPS fix warning:', err.message);
      setLocationError(err.message || 'Location permission denied or signal unavailable.');
      if (err.code === 1) {
        setLocationStatus('denied');
      } else if (!latestLocationRef.current) {
        setLocationStatus('unavailable');
      } else {
        setLocationStatus('stale');
      }
    };

    navigator.geolocation.getCurrentPosition(
      updateRealCoords,
      handleGeoError,
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 }
    );

    watchId = navigator.geolocation.watchPosition(
      updateRealCoords,
      handleGeoError,
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 1000
      }
    );

    const staleCheckTimer = setInterval(() => {
      const last = latestLocationRef.current?.timestamp;
      if (last && Date.now() - last > 60_000) {
        setLocationStatus(prev => (prev === 'live' ? 'stale' : prev));
      }
    }, 15000);

    return () => {
      clearInterval(staleCheckTimer);
      if (watchId !== undefined) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [user?.id, user?.role, isOnline]);

  // Track IndexedDB queue size and trigger periodic synchronization scans
  useEffect(() => {
    const updateSize = async () => {
      try {
        const size = await localDb.outboundQueue.count();
        setQueueSize(size);
      } catch (err) {
        console.warn('[AppContext] Outbound queue count read blocked, falling back:', err);
        setQueueSize(0);
      }
    };

    updateSize();

    // Subscribe to Event Bus changes
    const unsubChange = clientEventBus.subscribe('queue:change', (data: { size: number }) => {
      setQueueSize(data.size);
    });

    const unsubSync = clientEventBus.subscribe('message:synced', () => updateSize());
    const unsubEvidence = clientEventBus.subscribe('evidence:synced', () => updateSize());

    // Setup periodic Dexie sync sweeps
    clientPriorityEngine.startPeriodicSync(15000);

    return () => {
      unsubChange();
      unsubSync();
      unsubEvidence();
      clientPriorityEngine.stopPeriodicSync();
    };
  }, []);

  // Monitor network status
  useEffect(() => {
    const handleOnline = () => {
      if (!isForcedOffline) {
        setIsOnline(true);
        setIsDisasterMode(false);
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      setIsDisasterMode(true);
    };

    // Set initial state based on window connectivity
    if (typeof window !== 'undefined') {
      setIsOnline(window.navigator.onLine && !isForcedOffline);
      setIsDisasterMode(!window.navigator.onLine || isForcedOffline);
    }

    const unsubOnline = clientEventBus.subscribe('network:online', handleOnline);
    const unsubOffline = clientEventBus.subscribe('network:offline', handleOffline);

    return () => {
      unsubOnline();
      unsubOffline();
    };
  }, [isForcedOffline]);

  // Automatically start the Android HERO SMS Gateway listener only inside the dedicated Receiver APK flavor
  useEffect(() => {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      HeroSmsGateway.getAppProfile()
        .then(profile => {
          if (profile?.flavor === 'receiver') {
            return HeroSmsGateway.startGateway();
          }
          return null;
        })
        .catch(err => {
          console.warn('[AppContext] HERO SMS Gateway startup skipped:', err);
        });
    }
  }, [user]);

  // Live Heartbeat & GPS sender daemon (Every 10s; server timeout is 30s, movement updates fire at up to 1 / 5s)
  useEffect(() => {
    if (!user || user.role !== 'officer') return;

    const sendPing = () => {
      const loc = latestLocationRef.current;
      const isFreshRealFix = Boolean(loc && loc.isReal !== false);

      lastLivePushRef.current = Date.now();
      if (isFreshRealFix && loc) {
        lastPushedCoordsRef.current = { lat: loc.lat, lng: loc.lng };
      }
      clientCommunicationEngine.sendLocation(
        user.id,
        user.battery,
        user.status,
        isOnline ? 'LTE/Wi-Fi' : 'Offline local mesh',
        isFreshRealFix && loc
          ? {
              lat: loc.lat,
              lng: loc.lng,
              heading: loc.heading || 0,
              speed: 0,
              accuracy: loc.accuracy ?? 10
            }
          : undefined
      );
    };

    sendPing();
    const heartbeatTimer = setInterval(sendPing, 10000);

    return () => clearInterval(heartbeatTimer);
  }, [user, isOnline]);

  // Handle incoming sockets alerts on the Event Bus
  useEffect(() => {
    const unsubSos = clientEventBus.subscribe('sos:received', (data: any) => {
      const alertId = safeRandomUUID();
      setActiveAlerts(prev => [
        {
          id: alertId,
          title: 'EMERGENCY SOS ACTIVE',
          message: data.incident.title,
          timestamp: Date.now(),
          type: 'emergency'
        },
        ...prev
      ]);
    });

    const unsubWarning = clientEventBus.subscribe('incident:warning_received', (data: any) => {
      const alertId = safeRandomUUID();
      setActiveAlerts(prev => [
        {
          id: alertId,
          title: data.title,
          message: data.message,
          timestamp: Date.now(),
          type: 'warning'
        },
        ...prev
      ]);
    });

    return () => {
      unsubSos();
      unsubWarning();
    };
  }, []);

  const triggerLocalSOS = async () => {
    if (!user) return;
    const lat = currentLocation?.lat ?? null;
    const lng = currentLocation?.lng ?? null;
    await clientCommunicationEngine.sendSOS(user.id, lat, lng);
  };

  const clearAlerts = () => {
    setActiveAlerts([]);
  };

  return (
    <AppContext.Provider value={{
      isOnline,
      isDisasterMode,
      queueSize,
      activeAlerts,
      clearAlerts,
      triggerLocalSOS,
      currentLocation,
      setCurrentLocation,
      locationStatus,
      locationAccuracy,
      locationTimestamp,
      locationError
    }}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useApp must be wrapped in an AppProvider');
  }
  return context;
};
