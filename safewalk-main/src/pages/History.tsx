import { useEffect, useState } from 'react';
import { ArrowLeft, Clock, MapPin, CheckCircle, XCircle, AlertTriangle, Car, Mic, Siren, Play, Pause, FileText, ChevronDown, ChevronUp, Trash2, ShieldAlert, Video, Volume2, X, User, Globe } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import type { EmergencyTrigger, EmergencyEvent } from '@/types/emergency';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { toast } from 'sonner';

const triggerLabels = {
  accident: { label: 'Accident Detected', icon: Car },
  voice: { label: 'Voice Trigger', icon: Mic },
  manual: { label: 'Manual SOS', icon: Siren },
};

const statusConfig = {
  sent: { label: 'Sent', color: 'text-accent', icon: CheckCircle },
  cancelled: { label: 'Cancelled', color: 'text-muted-foreground', icon: XCircle },
  pending: { label: 'Pending', color: 'text-warning', icon: Clock },
  failed: { label: 'Failed', color: 'text-primary', icon: AlertTriangle },
};

const History = () => {
  const [events, setEvents] = useState<EmergencyEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [audioObject, setAudioObject] = useState<HTMLAudioElement | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [remoteLoadError, setRemoteLoadError] = useState<string | null>(null);
  const [activeVideoModal, setActiveVideoModal] = useState<{
    backUrl?: string;
    frontUrl?: string;
    mode?: string;
  } | null>(null);
  const [activeCamTab, setActiveCamTab] = useState<'front' | 'back'>('front');

  const openDualVideo = (videoPaths?: { front?: string; back?: string; mode?: string }) => {
    if (!videoPaths?.back && !videoPaths?.front) {
      toast.error('No dual video evidence saved for this event');
      return;
    }
    const frontUrl = videoPaths.front ? `${Capacitor.convertFileSrc(videoPaths.front)}#t=0.1` : undefined;
    const backUrl = videoPaths.back ? `${Capacitor.convertFileSrc(videoPaths.back)}#t=0.1` : undefined;
    setActiveCamTab(frontUrl ? 'front' : 'back');
    setActiveVideoModal({
      backUrl,
      frontUrl,
      mode: videoPaths.mode,
    });
  };

  const deleteEvent = (id: string) => {
    const updated = events.filter(e => e.id !== id);
    setEvents(updated);
    localStorage.setItem('guardian_sos_history', JSON.stringify(updated));
    toast.success('Incident log removed');
  };

  const executeClearAll = () => {
    setEvents([]);
    localStorage.removeItem('guardian_sos_history');
    setConfirmClearAll(false);
    toast.success('Security archive cleared');
  };

  const playRecording = async (id: string, path: string) => {
    try {
      if (playingId === id && audioObject) {
        audioObject.pause();
        setPlayingId(null);
        return;
      }

      if (audioObject) {
        audioObject.pause();
      }

      const fileName = path.split('/').pop() || '';
      const file = await Filesystem.readFile({
        path: fileName,
        directory: Directory.Data,
      });

      if (!file.data) throw new Error('EMPTY_FILE');

      const byteCharacters = atob(file.data as string);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const byteArray = new Uint8Array(byteNumbers);
      const blob = new Blob([byteArray], { type: 'audio/wav' });
      const blobUrl = URL.createObjectURL(blob);

      const audio = new Audio(blobUrl);
      setAudioObject(audio);
      setPlayingId(id);

      audio.onplay = () => toast.success('Playing audio evidence...');
      audio.onended = () => {
        setPlayingId(null);
        URL.revokeObjectURL(blobUrl);
      };
      audio.onerror = (e) => {
        console.error('Audio object error:', e);
        toast.error('Codec error during playback');
        setPlayingId(null);
      };

      await audio.play();
    } catch (e: any) {
      console.error('Playback failed:', e);
      toast.error(`Evidence playback failed: ${e.message || 'Unknown error'}`);
      setPlayingId(null);
    }
  };

  useEffect(() => {
    const fetchHistory = async () => {
      try {
        setLoading(true);
        // 1. Fetch from Supabase
        const { data: { user } } = await supabase.auth.getUser();
        let remoteEvents: any[] = [];
        if (user) {
          const { data, error } = await supabase
            .from('alerts')
            .select('*')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false });

          if (!error && data) {
            remoteEvents = data.map(e => ({
              id: e.id,
              trigger: (e.trigger_type as EmergencyTrigger) || 'manual',
              timestamp: e.created_at,
              status: (e.status as any) || 'sent',
              latitude: e.latitude,
              longitude: e.longitude,
              message: e.message || '',
              offlineQueued: false,
            }));
          }
        }

        // 2. Fetch from Local Storage
        const localHistory: EmergencyEvent[] = JSON.parse(localStorage.getItem('guardian_sos_history') || '[]');

        // 3. Merge and De-duplicate (Prioritize local for detailed data like recordings)
        const merged = [...localHistory];
        remoteEvents.forEach(re => {
          if (!merged.find(me => me.id === re.id)) {
            merged.push(re);
          }
        });

        // Sort by timestamp
        merged.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

        setEvents(merged);
        setRemoteLoadError(null);
      } catch (err) {
        console.error('Error fetching history:', err);
        setRemoteLoadError('Cloud archive unreachable; displaying locally cached SOS history.');
      } finally {
        setLoading(false);
      }
    };

    fetchHistory();
  }, []);

  return (
    <div className="flex flex-col bg-background min-h-full">
      {/* Header */}
      <header className="px-5 pt-6 pb-4 border-b border-border/10 bg-background/60 backdrop-blur-xl sticky top-0 z-50">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link to="/" aria-label="Back to SafeWalk Home" className="p-2 -ml-2 rounded-xl hover:bg-secondary/50 transition-colors">
              <ArrowLeft className="w-6 h-6" />
            </Link>
            <div>
              <h1 className="text-xl font-black text-foreground tracking-tight">SOS History</h1>
              <p className="text-[9px] text-muted-foreground font-extrabold uppercase tracking-widest">Security Archive</p>
            </div>
          </div>
          {events.length > 0 && (
            <button
              type="button"
              aria-label="Clear all local security logs"
              onClick={() => setConfirmClearAll(prev => !prev)}
              className="p-3 rounded-2xl bg-destructive/10 text-destructive hover:bg-destructive/20 transition-all active:scale-90"
            >
              <Trash2 className="w-5 h-5" />
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 space-y-6 px-5 py-6">
        {confirmClearAll && (
          <div role="alertdialog" aria-label="Confirm archive deletion" className="rounded-2xl border border-destructive/40 bg-destructive/10 p-4 space-y-3">
            <p className="text-xs font-bold text-foreground">
              Permanently clear all locally saved SOS history logs?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={executeClearAll}
                className="flex-1 py-2 rounded-xl bg-destructive text-destructive-foreground text-xs font-black uppercase tracking-wider"
              >
                Confirm Clear All
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="flex-1 py-2 rounded-xl bg-secondary text-secondary-foreground text-xs font-bold"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        {remoteLoadError && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-medium text-amber-200">
            {remoteLoadError}
          </div>
        )}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <div className="w-12 h-12 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
            <p className="text-xs font-black text-muted-foreground uppercase tracking-widest">Accessing Logs...</p>
          </div>
        ) : (
          <div className="space-y-4 pb-24">
            {events.map((event) => {
              const trigger = triggerLabels[event.trigger] || triggerLabels.manual;
              const status = statusConfig[event.status] || statusConfig.sent;
              const StatusIcon = status.icon;
              const TriggerIcon = trigger.icon;
              const isExpanded = expandedId === event.id;

              return (
                <div key={event.id} className="glass-card rounded-[2.2rem] p-5 border border-white/5 shadow-premium group transition-all duration-300">
                  <div className="flex items-start justify-between mb-4">
                    <div className="flex items-center gap-4">
                      <div className="w-14 h-14 rounded-2xl bg-secondary/50 flex items-center justify-center border border-white/5 group-hover:bg-primary/10 transition-colors duration-500">
                        <TriggerIcon className="w-7 h-7 text-foreground group-hover:text-primary transition-colors" />
                      </div>
                      <div>
                        <h3 className="text-base font-black text-foreground tracking-tight leading-none mb-1.5">{trigger.label}</h3>
                        <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest opacity-60">
                          {new Date(event.timestamp).toLocaleDateString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}
                          <span className="mx-2">•</span>
                          {new Date(event.timestamp).toLocaleTimeString('en-IN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      </div>
                    </div>
                    <div className={`px-3 py-1.5 rounded-xl border flex items-center gap-1.5 ${status.color.replace('text-', 'bg-').replace('text-', 'border-')}/10 border-${status.color.split('-')[1]}/20`}>
                      <StatusIcon className={`w-3.5 h-3.5 ${status.color}`} />
                      <span className={`text-[10px] font-black uppercase tracking-tighter ${status.color}`}>{status.label}</span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center gap-3 p-3.5 bg-muted/20 rounded-2xl border border-white/5">
                      <div className="w-8 h-8 rounded-lg bg-background/50 flex items-center justify-center border border-white/5">
                        <MapPin className="w-4 h-4 text-muted-foreground" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[9px] font-black text-muted-foreground uppercase tracking-widest leading-none mb-1">Incident Location</p>
                        <p className="text-xs font-bold text-foreground truncate">
                          {event.latitude && event.longitude ? `${event.latitude.toFixed(4)}, ${event.longitude.toFixed(4)}` : 'Unknown'}
                        </p>
                      </div>
                    </div>

                    {/* Quick Access Actions */}
                    <div className="space-y-2">
                      {(event.recordingPath || event.videoPaths?.back || event.videoPaths?.front) && (
                        <div className="grid grid-cols-2 gap-2">
                          {event.recordingPath && (
                            <button
                              type="button"
                              onClick={() => playRecording(event.id, event.recordingPath!)}
                              className={`flex items-center justify-center gap-1.5 py-2.5 px-3 border rounded-2xl transition-all ${
                                playingId === event.id
                                  ? 'bg-primary text-white border-primary shadow-glow-red'
                                  : 'bg-primary/10 hover:bg-primary/20 border-primary/20 text-primary'
                              }`}
                            >
                              {playingId === event.id ? (
                                <>
                                  <Pause className="w-3.5 h-3.5 fill-white shrink-0" />
                                  <span className="text-[10px] font-black uppercase tracking-wider">Pause</span>
                                </>
                              ) : (
                                <>
                                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                                  <span className="text-[10px] font-black uppercase tracking-wider">
                                    Audio ({event.audioDurationSec || 10}s)
                                  </span>
                                </>
                              )}
                            </button>
                          )}
                          {(event.videoPaths?.back || event.videoPaths?.front) && (
                            <button
                              type="button"
                              onClick={() => openDualVideo(event.videoPaths)}
                              className="flex items-center justify-center gap-1.5 py-2.5 px-3 bg-primary/10 hover:bg-primary/20 border border-primary/20 text-primary rounded-2xl transition-all"
                            >
                              <Video className="w-3.5 h-3.5 shrink-0" />
                              <span className="text-[10px] font-black uppercase tracking-wider">
                                Dual Video (10s)
                              </span>
                            </button>
                          )}
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : event.id)}
                          className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-secondary/50 hover:bg-secondary border border-white/5 rounded-2xl transition-all"
                        >
                          <FileText className="w-4 h-4 text-foreground" />
                          <span className="text-[10px] font-black uppercase tracking-widest text-foreground">Logs</span>
                          {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete log ${event.id}`}
                          onClick={() => deleteEvent(event.id)}
                          className="w-11 h-10 flex items-center justify-center bg-destructive/10 hover:bg-destructive/20 text-destructive border border-destructive/10 rounded-2xl transition-all shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Collapsible Logs Section */}
                    {isExpanded && (
                      <div className="pt-2 animate-in slide-in-from-top-2 duration-300">
                        <div className="bg-background/40 rounded-2xl p-4 border border-white/5">
                          <p className="text-[9px] font-black text-muted-foreground uppercase tracking-widest mb-4">Chronological Event Log</p>
                          <div className="space-y-4">
                            {event.logEntries?.map((entry, idx) => (
                              <div key={idx} className="relative pl-6 border-l border-primary/20 pb-2">
                                <div className="absolute left-[-5px] top-0 w-2 h-2 rounded-full bg-primary" />
                                <p className="text-[10px] font-black text-foreground mb-1">
                                  {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                                </p>
                                <p className="text-xs text-muted-foreground leading-relaxed">
                                  {entry.event}
                                </p>
                              </div>
                            ))}
                            {!event.logEntries && (
                              <p className="text-xs text-muted-foreground italic text-center py-4">Detailed logs unavailable for this legacy event.</p>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {events.length === 0 && (
              <div className="text-center py-20 px-8">
                <div className="w-24 h-24 rounded-[2.5rem] bg-muted/30 flex items-center justify-center mx-auto mb-6 border-2 border-dashed border-muted-foreground/20">
                  <Clock className="w-10 h-10 text-muted-foreground/30" />
                </div>
                <h3 className="text-lg font-black text-foreground mb-2 italic">Archive Empty</h3>
                <p className="text-xs text-muted-foreground font-bold uppercase tracking-widest leading-relaxed opacity-60">
                  No security incidents or SOS logs have been recorded yet.
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {activeVideoModal && (() => {
        const currentUrl = activeCamTab === 'front' ? activeVideoModal.frontUrl : activeVideoModal.backUrl;
        return (
          <div className="fixed inset-0 z-[200] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white text-slate-900 rounded-3xl p-4 space-y-4 shadow-2xl border border-slate-200">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                    <Video className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-900 leading-tight">
                      Incident Video Evidence
                    </h3>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {activeCamTab === 'front' ? 'FRONT ANGLE (USER/FACE)' : 'BACK ANGLE (SURROUNDINGS)'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close video player"
                  onClick={() => setActiveVideoModal(null)}
                  className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100">
                <button
                  type="button"
                  disabled={!activeVideoModal.frontUrl}
                  onClick={() => setActiveCamTab('front')}
                  className={`py-2 px-2 rounded-xl text-[11px] font-black uppercase flex items-center justify-center gap-1.5 transition ${
                    activeCamTab === 'front'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 disabled:opacity-40'
                  }`}
                >
                  <User className="w-3.5 h-3.5 text-blue-600" />
                  Front Camera {activeVideoModal.frontUrl ? '✓' : ''}
                </button>
                <button
                  type="button"
                  disabled={!activeVideoModal.backUrl}
                  onClick={() => setActiveCamTab('back')}
                  className={`py-2 px-2 rounded-xl text-[11px] font-black uppercase flex items-center justify-center gap-1.5 transition ${
                    activeCamTab === 'back'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 disabled:opacity-40'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5 text-sky-600" />
                  Back Camera {activeVideoModal.backUrl ? '✓' : ''}
                </button>
              </div>

              <div className="rounded-2xl overflow-hidden bg-black">
                {currentUrl ? (
                  <video
                    key={currentUrl}
                    src={currentUrl}
                    controls
                    autoPlay
                    playsInline
                    preload="metadata"
                    className="w-full max-h-72 object-contain"
                  />
                ) : (
                  <div className="py-16 text-center text-xs text-slate-400">
                    Camera clip unavailable
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] font-semibold text-slate-400">
                  Stored on device ({activeVideoModal.mode || 'local'})
                </span>
                <button
                  type="button"
                  onClick={() => setActiveVideoModal(null)}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                >
                  Close Video
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

export default History;
