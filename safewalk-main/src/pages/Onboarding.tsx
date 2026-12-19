import { useState } from 'react';
import { Shield, ArrowRight, Phone, Users, MapPin, Mic, Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { Geolocation } from '@capacitor/geolocation';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { VoiceRecorder } from 'capacitor-voice-recorder';
import SosSms from '@/plugins/SosSmsPlugin';

type Step = 'welcome' | 'phone' | 'permissions' | 'complete';

interface OnboardingProps {
  onComplete: () => void;
}

import { supabase, isSupabaseConfigured } from '@/lib/supabase';

const DEMO_OTP_CODE = '123456';

const normalizePhoneNumber = (rawPhone: string): string => {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) {
    return digits.slice(-10);
  }
  return digits;
};

const Onboarding = ({ onComplete }: OnboardingProps) => {
  const [step, setStep] = useState<Step>('welcome');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [showOtp, setShowOtp] = useState(false);
  const [name, setName] = useState('');

  const handleSendOtp = async () => {
    const cleanDigits = normalizePhoneNumber(phone);
    if (cleanDigits.length < 10) {
      toast.error('Please enter a valid 10-digit phone number');
      return;
    }

    const formattedPhone = `+91${cleanDigits}`;

    if (isSupabaseConfigured) {
      try {
        const { error } = await supabase.auth.signInWithOtp({
          phone: formattedPhone,
        });
        if (!error) {
          setShowOtp(true);
          toast.success('OTP sent to your phone');
          return;
        }
        console.warn('Supabase OTP unavailable, falling back to local OTP:', error.message);
      } catch (err) {
        console.warn('Supabase OTP request failed, falling back to local OTP:', err);
      }
    }

    // Local / offline hackathon OTP mode: accept number and use OTP 123456
    setShowOtp(true);
    toast.success(`OTP ready for ${formattedPhone} (use 123456)`);
  };

  const handleVerifyOtp = async () => {
    const cleanOtp = otp.replace(/\s+/g, '').trim();
    const cleanDigits = normalizePhoneNumber(phone);
    const trimmedName = name.trim();

    if (cleanOtp.length < 6) {
      toast.error('Please enter the 6-digit OTP');
      return;
    }
    if (!trimmedName) {
      toast.error('Please enter your name');
      return;
    }

    const formattedPhone = `+91${cleanDigits}`;

    if (cleanOtp === DEMO_OTP_CODE) {
      localStorage.setItem(
        'guardian_user',
        JSON.stringify({ phone: formattedPhone, name: trimmedName, id: `local-${cleanDigits}` })
      );
      setStep('permissions');
      toast.success('Verified successfully');
      return;
    }

    if (isSupabaseConfigured) {
      const { data, error } = await supabase.auth.verifyOtp({
        phone: formattedPhone,
        token: cleanOtp,
        type: 'sms',
      });

      if (!error) {
        localStorage.setItem(
          'guardian_user',
          JSON.stringify({ phone: formattedPhone, name: trimmedName, id: data.user?.id || `local-${cleanDigits}` })
        );
        setStep('permissions');
        toast.success('Verified successfully');
        return;
      }
      toast.error('Invalid OTP: ' + error.message);
      return;
    }

    toast.error('Invalid OTP. Please enter 123456.');
  };

  const handleRequestPermissions = async () => {
    const permissionResults: string[] = [];

    // 1. Request Location
    try {
      const locPerm = await Geolocation.requestPermissions();
      permissionResults.push(`Location: ${locPerm.location}`);
    } catch (e) {
      permissionResults.push('Location: failed');
    }

    // 2. Request Microphone (via VoiceRecorder)
    try {
      const micPerm = await VoiceRecorder.requestAudioRecordingPermission();
      permissionResults.push(`Microphone: ${micPerm.value ? 'granted' : 'denied'}`);
    } catch (e) {
      permissionResults.push('Microphone: failed');
    }

    // 3. Request Speech Recognition
    try {
      const speechPerm = await SpeechRecognition.requestPermissions();
      permissionResults.push(`Speech: ${speechPerm.speechRecognition}`);
    } catch (e) {
      permissionResults.push('Speech: failed');
    }

    // 4. Request SMS - CRITICAL for SOS
    try {
      const smsPerm = await SosSms.requestPermissions();
      const isGranted = smsPerm.sms === 'granted' && smsPerm.phone === 'granted' && smsPerm.notifications === 'granted';
      permissionResults.push(`SMS System: ${isGranted ? 'granted ✓' : 'partial/denied ✗'}`);
      if (!isGranted) {
        toast.error('All SMS & Phone permissions are required for reliable SOS alerts.');
      }
    } catch (e) {
      permissionResults.push('SMS: error');
      console.error('SMS permission error:', e);
    }

    // 5. Request Notifications
    try {
      if ('Notification' in window) {
        const notifPerm = await Notification.requestPermission();
        permissionResults.push(`Notifications: ${notifPerm}`);
      }
    } catch (e) {
      permissionResults.push('Notifications: failed');
    }

    console.log('Permission Results:', permissionResults);
    toast.success('Permissions configured!');
    setStep('complete');
  };

  const handleComplete = () => {
    onComplete();
  };

  const features = [
    { icon: Shield, label: 'Automatic Accident Detection' },
    { icon: Mic, label: 'Voice-Activated SOS' },
    { icon: MapPin, label: 'Live Location Sharing' },
    { icon: Bell, label: 'Instant SMS & WhatsApp Alerts' },
  ];

  const permissions = [
    { icon: MapPin, label: 'Location', description: 'To share your location during emergencies' },
    { icon: Mic, label: 'Microphone & Speech', description: 'For voice-activated emergency triggers' },
    { icon: Bell, label: 'Notifications', description: 'To alert you about emergency status' },
    { icon: Phone, label: 'Direct SMS', description: 'To send automatic alerts to your contacts' },
  ];

  return (
    <div className="min-h-screen bg-background safe-area-inset flex flex-col">
      {/* Welcome Step */}
      {step === 'welcome' && (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-28 h-28 rounded-3xl bg-primary/10 flex items-center justify-center mb-8 border border-primary/20 overflow-hidden shadow-glow-red/20 shadow-2xl scale-110">
            <img src="/logo.png" alt="Safe Walk" className="w-full h-full object-cover" />
          </div>

          <h1 className="text-4xl font-black text-foreground mb-2 uppercase tracking-tight">Safe <span className="text-primary italic">Walk</span></h1>
          <p className="text-muted-foreground font-medium mb-10 text-lg">Your elite personal safety companion</p>

          <div className="space-y-4 w-full max-w-sm mb-12">
            {features.map(({ icon: Icon, label }) => (
              <div key={label} className="flex items-center gap-4 glass-card rounded-xl p-4">
                <div className="w-10 h-10 rounded-lg bg-primary/20 flex items-center justify-center">
                  <Icon className="w-5 h-5 text-primary" />
                </div>
                <span className="text-sm font-medium text-foreground">{label}</span>
              </div>
            ))}
          </div>

          <Button
            onClick={() => setStep('phone')}
            size="lg"
            className="w-full max-w-sm h-16 text-lg font-black uppercase tracking-widest bg-primary hover:bg-primary/90 shadow-glow-red active:scale-95 transition-all"
          >
            Initiate Setup
            <ArrowRight className="w-6 h-6 ml-3" />
          </Button>
        </div>
      )}

      {/* Phone Step */}
      {step === 'phone' && (
        <div className="flex-1 flex flex-col p-6">
          <div className="mb-8">
            <h1 className="text-2xl font-bold text-foreground mb-2">Create Your Account</h1>
            <p className="text-muted-foreground">Enter your phone number to get started</p>
          </div>

          <div className="space-y-6 flex-1">
            <div>
              <Label htmlFor="name">Your Name</Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter your name"
                className="mt-2 h-12"
              />
            </div>

            <div>
              <Label htmlFor="phone">Phone Number</Label>
              <div className="flex gap-2 mt-2">
                <Input
                  value="+91"
                  disabled
                  className="w-16 h-12 text-center"
                />
                <Input
                  id="phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="98765 43210"
                  className="flex-1 h-12"
                  maxLength={10}
                />
              </div>
            </div>

            {!showOtp ? (
              <Button onClick={handleSendOtp} className="w-full h-12">
                Send OTP
              </Button>
            ) : (
              <>
                <div>
                  <Label htmlFor="otp">Enter OTP</Label>
                  <Input
                    id="otp"
                    type="text"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder="Enter 6-digit OTP"
                    className="mt-2 h-12 text-center text-2xl tracking-widest"
                    maxLength={6}
                  />
                  <p className="text-xs text-muted-foreground mt-2 text-center">
                    Please enter the 6-digit code sent to your phone (demo OTP: 123456)
                  </p>
                </div>
                <Button onClick={handleVerifyOtp} className="w-full h-12">
                  Verify & Continue
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Permissions Step */}
      {step === 'permissions' && (
        <div className="flex-1 flex flex-col p-6">
          <div className="mb-8">
            <h1 className="text-2xl font-bold text-foreground mb-2">Enable Permissions</h1>
            <p className="text-muted-foreground">
              Guardian Mode needs these permissions to protect you
            </p>
          </div>

          <div className="space-y-4 flex-1">
            {permissions.map(({ icon: Icon, label, description }) => (
              <div key={label} className="glass-card rounded-2xl p-4 flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl bg-primary/20 flex items-center justify-center">
                  <Icon className="w-6 h-6 text-primary" />
                </div>
                <div>
                  <h3 className="font-medium text-foreground">{label}</h3>
                  <p className="text-sm text-muted-foreground">{description}</p>
                </div>
              </div>
            ))}
          </div>

          <Button onClick={handleRequestPermissions} className="w-full h-14 text-lg">
            Enable Permissions
            <ArrowRight className="w-5 h-5 ml-2" />
          </Button>
        </div>
      )}

      {/* Complete Step */}
      {step === 'complete' && (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-24 h-24 rounded-full bg-accent/20 flex items-center justify-center mb-6">
            <Shield className="w-12 h-12 text-accent" />
          </div>

          <h1 className="text-3xl font-bold text-foreground mb-2">You're Protected!</h1>
          <p className="text-muted-foreground mb-4">Welcome, {name}</p>
          <p className="text-sm text-muted-foreground mb-8 max-w-xs">
            Guardian Mode is now active. Add your emergency contacts to complete setup.
          </p>

          <Button onClick={handleComplete} size="lg" className="w-full max-w-sm h-14 text-lg">
            Go to Dashboard
            <ArrowRight className="w-5 h-5 ml-2" />
          </Button>
        </div>
      )}
    </div>
  );
};

export default Onboarding;
