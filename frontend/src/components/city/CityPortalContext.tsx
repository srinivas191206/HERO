'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '../../context/AuthContext';
import { canAccessCityPortal, getDefaultRouteForRole } from '../../auth/permissions';
import { City, PoliceStation, User } from '../../types';
import { CityPortalApiError, CityPortalService } from '../../services/city/CityPortalService';
import { clientCommunicationEngine } from '../../services/communication/CommunicationEngine';
import { clientEventBus } from '../../services/events/EventBus';

export type CitySocketState = 'connected' | 'disconnected' | 'cloud_mode' | 'forced_offline';

export type CityContextStatus =
  | 'initializing'
  | 'unauthenticated'
  | 'forbidden_role'
  | 'missing_jurisdiction'
  | 'inactive_jurisdiction'
  | 'error'
  | 'ready';

interface CityPortalContextValue {
  status: CityContextStatus;
  errorMessage: string | null;
  authoritativeUser: User | null;
  city: City | null;
  stations: PoliceStation[];
  socketState: CitySocketState;
  subscribedCityRoom: string | null;
  refreshContext: () => Promise<void>;
  subscribeCityEvent: (eventName: string, handler: (payload: unknown) => void) => () => void;
}

const CityPortalContext = createContext<CityPortalContextValue | undefined>(undefined);

export const CityPortalProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const router = useRouter();
  const { user, token, authMode, isAuthenticated, isLoading, isForcedOffline, logout } = useAuth();

  const [status, setStatus] = useState<CityContextStatus>('initializing');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [authoritativeUser, setAuthoritativeUser] = useState<User | null>(null);
  const [city, setCity] = useState<City | null>(null);
  const [stations, setStations] = useState<PoliceStation[]>([]);
  const [isTransportConnected, setIsTransportConnected] = useState<boolean>(false);

  // Sync honest socket connection status from existing SocketTransportProvider/EventBus
  useEffect(() => {
    setIsTransportConnected(clientCommunicationEngine.isOnline());

    const unsubOnline = clientEventBus.subscribe('network:online', () => {
      setIsTransportConnected(true);
    });
    const unsubOffline = clientEventBus.subscribe('network:offline', () => {
      setIsTransportConnected(false);
    });

    return () => {
      unsubOnline();
      unsubOffline();
    };
  }, []);

  const loadAuthoritativeContext = useCallback(
    async (signal?: AbortSignal) => {
      if (isLoading) {
        setStatus('initializing');
        return;
      }

      if (!isAuthenticated || !token || !user) {
        setStatus('unauthenticated');
        setAuthoritativeUser(null);
        setCity(null);
        setStations([]);
        router.replace('/login');
        return;
      }

      if (!canAccessCityPortal(user.role)) {
        setStatus('forbidden_role');
        setAuthoritativeUser(user);
        setCity(null);
        setStations([]);
        setErrorMessage(
          `Your role (${user.role}) does not have access to the City Operational Portal.`
        );
        return;
      }

      setStatus('initializing');
      setErrorMessage(null);

      try {
        const me = await CityPortalService.fetchAuthoritativeMe(token, signal);
        if (signal?.aborted) return;

        setAuthoritativeUser(me);

        if (!canAccessCityPortal(me.role)) {
          setStatus('forbidden_role');
          setCity(null);
          setStations([]);
          setErrorMessage(
            `Authoritative role (${me.role}) is not authorized for the City Portal.`
          );
          return;
        }

        if (!me.cityId) {
          setStatus('missing_jurisdiction');
          setCity(null);
          setStations([]);
          setErrorMessage(
            'No operational city or campus jurisdiction is assigned to this account. Contact a District Dispatcher or State Administrator.'
          );
          return;
        }

        const [cityProfile, cityStations] = await Promise.all([
          CityPortalService.fetchAuthorizedCityProfile(token, me.cityId, signal),
          CityPortalService.fetchJurisdictionStations(token, me.cityId, signal).catch(() => [])
        ]);

        if (signal?.aborted) return;

        setCity(cityProfile);
        setStations(cityStations);

        if (cityProfile.status !== 'active') {
          setStatus('inactive_jurisdiction');
          setErrorMessage(
            `Jurisdiction "${cityProfile.name}" is currently marked ${cityProfile.status}. Operational portal access is paused.`
          );
          return;
        }

        setStatus('ready');
      } catch (err: unknown) {
        if (signal?.aborted) return;

        if (err instanceof CityPortalApiError && err.isAuthError) {
          setStatus('unauthenticated');
          await logout();
          router.replace('/login');
          return;
        }

        const fallbackMsg =
          err instanceof Error ? err.message : 'Unable to verify city jurisdiction context.';
        setStatus('error');
        setErrorMessage(fallbackMsg);
      }
    },
    [isLoading, isAuthenticated, token, user, logout, router]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadAuthoritativeContext(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadAuthoritativeContext]);

  const socketState: CitySocketState = useMemo(() => {
    if (isForcedOffline) return 'forced_offline';
    if (authMode === 'cloud') return 'cloud_mode';
    return isTransportConnected ? 'connected' : 'disconnected';
  }, [isForcedOffline, authMode, isTransportConnected]);

  const subscribedCityRoom = useMemo(() => {
    if (status !== 'ready' || !city?.id) return null;
    return `city:${city.id}`;
  }, [status, city?.id]);

  // Scoped helper for Phase 3 prompts: ensures any subscribed city room event matches authoritative cityId
  const subscribeCityEvent = useCallback(
    (eventName: string, handler: (payload: unknown) => void) => {
      if (!city?.id) return () => {};
      const expectedCityId = city.id;
      return clientEventBus.subscribe(eventName, (payload: any) => {
        const payloadCityId =
          payload && typeof payload === 'object'
            ? payload.cityId ??
              payload.event?.cityId ??
              payload.incident?.cityId ??
              payload.assignment?.cityId ??
              null
            : null;
        if (payloadCityId && payloadCityId !== expectedCityId) {
          return;
        }
        handler(payload);
      });
    },
    [city?.id]
  );

  const refreshContext = useCallback(async () => {
    await loadAuthoritativeContext();
  }, [loadAuthoritativeContext]);

  const value: CityPortalContextValue = {
    status,
    errorMessage,
    authoritativeUser,
    city,
    stations,
    socketState,
    subscribedCityRoom,
    refreshContext,
    subscribeCityEvent
  };

  return <CityPortalContext.Provider value={value}>{children}</CityPortalContext.Provider>;
};

export function useCityPortal(): CityPortalContextValue {
  const ctx = useContext(CityPortalContext);
  if (!ctx) {
    throw new Error('useCityPortal must be used within a CityPortalProvider');
  }
  return ctx;
}

export function getFallbackRouteForUnauthorizedUser(role?: User['role'] | null): string {
  return getDefaultRouteForRole(role);
}
