import { ArrowLeft, Shield, Bell, MapPin, Mic, Volume2, Vibrate, Info, LogOut, RadioTower } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Switch } from '@/components/ui/switch';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import {
  getHeroBackendUrl,
  getHeroGatewayNumber,
  setHeroBackendUrlOverride,
  setHeroGatewayNumberOverride
} from '@/config/heroConfig';

const Settings = () => {
  const [settings, setSettings] = useState({
    guardianMode: true,
    accidentDetection: true,
    voiceTrigger: true,
    locationSharing: true,
    notifications: true,
    alarmSound: true,
    vibration: true,
  });
  const [gatewayPhone, setGatewayPhone] = useState(() => getHeroGatewayNumber());
  const [heroBackendUrl, setHeroBackendUrl] = useState(() => getHeroBackendUrl());

  const updateSetting = (key: keyof typeof settings) => {
    setSettings(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const settingGroups = [
    {
      title: 'Guardian Features',
      items: [
        {
          key: 'guardianMode' as const,
          icon: Shield,
          label: 'Guardian Mode',
          description: 'Enable automatic protection',
        },
        {
          key: 'accidentDetection' as const,
          icon: Vibrate,
          label: 'Accident Detection',
          description: 'Detect sudden impacts using sensors',
        },
        {
          key: 'voiceTrigger' as const,
          icon: Mic,
          label: 'Voice Trigger',
          description: 'Activate SOS with voice commands',
        },
      ],
    },
    {
      title: 'Location & Alerts',
      items: [
        {
          key: 'locationSharing' as const,
          icon: MapPin,
          label: 'Location Sharing',
          description: 'Include location in emergency alerts',
        },
        {
          key: 'notifications' as const,
          icon: Bell,
          label: 'Notifications',
          description: 'Show status notifications',
        },
      ],
    },
    {
      title: 'Emergency Response',
      items: [
        {
          key: 'alarmSound' as const,
          icon: Volume2,
          label: 'Loud Alarm',
          description: 'Play alarm during emergencies',
        },
        {
          key: 'vibration' as const,
          icon: Vibrate,
          label: 'Vibration',
          description: 'Vibrate during emergencies',
        },
      ],
    },
  ];

  return (
    <div className="flex flex-col bg-background min-h-full">
      {/* Header */}
      <header className="px-5 pt-6 pb-4 border-b border-border/10 bg-background/60 backdrop-blur-xl sticky top-0 z-50">
        <div className="flex items-center gap-4">
          <Link to="/" className="p-2 -ml-2 rounded-xl hover:bg-secondary/50 transition-colors">
            <ArrowLeft className="w-6 h-6" />
          </Link>
          <div>
            <h1 className="text-xl font-black text-foreground tracking-tight">System Settings</h1>
            <p className="text-[9px] text-muted-foreground font-extrabold uppercase tracking-widest">Configuration Center</p>
          </div>
        </div>
      </header>

      <main className="px-4 space-y-6">
        {settingGroups.map((group) => (
          <div key={group.title}>
            <h2 className="text-sm font-semibold text-muted-foreground mb-3 px-1">
              {group.title}
            </h2>
            <div className="glass-card rounded-2xl divide-y divide-border">
              {group.items.map(({ key, icon: Icon, label, description }) => (
                <div
                  key={key}
                  className="flex items-center justify-between p-4"
                >
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 rounded-xl bg-secondary flex items-center justify-center">
                      <Icon className="w-5 h-5 text-foreground" />
                    </div>
                    <div>
                      <p className="font-medium text-foreground">{label}</p>
                      <p className="text-xs text-muted-foreground">{description}</p>
                    </div>
                  </div>
                  <Switch
                    checked={settings[key]}
                    onCheckedChange={() => updateSetting(key)}
                  />
                </div>
              ))}
            </div>
          </div>
        ))}

        {/* HERO Command Relay Settings */}
        <div>
          <h2 className="text-sm font-semibold text-muted-foreground mb-3 px-1">
            HERO Disaster SOS Relay
          </h2>
          <div className="glass-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-secondary flex items-center justify-center">
                <RadioTower className="w-5 h-5 text-foreground" />
              </div>
              <div>
                <p className="font-medium text-foreground text-sm">30s Continuous Telemetry Routing</p>
                <p className="text-xs text-muted-foreground">Used for offline SMS updates (gateway only) and direct online SOS pings</p>
              </div>
            </div>
            <div className="space-y-2">
              <label className="block text-xs font-medium text-muted-foreground">HERO Gateway SIM Number</label>
              <input
                type="tel"
                value={gatewayPhone}
                onChange={e => setGatewayPhone(e.target.value)}
                placeholder="+919704915150"
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-sm text-foreground"
              />
            </div>
            <div className="space-y-2">
              <label className="block text-xs font-medium text-muted-foreground">HERO Command API URL (when online)</label>
              <input
                type="url"
                value={heroBackendUrl}
                onChange={e => setHeroBackendUrl(e.target.value)}
                placeholder="http://localhost:5001"
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-sm text-foreground"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setHeroGatewayNumberOverride(gatewayPhone);
                setHeroBackendUrlOverride(heroBackendUrl);
                toast.success('HERO relay settings saved');
              }}
              className="w-full py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-bold uppercase tracking-wider cursor-pointer"
            >
              Save HERO Relay Config
            </button>
          </div>
        </div>

        {/* App info */}
        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 rounded-xl bg-secondary flex items-center justify-center">
              <Info className="w-5 h-5 text-foreground" />
            </div>
            <div>
              <p className="font-medium text-foreground">Guardian Mode</p>
              <p className="text-xs text-muted-foreground">Version 1.0.0 • Made for India</p>
            </div>
          </div>
        </div>

        {/* Permissions note */}
        <div className="text-center py-4">
          <p className="text-xs text-muted-foreground">
            Some features require device permissions to work properly.
            <br />
            Please ensure all permissions are granted.
          </p>
        </div>

        {/* Logout Button */}
        <div className="px-1 pt-4 pb-8">
          <button
            onClick={async () => {
              try {
                await supabase.auth.signOut().catch(() => {});
                localStorage.removeItem('guardian_user');
                localStorage.removeItem('guardian_onboarded');
                toast.success('Logged out successfully');
                window.location.href = '/';
              } catch (error: unknown) {
                toast.error(error instanceof Error ? error.message : 'Failed to log out');
              }
            }}
            className="w-full flex items-center justify-center gap-3 px-6 py-4 rounded-2xl bg-destructive/10 text-destructive hover:bg-destructive/20 transition-all font-bold group"
          >
            <LogOut className="w-5 h-5 group-active:scale-90 transition-transform" />
            Sign Out of Safe walk
          </button>
        </div>
      </main>
    </div>
  );
};

export default Settings;
