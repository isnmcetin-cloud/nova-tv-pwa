import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Airplay,
  ChevronLeft,
  ChevronRight,
  ListVideo,
  Maximize2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import type {
  AspectRatioMode,
  AudioTrackOption,
  DeviceCapabilities,
  EpgProgram,
  LiveChannel,
  NextEpisodeCandidate,
  PlayableMedia,
  PlaybackTelemetry,
  PlayerVisualSettings,
  SubtitleTrackOption
} from '../types/iptv';
import { formatTimeHM, getChannelEpgStatus } from '../services/epg';
import { playerController } from '../services/playerController';
import { DEFAULT_VISUAL_SETTINGS } from '../services/storage';

interface VideoPlayerModalProps {
  media: PlayableMedia;
  channels: LiveChannel[];
  epg: Record<string, EpgProgram[]>;
  visualSettings: PlayerVisualSettings;
  capabilities: DeviceCapabilities;
  onVisualSettingsChange: (next: PlayerVisualSettings) => void;
  onSwitchChannel: (channel: LiveChannel) => void;
  onPlayNextEpisode?: (next: NextEpisodeCandidate) => void;
  onSaveProgress: (positionSec: number, durationSec: number) => void;
  onClose: () => void;
}

const ASPECT_OPTIONS: Array<{ id: AspectRatioMode; label: string }> = [
  { id: 'auto', label: 'Otomatik' },
  { id: '16:9', label: '16:9' },
  { id: '4:3', label: '4:3' },
  { id: '21:9', label: '21:9' },
  { id: 'zoom', label: 'Yakınlaştır' },
  { id: 'fill', label: 'Ekranı Doldur' }
];

function getAspectClass(mode: AspectRatioMode): string {
  switch (mode) {
    case '16:9':
      return 'ratio-16-9';
    case '4:3':
      return 'ratio-4-3';
    case '21:9':
      return 'ratio-21-9';
    case 'zoom':
      return 'ratio-zoom';
    case 'fill':
      return 'ratio-fill';
    default:
      return 'ratio-auto';
  }
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  media,
  channels,
  epg,
  visualSettings,
  capabilities,
  onVisualSettingsChange,
  onSwitchChannel,
  onPlayNextEpisode,
  onSaveProgress,
  onClose
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedSecRef = useRef<number>(0);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [drawer, setDrawer] = useState<'none' | 'settings' | 'channels'>('none');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [audioTracks, setAudioTracks] = useState<AudioTrackOption[]>([]);
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrackOption[]>([]);
  const [telemetry, setTelemetry] = useState<PlaybackTelemetry>({
    engine: 'Hazır',
    width: 0,
    height: 0,
    fps: null,
    qualityLabel: 'Hazırlanıyor',
    sessionId: 0,
    reconnecting: null
  });

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(() => {
    clearHideTimer();
    if (!isPlaying || drawer !== 'none') return;
    hideTimerRef.current = setTimeout(() => {
      setControlsVisible(false);
    }, 4000);
  }, [clearHideTimer, isPlaying, drawer]);

  useEffect(() => {
    if (controlsVisible) {
      scheduleAutoHide();
    }
    return clearHideTimer;
  }, [controlsVisible, isPlaying, drawer, scheduleAutoHide, clearHideTimer]);

  // Attach single active playback session whenever media changes; <video> node stays mounted across drawer toggles
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    setErrorMsg(null);
    setControlsVisible(true);
    lastSavedSecRef.current = 0;

    playerController.attachStream(
      video,
      media.streamUrl,
      {
        title: media.title,
        subtitle: media.subtitle,
        accentColor: media.accentColor,
        isLive: media.kind === 'live'
      },
      {
        onTelemetry: (t) => setTelemetry(t),
        onTracksChanged: (aud, sub) => {
          setAudioTracks(aud);
          setSubtitleTracks(sub);
        },
        onError: (msg) => setErrorMsg(msg)
      }
    );

    setIsMuted(video.muted);

    if (media.kind !== 'live' && media.startPositionSec && media.startPositionSec > 5) {
      const seekOnce = () => {
        if (Number.isFinite(video.duration) && video.duration > media.startPositionSec!) {
          video.currentTime = media.startPositionSec!;
        } else if (media.streamUrl.startsWith('demo://')) {
          setCurrentTime(media.startPositionSec!);
        }
      };
      video.addEventListener('loadedmetadata', seekOnce, { once: true });
    }

    return () => {
      if (media.kind !== 'live' && video.currentTime > 3) {
        onSaveProgress(video.currentTime, Number.isFinite(video.duration) ? video.duration : 0);
      }
      playerController.teardown();
    };
  }, [media, onSaveProgress]);

  // Tapping anywhere on `.player-stage` reliably toggles or restores hidden controls!
  const handleStageTap = () => {
    if (drawer !== 'none') {
      setDrawer('none');
      return;
    }
    setControlsVisible((prev) => !prev);
  };

  const togglePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => undefined);
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
      if (media.kind !== 'live' && video.currentTime > 3) {
        onSaveProgress(video.currentTime, Number.isFinite(video.duration) ? video.duration : 0);
      }
    }
    scheduleAutoHide();
  };

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
    scheduleAutoHide();
  };

  const seekBy = (delta: number, e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + delta));
    scheduleAutoHide();
  };

  const currentChannelIdx =
    media.kind === 'live' ? channels.findIndex((c) => c.id === media.id) : -1;

  const zapChannel = (step: -1 | 1, e: React.MouseEvent) => {
    e.stopPropagation();
    if (channels.length === 0 || currentChannelIdx < 0) return;
    const nextIdx = (currentChannelIdx + step + channels.length) % channels.length;
    onSwitchChannel(channels[nextIdx]);
    setControlsVisible(true);
  };

  const toggleBrowserFullscreen = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!capabilities.fullscreenApiSupported) return;
    if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
      containerRef.current.requestFullscreen().catch(() => undefined);
    } else if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => undefined);
    }
  };

  const epgInfo = media.kind === 'live' ? getChannelEpgStatus(epg[media.id]) : null;
  const videoFilter = `brightness(${visualSettings.brightness}%) contrast(${visualSettings.contrast}%) saturate(${visualSettings.saturation}%)`;
  const hasRealAudioSwitch = audioTracks.filter((t) => t.isRealTrack).length > 1;
  const hasRealSubtitles = subtitleTracks.some((t) => t.id >= 0 && t.isRealTrack);

  return (
    <div ref={containerRef} className="player-overlay" role="dialog" aria-label="NOVA TV Oynatıcı">
      <div className="player-stage" onClick={handleStageTap}>
        <video
          ref={videoRef}
          className={`player-video ${getAspectClass(visualSettings.aspectRatio)}`}
          style={{ filter: videoFilter }}
          playsInline
          autoPlay
          controls={false}
          x-webkit-airplay="allow"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            const ct = v.currentTime || 0;
            const dur = Number.isFinite(v.duration) ? v.duration : 0;
            setCurrentTime(ct);
            if (dur > 0) setDuration(dur);
            // Save real progress every 5 seconds
            if (media.kind !== 'live' && Math.abs(ct - lastSavedSecRef.current) >= 5) {
              lastSavedSecRef.current = ct;
              onSaveProgress(ct, dur);
            }
          }}
          onEnded={() => {
            if (media.kind !== 'live') {
              onSaveProgress(duration, duration);
            }
            // Automatic transition to next episode!
            if (media.kind === 'episode' && media.nextEpisode && onPlayNextEpisode) {
              onPlayNextEpisode(media.nextEpisode);
            }
          }}
        />

        {/* Bounded Live Reconnect Indicator */}
        {telemetry.reconnecting && !errorMsg && (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              top: 'calc(76px + var(--safe-top))',
              padding: '10px 16px',
              borderRadius: 999,
              background: 'rgba(12, 20, 30, 0.92)',
              border: '1px solid var(--border-strong)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: '0.82rem',
              zIndex: 112
            }}
          >
            <RefreshCw size={15} color="var(--accent)" />
            <span>
              Bağlantı kesildi — Yeniden bağlanılıyor ({telemetry.reconnecting.attempt}/
              {telemetry.reconnecting.maxAttempts})...
            </span>
            <button
              type="button"
              className="btn-ghost"
              style={{ minHeight: 28, padding: '0 9px', fontSize: '0.75rem' }}
              onClick={() => {
                playerController.cancelReconnect();
                setErrorMsg('Yeniden bağlanma kullanıcı tarafından durduruldu.');
              }}
            >
              İptal
            </button>
          </div>
        )}

        {errorMsg && (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              maxWidth: '420px',
              padding: '18px 20px',
              borderRadius: '18px',
              background: 'rgba(14, 21, 32, 0.95)',
              border: '1px solid rgba(244, 63, 94, 0.45)',
              textAlign: 'center',
              zIndex: 115
            }}
          >
            <strong style={{ display: 'block', marginBottom: 6 }}>Yayın Başlatılamadı</strong>
            <p style={{ margin: '0 0 14px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              {errorMsg}
            </p>
            <button type="button" className="btn-primary" onClick={onClose}>
              Kapat
            </button>
          </div>
        )}

        {/* Custom HUD Overlay */}
        <div className={`player-hud${controlsVisible ? '' : ' hidden'}`}>
          {/* Top Bar */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <button type="button" className="btn-ghost" onClick={onClose} aria-label="Oynatıcıyı kapat">
                <X size={18} />
              </button>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.98rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {media.title}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 3 }}>
                  {media.kind === 'live' && <span className="badge live">CANLI</span>}
                  <span className="badge accent">
                    {telemetry.width > 0 ? `${telemetry.width}×${telemetry.height}` : telemetry.qualityLabel}
                  </span>
                  <span className="badge">
                    {telemetry.fps ? `${telemetry.fps} FPS` : 'FPS: Mevcut değil'}
                  </span>
                  <span className="badge">{telemetry.engine}</span>
                </div>
              </div>
            </div>

            {/* Action Buttons: Unsupported options are rendered PASSIVE (disabled) rather than hidden */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="btn-ghost"
                disabled={!capabilities.airPlaySupported}
                onClick={() => videoRef.current && playerController.triggerAirPlay(videoRef.current)}
                title={capabilities.airPlaySupported ? 'AirPlay' : 'AirPlay bu cihazda desteklenmiyor (Pasif)'}
              >
                <Airplay size={17} />
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={!capabilities.pipSupported}
                onClick={() => videoRef.current && playerController.togglePictureInPicture(videoRef.current)}
                title={capabilities.pipSupported ? 'Resim İçinde Resim (PiP)' : 'PiP bu tarayıcıda desteklenmiyor (Pasif)'}
              >
                <PictureInPicture2 size={17} />
              </button>
              {media.kind === 'live' && (
                <button
                  type="button"
                  className={`btn-ghost${drawer === 'channels' ? ' active' : ''}`}
                  disabled={channels.length <= 1}
                  onClick={() => setDrawer((d) => (d === 'channels' ? 'none' : 'channels'))}
                  title="Tam ekranda kanal değiştir"
                >
                  <ListVideo size={17} />
                </button>
              )}
              <button
                type="button"
                className={`btn-ghost${drawer === 'settings' ? ' active' : ''}`}
                onClick={() => setDrawer((d) => (d === 'settings' ? 'none' : 'settings'))}
                title="Görüntü, ses ve altyazı ayarları"
              >
                <SlidersHorizontal size={17} />
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={!capabilities.fullscreenApiSupported}
                onClick={toggleBrowserFullscreen}
                title={
                  capabilities.fullscreenApiSupported
                    ? 'Tam ekran'
                    : 'Tam Ekran API bu görünümde kısıtlı — Tam çerçeve özel oynatıcı aktif'
                }
              >
                <Maximize2 size={17} />
              </button>
            </div>
          </div>

          {/* Center Transport Controls */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 20 }}
          >
            {media.kind === 'live' ? (
              <button
                type="button"
                className="btn-ghost"
                disabled={channels.length <= 1}
                onClick={(e) => zapChannel(-1, e)}
                title="Önceki Kanal"
              >
                <ChevronLeft size={21} />
                <span>Önceki</span>
              </button>
            ) : (
              <button type="button" className="btn-ghost" onClick={(e) => seekBy(-10, e)}>
                -10 sn
              </button>
            )}

            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Duraklat' : 'Oynat'}
              style={{
                width: 64,
                height: 64,
                borderRadius: '999px',
                background: 'linear-gradient(135deg, #27F4E4, #09A5B7)',
                color: '#031518',
                display: 'grid',
                placeItems: 'center',
                boxShadow: '0 10px 28px rgba(20,224,210,0.36)'
              }}
            >
              {isPlaying ? <Pause size={28} /> : <Play size={28} />}
            </button>

            {media.kind === 'live' ? (
              <button
                type="button"
                className="btn-ghost"
                disabled={channels.length <= 1}
                onClick={(e) => zapChannel(1, e)}
                title="Sonraki Kanal"
              >
                <span>Sonraki</span>
                <ChevronRight size={21} />
              </button>
            ) : (
              <button type="button" className="btn-ghost" onClick={(e) => seekBy(10, e)}>
                +10 sn
              </button>
            )}
          </div>

          {/* Bottom Bar */}
          <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {media.kind === 'live' && epgInfo?.current ? (
              <div
                style={{
                  background: 'rgba(10, 17, 26, 0.75)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 14,
                  padding: '10px 14px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem' }}>
                  <strong>{epgInfo.current.title}</strong>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {formatTimeHM(epgInfo.current.start)} – {formatTimeHM(epgInfo.current.end)}
                  </span>
                </div>
                <div className="epg-bar">
                  <span style={{ width: `${epgInfo.progressPercent}%` }} />
                </div>
                {epgInfo.next && (
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 5 }}>
                    Sonraki ({formatTimeHM(epgInfo.next.start)}): {epgInfo.next.title}
                  </div>
                )}
              </div>
            ) : media.kind !== 'live' && duration > 0 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: '0.76rem', fontVariantNumeric: 'tabular-nums' }}>
                  {Math.floor(currentTime / 60)}:{String(Math.floor(currentTime % 60)).padStart(2, '0')}
                </span>
                <input
                  type="range"
                  min={0}
                  max={duration}
                  value={currentTime}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (videoRef.current) videoRef.current.currentTime = next;
                    setCurrentTime(next);
                  }}
                  style={{ flex: 1, accentColor: 'var(--accent)' }}
                />
                <span style={{ fontSize: '0.76rem', fontVariantNumeric: 'tabular-nums' }}>
                  {Math.floor(duration / 60)}:{String(Math.floor(duration % 60)).padStart(2, '0')}
                </span>
              </div>
            ) : null}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button type="button" className="btn-ghost" onClick={toggleMute}>
                  {isMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                  <span>{isMuted ? 'Sessiz' : 'Ses Açık'}</span>
                </button>
                {media.kind === 'episode' && media.nextEpisode && onPlayNextEpisode && (
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ minHeight: 38, padding: '0 13px', fontSize: '0.82rem' }}
                    onClick={() => onPlayNextEpisode(media.nextEpisode!)}
                  >
                    <SkipForward size={15} />
                    <span>
                      Sonraki Bölüm (S{media.nextEpisode.episode.seasonNum}B{media.nextEpisode.episode.episodeNum})
                    </span>
                  </button>
                )}
              </div>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                Oran: {ASPECT_OPTIONS.find((a) => a.id === visualSettings.aspectRatio)?.label} • Ekrana dokunarak kontrolleri göster/gizle
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* In-Fullscreen Settings Drawer (Video stays mounted in DOM!) */}
      {drawer === 'settings' && (
        <aside className="player-drawer" onClick={(e) => e.stopPropagation()} aria-label="Oynatıcı ayarları">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h3 style={{ margin: 0, fontSize: '1rem' }}>Oynatıcı Ayarları</h3>
            <button type="button" className="btn-ghost" onClick={() => setDrawer('none')}>
              <X size={16} />
            </button>
          </div>

          <div style={{ marginBottom: 18 }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: 8 }}>
              En-Boy Oranı ve Ekran Sığdırma
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {ASPECT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`btn-ghost${visualSettings.aspectRatio === opt.id ? ' active' : ''}`}
                  onClick={() => onVisualSettingsChange({ ...visualSettings, aspectRatio: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Görüntü Ayarları (Kaydedilir)</span>
              <button
                type="button"
                className="btn-ghost"
                style={{ minHeight: 30, fontSize: '0.75rem' }}
                onClick={() => onVisualSettingsChange({ ...DEFAULT_VISUAL_SETTINGS })}
              >
                <RotateCcw size={13} /> Sıfırla
              </button>
            </div>

            <div className="field">
              <label>Parlaklık ({visualSettings.brightness}%)</label>
              <input
                type="range"
                min={50}
                max={150}
                value={visualSettings.brightness}
                onChange={(e) =>
                  onVisualSettingsChange({ ...visualSettings, brightness: Number(e.target.value) })
                }
              />
            </div>

            <div className="field">
              <label>Kontrast ({visualSettings.contrast}%)</label>
              <input
                type="range"
                min={50}
                max={150}
                value={visualSettings.contrast}
                onChange={(e) =>
                  onVisualSettingsChange({ ...visualSettings, contrast: Number(e.target.value) })
                }
              />
            </div>

            <div className="field">
              <label>Doygunluk ({visualSettings.saturation}%)</label>
              <input
                type="range"
                min={0}
                max={200}
                value={visualSettings.saturation}
                onChange={(e) =>
                  onVisualSettingsChange({ ...visualSettings, saturation: Number(e.target.value) })
                }
              />
            </div>
          </div>

          <div style={{ marginBottom: 18 }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: 8 }}>
              Ses Parçası {!hasRealAudioSwitch ? '(Alternatif Ses Algılanmadı — Pasif)' : ''}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {audioTracks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  disabled={!t.isRealTrack || audioTracks.length <= 1}
                  className={`btn-ghost${t.active ? ' active' : ''}`}
                  style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                  onClick={() => {
                    if (playerController.setAudioTrack(t.id)) {
                      setAudioTracks((prev) => prev.map((x) => ({ ...x, active: x.id === t.id })));
                    }
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: 8 }}>
              Altyazı {!hasRealSubtitles ? '(Akışta Altyazı Parçası Yok — Pasif)' : ''}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {subtitleTracks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  disabled={!hasRealSubtitles}
                  className={`btn-ghost${t.active ? ' active' : ''}`}
                  style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                  onClick={() => {
                    if (playerController.setSubtitleTrack(t.id)) {
                      setSubtitleTracks((prev) => prev.map((x) => ({ ...x, active: x.id === t.id })));
                    }
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </aside>
      )}

      {/* In-Fullscreen Channel Switcher Drawer */}
      {drawer === 'channels' && (
        <aside className="player-drawer" onClick={(e) => e.stopPropagation()} aria-label="Kanal listesi">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h3 style={{ margin: 0, fontSize: '1rem' }}>Hızlı Kanal Değiştir</h3>
            <button type="button" className="btn-ghost" onClick={() => setDrawer('none')}>
              <X size={16} />
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {channels.map((ch) => {
              const active = ch.id === media.id;
              const status = getChannelEpgStatus(epg[ch.id]);
              return (
                <button
                  key={ch.id}
                  type="button"
                  className="channel-card"
                  style={{
                    borderColor: active ? 'var(--accent)' : undefined,
                    background: active ? 'var(--accent-soft)' : undefined
                  }}
                  onClick={() => {
                    onSwitchChannel(ch);
                    setDrawer('none');
                  }}
                >
                  <div className="channel-logo" style={{ width: 40, height: 40, fontSize: '0.8rem' }}>
                    {ch.logo ? <img src={ch.logo} alt={ch.name} /> : ch.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{ch.name}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                      {status.current?.title || ch.categoryName}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      )}
    </div>
  );
};
