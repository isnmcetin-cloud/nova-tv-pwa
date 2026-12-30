import Hls from 'hls.js';
import type {
  AudioTrackOption,
  DeviceCapabilities,
  PlaybackTelemetry,
  SubtitleTrackOption
} from '../types/iptv';
import { isWebAuthnCandidateAvailable, isWebCryptoAvailable } from './security';

/**
 * NOVA TV 2.0 Single Active Playback Session Controller
 * - Strictly guarantees at most ONE active stream session at any moment.
 * - Detects and switches real HLS.js & Safari Native HLS audio and subtitle tracks.
 * - Reports honest `isRealTrack` status so unsupported/single-track streams render passive controls.
 * - Provides bounded automatic reconnection (max 3 attempts with exponential backoff) for live streams.
 * - Never logs stream URLs or credentials.
 */

interface WebKitAudioTrack {
  id: string;
  label: string;
  language: string;
  enabled: boolean;
}

interface WebKitAudioTrackList extends ArrayLike<WebKitAudioTrack> {
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

interface WebKitVideoElement extends HTMLVideoElement {
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
  webkitShowPlaybackTargetPicker?: () => void;
  audioTracks?: WebKitAudioTrackList;
}

export interface PlaybackCallbacks {
  onTelemetry: (telemetry: PlaybackTelemetry) => void;
  onTracksChanged: (audio: AudioTrackOption[], subtitles: SubtitleTrackOption[]) => void;
  onError: (friendlyMessage: string) => void;
}

const LIVE_RECONNECT_DELAYS_MS = [1500, 3500, 7000];

class SingleSessionPlayerController {
  private activeSessionId = 0;
  private hlsInstance: Hls | null = null;
  private activeVideo: WebKitVideoElement | null = null;
  private fpsInterval: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private demoAnimationFrame: number | null = null;
  private demoStream: MediaStream | null = null;
  private lastDroppedTotal = { frames: 0, time: 0 };
  private currentEngine: PlaybackTelemetry['engine'] = 'Hazır';

  public getActiveSessionId(): number {
    return this.activeSessionId;
  }

  public cancelReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempt = 0;
  }

  /**
   * Immediately terminates any existing playback session and pending reconnect timers.
   */
  public teardown(): void {
    this.activeSessionId += 1;
    this.cancelReconnect();

    if (this.fpsInterval) {
      clearInterval(this.fpsInterval);
      this.fpsInterval = null;
    }

    if (this.demoAnimationFrame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.demoAnimationFrame);
      this.demoAnimationFrame = null;
    }

    if (this.demoStream) {
      this.demoStream.getTracks().forEach((t) => t.stop());
      this.demoStream = null;
    }

    if (this.hlsInstance) {
      try {
        this.hlsInstance.stopLoad();
        this.hlsInstance.detachMedia();
        this.hlsInstance.destroy();
      } catch {
        // ignore teardown errors
      }
      this.hlsInstance = null;
    }

    if (this.activeVideo) {
      try {
        // Remove any synthetic <track> children added during demo playback
        const oldTracks = this.activeVideo.querySelectorAll('track[data-nova-track]');
        oldTracks.forEach((n) => n.remove());
        this.activeVideo.pause();
        this.activeVideo.srcObject = null;
        this.activeVideo.removeAttribute('src');
        this.activeVideo.load();
      } catch {
        // ignore
      }
      this.activeVideo = null;
    }
  }

  public async attachStream(
    video: HTMLVideoElement,
    streamUrl: string,
    meta: { title: string; subtitle?: string; accentColor?: string; isLive: boolean },
    callbacks: PlaybackCallbacks
  ): Promise<number> {
    this.teardown();
    const sessionId = this.activeSessionId;
    const wkVideo = video as WebKitVideoElement;
    this.activeVideo = wkVideo;

    if (streamUrl.startsWith('demo://')) {
      this.startSyntheticDemoStream(wkVideo, sessionId, meta, callbacks);
      return sessionId;
    }

    this.connectNetworkStream(wkVideo, sessionId, streamUrl, meta, callbacks);
    return sessionId;
  }

  private connectNetworkStream(
    wkVideo: WebKitVideoElement,
    sessionId: number,
    streamUrl: string,
    meta: { title: string; subtitle?: string; accentColor?: string; isLive: boolean },
    callbacks: PlaybackCallbacks
  ): void {
    if (sessionId !== this.activeSessionId) return;

    const isHlsUrl = /\.m3u8(\?|$)/i.test(streamUrl) || /\/live\//i.test(streamUrl);
    const nativeHlsSupport =
      typeof wkVideo.canPlayType === 'function' &&
      Boolean(wkVideo.canPlayType('application/vnd.apple.mpegurl'));

    if (isHlsUrl && nativeHlsSupport) {
      this.currentEngine = 'Safari Native HLS';
      wkVideo.src = streamUrl;
      wkVideo.load();
      wkVideo.play().catch(() => undefined);

      wkVideo.onplaying = () => {
        if (sessionId === this.activeSessionId) {
          this.reconnectAttempt = 0;
        }
      };

      wkVideo.onerror = () => {
        if (sessionId !== this.activeSessionId) return;
        if (meta.isLive && this.scheduleLiveReconnect(wkVideo, sessionId, streamUrl, meta, callbacks)) {
          return;
        }
        callbacks.onError(
          'Yayın akışına erişilemedi. CORS, Mixed Content (HTTP/HTTPS) veya ağ bağlantısı kısıtlaması olabilir.'
        );
      };

      this.startTelemetryLoop(wkVideo, sessionId, 'Safari Native HLS', callbacks);
      this.bindNativeTracks(wkVideo, sessionId, callbacks);
      return;
    }

    if (isHlsUrl && Hls.isSupported()) {
      this.currentEngine = 'HLS.js';
      if (this.hlsInstance) {
        try {
          this.hlsInstance.destroy();
        } catch {
          // ignore
        }
      }

      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: meta.isLive,
        backBufferLength: meta.isLive ? 20 : 60,
        maxBufferLength: 24,
        autoStartLoad: true,
        renderTextTracksNatively: true
      });
      this.hlsInstance = hls;
      hls.subtitleDisplay = true;
      hls.loadSource(streamUrl);
      hls.attachMedia(wkVideo);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (sessionId !== this.activeSessionId) return;
        this.reconnectAttempt = 0;
        this.emitHlsTracks(hls, callbacks);
        wkVideo.play().catch(() => undefined);
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
        if (sessionId === this.activeSessionId) this.emitHlsTracks(hls, callbacks);
      });
      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
        if (sessionId === this.activeSessionId) this.emitHlsTracks(hls, callbacks);
      });
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => {
        if (sessionId === this.activeSessionId) this.emitHlsTracks(hls, callbacks);
      });
      hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH, () => {
        if (sessionId === this.activeSessionId) this.emitHlsTracks(hls, callbacks);
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (sessionId !== this.activeSessionId) return;
        if (data.fatal) {
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
            return;
          }
          if (
            data.type === Hls.ErrorTypes.NETWORK_ERROR &&
            meta.isLive &&
            this.scheduleLiveReconnect(wkVideo, sessionId, streamUrl, meta, callbacks)
          ) {
            return;
          }
          callbacks.onError(
            'Yayın akışına erişilemedi. CORS, Mixed Content (HTTP/HTTPS) veya ağ bağlantısı kısıtlaması olabilir.'
          );
        }
      });

      this.startTelemetryLoop(wkVideo, sessionId, 'HLS.js', callbacks);
      return;
    }

    this.currentEngine = 'HTML5 Video';
    wkVideo.src = streamUrl;
    wkVideo.load();
    wkVideo.play().catch(() => undefined);
    wkVideo.onerror = () => {
      if (sessionId !== this.activeSessionId) return;
      if (meta.isLive && this.scheduleLiveReconnect(wkVideo, sessionId, streamUrl, meta, callbacks)) {
        return;
      }
      callbacks.onError('Medya dosyası oynatılamadı veya ağ bağlantısı kesildi.');
    };
    this.startTelemetryLoop(wkVideo, sessionId, 'HTML5 Video', callbacks);
    this.bindNativeTracks(wkVideo, sessionId, callbacks);
  }

  private scheduleLiveReconnect(
    wkVideo: WebKitVideoElement,
    sessionId: number,
    streamUrl: string,
    meta: { title: string; subtitle?: string; accentColor?: string; isLive: boolean },
    callbacks: PlaybackCallbacks
  ): boolean {
    if (this.reconnectAttempt >= LIVE_RECONNECT_DELAYS_MS.length) {
      return false;
    }
    const delay = LIVE_RECONNECT_DELAYS_MS[this.reconnectAttempt];
    this.reconnectAttempt += 1;
    const attemptNum = this.reconnectAttempt;

    callbacks.onTelemetry({
      engine: this.currentEngine,
      width: wkVideo.videoWidth || 0,
      height: wkVideo.videoHeight || 0,
      fps: null,
      qualityLabel: 'Yeniden Bağlanıyor',
      sessionId,
      reconnecting: {
        attempt: attemptNum,
        maxAttempts: LIVE_RECONNECT_DELAYS_MS.length
      }
    });

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (sessionId !== this.activeSessionId) return;
      if (this.hlsInstance) {
        try {
          this.hlsInstance.startLoad();
        } catch {
          this.connectNetworkStream(wkVideo, sessionId, streamUrl, meta, callbacks);
        }
      } else {
        this.connectNetworkStream(wkVideo, sessionId, streamUrl, meta, callbacks);
      }
    }, delay);

    return true;
  }

  public setAudioTrack(trackId: number): boolean {
    if (this.hlsInstance && this.hlsInstance.audioTracks.length > 0) {
      if (trackId >= 0 && trackId < this.hlsInstance.audioTracks.length) {
        this.hlsInstance.audioTrack = trackId;
        return true;
      }
      return false;
    }
    const list = this.activeVideo?.audioTracks;
    if (list && list.length > 0) {
      for (let i = 0; i < list.length; i++) {
        list[i].enabled = i === trackId;
      }
      return true;
    }
    return false;
  }

  public setSubtitleTrack(trackId: number): boolean {
    if (this.hlsInstance && this.hlsInstance.subtitleTracks.length > 0) {
      this.hlsInstance.subtitleDisplay = trackId >= 0;
      this.hlsInstance.subtitleTrack = trackId;
    }
    const tracks = this.activeVideo?.textTracks;
    if (tracks && tracks.length > 0) {
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].mode = i === trackId ? 'showing' : 'disabled';
      }
      return true;
    }
    return Boolean(this.hlsInstance && this.hlsInstance.subtitleTracks.length > 0);
  }

  public async togglePictureInPicture(video: HTMLVideoElement): Promise<boolean> {
    const wkVideo = video as WebKitVideoElement;
    try {
      if (wkVideo.webkitSupportsPresentationMode?.('picture-in-picture')) {
        const nextMode =
          wkVideo.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
        wkVideo.webkitSetPresentationMode?.(nextMode);
        return true;
      }
      if (document.pictureInPictureEnabled) {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else {
          await video.requestPictureInPicture();
        }
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  public triggerAirPlay(video: HTMLVideoElement): boolean {
    const wkVideo = video as WebKitVideoElement;
    if (typeof wkVideo.webkitShowPlaybackTargetPicker === 'function') {
      wkVideo.webkitShowPlaybackTargetPicker();
      return true;
    }
    return false;
  }

  private emitHlsTracks(hls: Hls, callbacks: PlaybackCallbacks): void {
    const audio: AudioTrackOption[] =
      hls.audioTracks.length > 0
        ? hls.audioTracks.map((t, i) => ({
            id: i,
            label: t.name || t.lang || `Ses Parçası ${i + 1}`,
            lang: t.lang,
            active: hls.audioTrack === i,
            isRealTrack: true
          }))
        : [
            {
              id: 0,
              label: 'Tek Ses Akışı (Alternatif Ses Yok)',
              active: true,
              isRealTrack: false
            }
          ];

    const hasSubs = hls.subtitleTracks.length > 0;
    const subtitles: SubtitleTrackOption[] = [
      { id: -1, label: 'Kapalı', active: hls.subtitleTrack === -1, isRealTrack: hasSubs },
      ...hls.subtitleTracks.map((t, i) => ({
        id: i,
        label: t.name || t.lang || `Altyazı ${i + 1}`,
        lang: t.lang,
        active: hls.subtitleTrack === i,
        isRealTrack: true
      }))
    ];
    callbacks.onTracksChanged(audio, subtitles);
  }

  private bindNativeTracks(
    wkVideo: WebKitVideoElement,
    sessionId: number,
    callbacks: PlaybackCallbacks
  ): void {
    const emit = () => {
      if (sessionId !== this.activeSessionId) return;
      const audio: AudioTrackOption[] = [];
      if (wkVideo.audioTracks && wkVideo.audioTracks.length > 0) {
        for (let i = 0; i < wkVideo.audioTracks.length; i++) {
          const t = wkVideo.audioTracks[i];
          audio.push({
            id: i,
            label: t.label || t.language || `Ses Parçası ${i + 1}`,
            lang: t.language,
            active: Boolean(t.enabled),
            isRealTrack: wkVideo.audioTracks.length > 1
          });
        }
      } else {
        audio.push({
          id: 0,
          label: 'Varsayılan Ses (Tarayıcı çoklu ses API sunmuyor)',
          active: true,
          isRealTrack: false
        });
      }

      const realTextTrackCount = wkVideo.textTracks ? wkVideo.textTracks.length : 0;
      const subtitles: SubtitleTrackOption[] = [
        { id: -1, label: 'Kapalı', active: true, isRealTrack: realTextTrackCount > 0 }
      ];
      if (wkVideo.textTracks && realTextTrackCount > 0) {
        for (let i = 0; i < realTextTrackCount; i++) {
          const t = wkVideo.textTracks[i];
          const isShowing = t.mode === 'showing';
          if (isShowing) subtitles[0].active = false;
          subtitles.push({
            id: i,
            label: t.label || t.language || `Altyazı ${i + 1}`,
            lang: t.language,
            active: isShowing,
            isRealTrack: true
          });
        }
      }
      callbacks.onTracksChanged(audio, subtitles);
    };

    wkVideo.addEventListener('loadedmetadata', emit, { once: true });
    if (wkVideo.textTracks && typeof wkVideo.textTracks.addEventListener === 'function') {
      wkVideo.textTracks.addEventListener('addtrack', emit);
      wkVideo.textTracks.addEventListener('change', emit);
    }
    if (wkVideo.audioTracks && typeof wkVideo.audioTracks.addEventListener === 'function') {
      wkVideo.audioTracks.addEventListener('addtrack', emit);
      wkVideo.audioTracks.addEventListener('change', emit);
    }
    emit();
  }

  private startTelemetryLoop(
    video: HTMLVideoElement,
    sessionId: number,
    engine: PlaybackTelemetry['engine'],
    callbacks: PlaybackCallbacks
  ): void {
    this.currentEngine = engine;
    this.lastDroppedTotal = { frames: 0, time: performance.now() };
    const report = () => {
      if (sessionId !== this.activeSessionId) return;
      const w = video.videoWidth || 0;
      const h = video.videoHeight || 0;
      let fps: number | null = null;
      if (typeof video.getVideoPlaybackQuality === 'function') {
        const q = video.getVideoPlaybackQuality();
        const now = performance.now();
        const dt = (now - this.lastDroppedTotal.time) / 1000;
        if (dt >= 0.4 && q.totalVideoFrames >= this.lastDroppedTotal.frames) {
          const calc = Math.round((q.totalVideoFrames - this.lastDroppedTotal.frames) / dt);
          if (calc > 0 && calc <= 120) fps = calc;
          this.lastDroppedTotal = { frames: q.totalVideoFrames, time: now };
        }
      }
      const qualityLabel =
        h >= 2160
          ? '4K UHD'
          : h >= 1080
            ? '1080p FHD'
            : h >= 720
              ? '720p HD'
              : h > 0
                ? `${h}p`
                : 'Hazırlanıyor';

      callbacks.onTelemetry({
        engine,
        width: w,
        height: h,
        fps,
        qualityLabel,
        sessionId,
        reconnecting:
          this.reconnectAttempt > 0
            ? { attempt: this.reconnectAttempt, maxAttempts: LIVE_RECONNECT_DELAYS_MS.length }
            : null
      });
    };

    if (this.fpsInterval) {
      clearInterval(this.fpsInterval);
      this.fpsInterval = null;
    }
    report();
    this.fpsInterval = setInterval(report, 1000);
  }

  private startSyntheticDemoStream(
    video: WebKitVideoElement,
    sessionId: number,
    meta: { title: string; subtitle?: string; accentColor?: string; isLive: boolean },
    callbacks: PlaybackCallbacks
  ): void {
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') {
      callbacks.onError('Bu tarayıcı demo yayın akışı simülasyonunu desteklemiyor.');
      return;
    }

    const accent = meta.accentColor || '#14E0D2';
    let frame = 0;

    const draw = () => {
      if (sessionId !== this.activeSessionId) return;
      frame += 1;
      const t = frame * 0.02;

      const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      grad.addColorStop(0, '#060E16');
      grad.addColorStop(0.55, '#0C1E2C');
      grad.addColorStop(1, '#04070D');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        const cx = canvas.width * (0.24 + i * 0.26) + Math.sin(t + i * 1.4) * 95;
        const cy = canvas.height * 0.48 + Math.cos(t * 0.8 + i) * 55;
        const rg = ctx.createRadialGradient(cx, cy, 20, cx, cy, 300);
        rg.addColorStop(0, i === 1 ? `${accent}46` : 'rgba(20,224,210,0.16)');
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rg;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      ctx.fillRect(72, 64, 205, 42);
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(96, 85, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 17px system-ui, -apple-system, sans-serif';
      ctx.fillText(meta.isLive ? 'CANLI DEMO AKIŞI' : 'VOD DEMO AKIŞI', 114, 91);

      ctx.fillStyle = '#F3F8FC';
      ctx.font = '700 50px system-ui, -apple-system, sans-serif';
      ctx.fillText(meta.title.slice(0, 38), 72, canvas.height - 140);

      if (meta.subtitle) {
        ctx.fillStyle = 'rgba(220,238,248,0.78)';
        ctx.font = '400 24px system-ui, -apple-system, sans-serif';
        ctx.fillText(meta.subtitle.slice(0, 60), 72, canvas.height - 94);
      }

      const tc = new Date().toTimeString().slice(0, 8);
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '500 19px ui-monospace, monospace';
      ctx.fillText(`NOVA TV 2.0 • ${tc} • 720p30`, canvas.width - 370, 91);

      this.demoAnimationFrame = requestAnimationFrame(draw);
    };

    draw();
    const stream = canvas.captureStream(30);
    this.demoStream = stream;
    video.srcObject = stream;
    video.muted = true;
    video.play().catch(() => undefined);

    // Attach real HTML5 TextTracks with VTT cues so subtitle switching uses genuine browser TextTrack APIs
    try {
      if (typeof VTTCue !== 'undefined' && typeof video.addTextTrack === 'function') {
        const trTrack = video.addTextTrack('subtitles', 'Türkçe (Demo VTT)', 'tr');
        trTrack.mode = 'disabled';
        trTrack.addCue(new VTTCue(0, 3600, `${meta.title} — Türkçe altyazı katmanı etkin.`));
        const enTrack = video.addTextTrack('subtitles', 'English (Demo VTT)', 'en');
        enTrack.mode = 'disabled';
        enTrack.addCue(new VTTCue(0, 3600, `${meta.title} — English subtitle track active.`));
      }
    } catch {
      // ignore if VTTCue constructor is restricted
    }

    const realSubCount = video.textTracks ? video.textTracks.length : 0;
    const subOptions: SubtitleTrackOption[] = [
      { id: -1, label: 'Kapalı', active: true, isRealTrack: realSubCount > 0 }
    ];
    for (let i = 0; i < realSubCount; i++) {
      const tt = video.textTracks[i];
      subOptions.push({
        id: i,
        label: tt.label || tt.language || `Altyazı ${i + 1}`,
        lang: tt.language,
        active: tt.mode === 'showing',
        isRealTrack: true
      });
    }

    callbacks.onTracksChanged(
      [
        {
          id: 0,
          label: 'Demo Akışı (Çoklu ses parçası gerçek HLS akışında algılanır)',
          active: true,
          isRealTrack: false
        }
      ],
      subOptions
    );

    this.startTelemetryLoop(video, sessionId, 'Demo Akış Motoru', callbacks);
  }
}

export const playerController = new SingleSessionPlayerController();

export function detectDeviceCapabilities(): DeviceCapabilities {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      safariNativeHls: false,
      hlsJsSupported: false,
      pipSupported: false,
      airPlaySupported: false,
      fullscreenApiSupported: false,
      webCryptoSupported: isWebCryptoAvailable(),
      webAuthnSupported: false,
      isStandalonePwa: false,
      isIosUserAgent: false,
      viewportWidth: 0,
      viewportHeight: 0,
      dpr: 1
    };
  }

  const testVideo = document.createElement('video') as WebKitVideoElement;
  const nav = navigator as Navigator & { standalone?: boolean };
  const ua = navigator.userAgent || '';

  return {
    safariNativeHls: Boolean(testVideo.canPlayType?.('application/vnd.apple.mpegurl')),
    hlsJsSupported: Hls.isSupported(),
    pipSupported: Boolean(
      document.pictureInPictureEnabled ||
        testVideo.webkitSupportsPresentationMode?.('picture-in-picture')
    ),
    airPlaySupported: Boolean(
      'WebKitPlaybackTargetAvailabilityEvent' in window ||
        typeof testVideo.webkitShowPlaybackTargetPicker === 'function'
    ),
    fullscreenApiSupported: Boolean(document.fullscreenEnabled),
    webCryptoSupported: isWebCryptoAvailable(),
    webAuthnSupported: isWebAuthnCandidateAvailable(),
    isStandalonePwa: Boolean(
      nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches
    ),
    isIosUserAgent: /iPhone|iPad|iPod/i.test(ua),
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    dpr: window.devicePixelRatio || 1
  };
}
