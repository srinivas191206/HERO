import { useState, useEffect, useCallback } from 'react';
import { Geolocation } from '@capacitor/geolocation';

export type LocationStatus =
  | 'available'
  | 'inaccurate'
  | 'unavailable'
  | 'permission_denied'
  | 'timeout'
  | 'not_requested';

const INACCURATE_THRESHOLD_METERS = 100;

interface LocationState {
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  locationStatus: LocationStatus;
  loading: boolean;
  error: string | null;
  lastUpdated: Date | null;
}

function classifyPositionStatus(accuracy: number | null): LocationStatus {
  if (accuracy != null && Number.isFinite(accuracy) && accuracy > INACCURATE_THRESHOLD_METERS) {
    return 'inaccurate';
  }
  return 'available';
}

function classifyErrorStatus(message?: string | null): LocationStatus {
  const lower = (message || '').toLowerCase();
  if (lower.includes('denied') || lower.includes('permission')) {
    return 'permission_denied';
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return 'timeout';
  }
  return 'unavailable';
}

export const useLocation = () => {
  const [location, setLocation] = useState<LocationState>({
    latitude: null,
    longitude: null,
    accuracy: null,
    locationStatus: 'not_requested',
    loading: false,
    error: null,
    lastUpdated: null,
  });

  const getCurrentLocation = useCallback(async () => {
    try {
      const permission = await Geolocation.checkPermissions();
      if (permission.location !== 'granted') {
        const requested = await Geolocation.requestPermissions();
        if (requested.location === 'denied') {
          setLocation(prev => ({
            ...prev,
            loading: false,
            locationStatus: 'permission_denied',
            error: 'Location permission denied',
          }));
          return;
        }
      }

      setLocation(prev => ({ ...prev, loading: true, error: null }));

      const position = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 10000,
      });

      const acc = typeof position.coords.accuracy === 'number' ? position.coords.accuracy : null;
      setLocation({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: acc,
        locationStatus: classifyPositionStatus(acc),
        loading: false,
        error: null,
        lastUpdated: new Date(),
      });
    } catch (error: any) {
      const msg = error?.message || 'Unable to obtain GPS fix';
      setLocation(prev => ({
        ...prev,
        loading: false,
        locationStatus: prev.latitude !== null && prev.longitude !== null ? prev.locationStatus : classifyErrorStatus(msg),
        error: msg,
      }));
    }
  }, []);

  // Watch location
  useEffect(() => {
    let watchId: string | null = null;

    const startWatching = async () => {
      try {
        const permission = await Geolocation.checkPermissions();
        if (permission.location !== 'granted') {
          const requested = await Geolocation.requestPermissions();
          if (requested.location === 'denied') {
            setLocation(prev => ({
              ...prev,
              locationStatus: 'permission_denied',
              error: 'Location permission denied',
            }));
            return;
          }
        }

        watchId = await Geolocation.watchPosition(
          {
            enableHighAccuracy: true,
            timeout: 10000,
          },
          (position, err) => {
            if (err) {
              console.error('Watch error:', err);
              setLocation(prev => ({
                ...prev,
                locationStatus:
                  prev.latitude !== null && prev.longitude !== null
                    ? prev.locationStatus
                    : classifyErrorStatus(err.message),
                error: err.message,
              }));
              return;
            }
            if (position) {
              const acc = typeof position.coords.accuracy === 'number' ? position.coords.accuracy : null;
              setLocation({
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
                accuracy: acc,
                locationStatus: classifyPositionStatus(acc),
                loading: false,
                error: null,
                lastUpdated: new Date(),
              });
            }
          }
        );
      } catch (error: any) {
        console.error('Error starting location watch:', error);
        setLocation(prev => ({
          ...prev,
          locationStatus:
            prev.latitude !== null && prev.longitude !== null
              ? prev.locationStatus
              : classifyErrorStatus(error?.message),
          error: error?.message || 'Location watch unavailable',
        }));
      }
    };

    startWatching();

    return () => {
      if (watchId) {
        Geolocation.clearWatch({ id: watchId });
      }
    };
  }, []);

  const getGoogleMapsLink = useCallback(() => {
    if (location.latitude !== null && location.longitude !== null) {
      return `https://www.google.com/maps?q=${location.latitude},${location.longitude}`;
    }
    return null;
  }, [location.latitude, location.longitude]);

  return {
    ...location,
    getCurrentLocation,
    getGoogleMapsLink,
    hasLocation: location.latitude !== null && location.longitude !== null,
  };
};
