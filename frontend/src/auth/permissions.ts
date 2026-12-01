import { UserRole } from '../types';

export type Permission =
  | 'dashboard:view'
  | 'incidents:view'
  | 'incidents:details'
  | 'incidents:create'
  | 'incidents:verify'
  | 'incidents:manage_status'
  | 'incidents:dispatch'
  | 'incidents:update_progress'
  | 'stations:view'
  | 'stations:manage_resources'
  | 'officers:view_telemetry'
  | 'users:manage'
  | 'evidence:view'
  | 'evidence:verify'
  | 'audit:view'
  | 'admin:manage_hierarchy'
  | 'messages:send';

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  state_admin: [
    'dashboard:view',
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:verify',
    'incidents:manage_status',
    'incidents:dispatch',
    'incidents:update_progress',
    'stations:view',
    'stations:manage_resources',
    'officers:view_telemetry',
    'users:manage',
    'evidence:view',
    'evidence:verify',
    'audit:view',
    'admin:manage_hierarchy',
    'messages:send'
  ],
  dispatcher: [
    'dashboard:view',
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:verify',
    'incidents:manage_status',
    'incidents:dispatch',
    'incidents:update_progress',
    'stations:view',
    'stations:manage_resources',
    'officers:view_telemetry',
    'users:manage',
    'evidence:view',
    'evidence:verify',
    'audit:view',
    'admin:manage_hierarchy',
    'messages:send'
  ],
  city_commander: [
    'dashboard:view',
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:verify',
    'incidents:manage_status',
    'incidents:dispatch',
    'incidents:update_progress',
    'stations:view',
    'stations:manage_resources',
    'officers:view_telemetry',
    'users:manage',
    'evidence:view',
    'evidence:verify',
    'audit:view',
    'messages:send'
  ],
  city_dispatcher: [
    'dashboard:view',
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:verify',
    'incidents:manage_status',
    'incidents:dispatch',
    'incidents:update_progress',
    'stations:view',
    'stations:manage_resources',
    'officers:view_telemetry',
    'evidence:view',
    'messages:send'
  ],
  station_commander: [
    'dashboard:view',
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:verify',
    'incidents:manage_status',
    'incidents:dispatch',
    'incidents:update_progress',
    'stations:view',
    'stations:manage_resources',
    'officers:view_telemetry',
    'users:manage',
    'evidence:view',
    'messages:send'
  ],
  officer: [
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:update_progress',
    'stations:view',
    'evidence:view',
    'messages:send'
  ]
};

export function hasPermission(role: UserRole | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function isCityRole(role: UserRole | undefined | null): boolean {
  return role === 'city_commander' || role === 'city_dispatcher';
}

export function canAccessCityPortal(role: UserRole | undefined | null): boolean {
  return isCityRole(role);
}

export function getDefaultRouteForRole(role: UserRole | undefined | null): string {
  if (role === 'state_admin') return '/admin';
  if (role === 'dispatcher') return '/command';
  if (role === 'city_commander' || role === 'city_dispatcher') return '/city';
  if (role === 'station_commander') return '/station';
  return '/officer';
}
