import type {
  AspectRatioMode,
  AudioTrackOption,
  CatalogData,
  LiveChannel,
  NextEpisodeCandidate,
  PlayableMedia,
  PlaybackGuardDecision,
  SeriesEpisode,
  SeriesItem,
  SourceCredentials,
  SourcePersistenceMode,
  SubtitleTrackOption,
  TabId,
  TvFinderSortMode,
  TvFinderTarget,
  VodMovie,
  WatchProgress,
  XtreamTestReport
} from '../types/iptv';
import { createMockCatalog } from '../data/mockCatalog';
import { formatTimeHM, getChannelEpgStatus } from '../services/epg';
import {
  CatalogSearchIndex,
  formatVersionBadge,
  normalizeTr,
  type SearchFilterKind,
  type SearchQualityFilter
} from '../services/searchEngine';
import { buildTvFinderResult } from '../services/tvFinder';
import {
  isMixedContentRisk,
  isWebAuthnCandidateAvailable,
  isWebCryptoAvailable,
  MIN_VAULT_PASSPHRASE_LENGTH
} from '../services/security';
import {
  changeKidsPinSecure,
  clearLocalState,
  DEFAULT_VISUAL_SETTINGS,
  loadLocalState,
  reorderList,
  saveLocalState,
  verifyKidsPin,
  type NovaLocalState
} from '../services/storage';
import {
  enrollSourceBiometricUnlock,
  prepareM3uFileSource,
  unlockEncryptedSourceCredentials,
  unlockSourceWithBiometrics,
  verifyAndPrepareM3uUrlSource,
  verifyAndPrepareXtreamSource
} from '../services/sourceManager';
import {
  fetchXtreamCatalog,
  fetchXtreamSeriesInfo,
  fetchXtreamVodInfo,
  PUBLIC_TEST_ACCOUNT
} from '../services/xtream';
import { verifyPlaybackConnectionGuard } from '../services/connectionGuard';
import {
  clearAllCatalogsFromIndexedDb,
  deleteCatalogFromIndexedDb,
  loadCatalogFromIndexedDb,
  saveCatalogToIndexedDb
} from '../services/catalogDb';
import {
  buildDirectExternalPlayerUrl,
  buildShortcutSafePlayUrl,
  importShortcutCatalogFile,
  isShortcutManagedStream,
  SHORTCUT_NAMES,
  type ExternalPlayerId
} from '../services/shortcutBridge';
import { computeVirtualGridMetrics, type VirtualGridMode } from '../services/virtualGridMath';
import { fetchM3UFromUrl, parseM3UContent } from '../services/m3u';
import { svgIcon } from './icons';

function esc(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function computeNextEp(series: SeriesItem, currentEp: SeriesEpisode): NextEpisodeCandidate | undefined {
  const seasons = [...series.seasons].sort((a, b) => a.seasonNumber - b.seasonNumber);
  for (let s = 0; s < seasons.length; s++) {
    const sn = seasons[s];
    if (sn.seasonNumber !== currentEp.seasonNum) continue;
    const idx = sn.episodes.findIndex((e) => e.id === currentEp.id);
    if (idx >= 0 && idx + 1 < sn.episodes.length) {
      return { seriesId: series.id, seriesTitle: series.title, episode: sn.episodes[idx + 1] };
    }
    if (s + 1 < seasons.length && seasons[s + 1].episodes.length > 0) {
      return { seriesId: series.id, seriesTitle: series.title, episode: seasons[s + 1].episodes[0] };
    }
  }
  return undefined;
}

interface WebKitVideo extends HTMLVideoElement {
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
  webkitShowPlaybackTargetPicker?: () => void;
  audioTracks?: ArrayLike<{ id: string; label: string; language: string; enabled: boolean }>;
}

function detectCaps() {
  const v = document.createElement('video') as WebKitVideo;
  const nav = navigator as Navigator & { standalone?: boolean };
  return {
    safariHls: Boolean(v.canPlayType?.('application/vnd.apple.mpegurl')),
    pip: Boolean(
      document.pictureInPictureEnabled ||
        v.webkitSupportsPresentationMode?.('picture-in-picture')
    ),
    airplay: Boolean(
      'WebKitPlaybackTargetAvailabilityEvent' in window ||
        typeof v.webkitShowPlaybackTargetPicker === 'function'
    ),
    fs: Boolean(document.fullscreenEnabled),
    webCrypto: isWebCryptoAvailable(),
    webAuthn: isWebAuthnCandidateAvailable(),
    standalone: Boolean(
      nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches
    ),
    vw: window.innerWidth,
    vh: window.innerHeight,
    dpr: window.devicePixelRatio || 1
  };
}

export function bootstrapNovaPreview(): void {
  const root = document.getElementById('app');
  if (!root) return;

  // Mount 4 strictly isolated DOM regions so search keystrokes & player drawers NEVER rebuild the whole app or unmount <video>
  root.innerHTML = `
    <div id="nova-page-mount"></div>
    <div id="nova-modal-mount"></div>
    <div id="nova-player-mount"></div>
    <div id="nova-toast-mount"></div>
  `;

  const pageMount = document.getElementById('nova-page-mount')!;
  const modalMount = document.getElementById('nova-modal-mount')!;
  const playerMount = document.getElementById('nova-player-mount')!;
  const toastMount = document.getElementById('nova-toast-mount')!;

  let localState: NovaLocalState = loadLocalState();
  let catalog: CatalogData = createMockCatalog();
  let searchIndex = new CatalogSearchIndex(catalog);
  const sessionSecrets: Record<string, SourceCredentials> = {};

  const ui = {
    tab: 'home' as TabId,
    globalQuery: '',
    searchKind: 'all' as SearchFilterKind,
    searchQuality: 'all' as SearchQualityFilter,
    liveCat: 'all',
    liveQuery: '',
    showEpg: false,
    movieCat: 'all',
    movieQuery: '',
    seriesCat: 'all',
    seriesQuery: '',
    detailMovieId: null as string | null,
    loadingMovieInfo: false,
    detailSeriesId: null as string | null,
    detailSeasonNum: 1,
    loadingSeriesInfo: false,
    tvFinder: null as {
      target: TvFinderTarget;
      sortMode: TvFinderSortMode;
      overrideCategoryId?: string;
    } | null,
    sourceFormTab: 'xtream' as 'xtream' | 'm3u',
    persistenceMode: 'session' as SourcePersistenceMode,
    unlockTargetId: null as string | null,
    connecting: false,
    xtreamReport: null as XtreamTestReport | null,
    sourceFeedback: null as { ok: boolean; text: string } | null,
    storageError: null as string | null,
    pinMessage: null as { ok: boolean; text: string } | null,
    blockedGuard: null as { decision: PlaybackGuardDecision; media: PlayableMedia } | null,
    checkingGuard: false,
    externalPlayerMedia: null as PlayableMedia | null
  };

  let guardReqSeq = 0;

  // Auto-restore cached 100K Shortcut catalog from IndexedDB on Home Screen PWA launch
  if (localState.activePlaylistId && localState.activePlaylistId !== 'source_demo_builtin') {
    loadCatalogFromIndexedDb(localState.activePlaylistId)
      .then((cached) => {
        if (cached) {
          catalog = cached;
          searchIndex = new CatalogSearchIndex(catalog);
          renderPage();
        }
      })
      .catch(() => undefined);
  }

  function persist(updater: (prev: NovaLocalState) => NovaLocalState): boolean {
    localState = updater(localState);
    const res = saveLocalState(localState);
    if (!res.ok) {
      ui.storageError = res.error || 'Tarayıcı depolamasına kayıt yapılamadı.';
      return false;
    }
    ui.storageError = null;
    return true;
  }

  function showToast(msg: string) {
    toastMount.innerHTML = `<div class="toast">${esc(msg)}</div>`;
    setTimeout(() => {
      if (toastMount.textContent === msg) toastMount.innerHTML = '';
    }, 2800);
  }

  function getKidsSafeIdSet(): Set<string> {
    const s = new Set<string>();
    for (const c of catalog.liveChannels) if (c.isKidsSafe) s.add(c.id);
    for (const m of catalog.movies) if (m.isKidsSafe) s.add(m.id);
    for (const sr of catalog.series) {
      if (sr.isKidsSafe) {
        s.add(sr.id);
        for (const sn of sr.seasons) for (const ep of sn.episodes) s.add(ep.id);
      }
    }
    return s;
  }

  function getVisible() {
    const hid = localState.hiddenCategoryIds;
    const kids = localState.kidsProfile.enabled;
    const kidsSet = getKidsSafeIdSet();
    return {
      liveCats: catalog.liveCategories.filter((c) => !hid.includes(c.id) && (!kids || c.isKidsSafe)),
      channels: catalog.liveChannels.filter((c) => !hid.includes(c.categoryId) && (!kids || c.isKidsSafe)),
      movieCats: catalog.movieCategories.filter((c) => !hid.includes(c.id) && (!kids || c.isKidsSafe)),
      movies: catalog.movies.filter((m) => !hid.includes(m.categoryId) && (!kids || m.isKidsSafe)),
      seriesCats: catalog.seriesCategories.filter((c) => !hid.includes(c.id) && (!kids || c.isKidsSafe)),
      series: catalog.series.filter((s) => !hid.includes(s.categoryId) && (!kids || s.isKidsSafe)),
      recent: localState.recentlyWatched.filter((r) => !kids || r.isKidsSafe || kidsSet.has(r.mediaId)),
      continueList: Object.values(localState.continueWatching)
        .filter((p) => !kids || p.isKidsSafe || kidsSet.has(p.mediaId))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 12),
      watchlist: localState.watchlist.filter((w) => !kids || w.isKidsSafe || kidsSet.has(w.mediaId))
    };
  }

  /* ===================== SINGLE-SESSION PERSISTENT DOM VIDEO PLAYER ===================== */
  const playerState = {
    active: null as PlayableMedia | null,
    sessionId: 0,
    isPlaying: true,
    isMuted: true,
    controlsVisible: true,
    drawer: 'none' as 'none' | 'settings' | 'channels',
    audioTracks: [] as AudioTrackOption[],
    subTracks: [] as SubtitleTrackOption[],
    engineName: 'Hazır',
    width: 0,
    height: 0,
    fps: null as number | null,
    reconnect: null as { attempt: number; max: number } | null,
    error: null as string | null,
    raf: null as number | null,
    fpsTimer: null as ReturnType<typeof setInterval> | null,
    hideTimer: null as ReturnType<typeof setTimeout> | null,
    reconnectTimer: null as ReturnType<typeof setTimeout> | null,
    reconnectAttempt: 0,
    demoStream: null as MediaStream | null,
    lastSavedSec: 0,
    lastFrames: { count: 0, ts: 0 }
  };

  function teardownStreamOnly() {
    playerState.sessionId += 1;
    if (playerState.raf !== null) {
      cancelAnimationFrame(playerState.raf);
      playerState.raf = null;
    }
    if (playerState.fpsTimer) {
      clearInterval(playerState.fpsTimer);
      playerState.fpsTimer = null;
    }
    if (playerState.hideTimer) {
      clearTimeout(playerState.hideTimer);
      playerState.hideTimer = null;
    }
    if (playerState.reconnectTimer) {
      clearTimeout(playerState.reconnectTimer);
      playerState.reconnectTimer = null;
    }
    playerState.reconnectAttempt = 0;
    playerState.reconnect = null;
    if (playerState.demoStream) {
      playerState.demoStream.getTracks().forEach((t) => t.stop());
      playerState.demoStream = null;
    }
    const videoEl = document.getElementById('nova-video') as WebKitVideo | null;
    if (videoEl) {
      try {
        videoEl.pause();
        videoEl.srcObject = null;
        videoEl.removeAttribute('src');
        videoEl.load();
      } catch {
        // ignore
      }
    }
  }

  function saveProgress(pos: number, dur: number) {
    const media = playerState.active;
    if (!media || media.kind === 'live') return;
    persist((prev) => {
      const map = { ...prev.continueWatching };
      if (dur > 30 && pos / dur >= 0.95) {
        delete map[media.id];
      } else if (pos >= 5) {
        map[media.id] = {
          mediaId: media.id,
          kind: media.kind,
          title: media.title,
          subtitle: `${Math.floor(pos / 60)}. dakikada kaldı`,
          positionSec: pos,
          durationSec: dur > 0 ? dur : 3600,
          updatedAt: Date.now(),
          isKidsSafe: media.isKidsSafe,
          seriesId: media.seriesId,
          seasonNum: media.seasonNum,
          episodeNum: media.episodeNum
        };
      }
      return { ...prev, continueWatching: map };
    });
  }

  function schedulePlayerHide() {
    if (playerState.hideTimer) clearTimeout(playerState.hideTimer);
    if (!playerState.active || !playerState.isPlaying || playerState.drawer !== 'none') return;
    playerState.hideTimer = setTimeout(() => {
      if (playerState.active && playerState.isPlaying && playerState.drawer === 'none') {
        playerState.controlsVisible = false;
        const hud = document.getElementById('nova-hud');
        if (hud) hud.classList.add('hidden');
      }
    }, 4000);
  }

  function getAspectClass(mode: AspectRatioMode): string {
    if (mode === '16:9') return 'ratio-16-9';
    if (mode === '4:3') return 'ratio-4-3';
    if (mode === '21:9') return 'ratio-21-9';
    if (mode === 'zoom') return 'ratio-zoom';
    if (mode === 'fill') return 'ratio-fill';
    return 'ratio-auto';
  }

  function syncVideoVisualStyle() {
    const videoEl = document.getElementById('nova-video') as HTMLVideoElement | null;
    if (!videoEl) return;
    const vs = localState.visualSettings;
    videoEl.className = `player-video ${getAspectClass(vs.aspectRatio)}`;
    videoEl.style.filter = `brightness(${vs.brightness}%) contrast(${vs.contrast}%) saturate(${vs.saturation}%)`;
  }

  /**
   * Updates ONLY `#nova-player-chrome` (HUD + Drawers) while keeping `<video id="nova-video">` untouched in DOM!
   */
  function updatePlayerChrome() {
    const chrome = document.getElementById('nova-player-chrome');
    const media = playerState.active;
    if (!chrome || !media) return;

    syncVideoVisualStyle();
    const caps = detectCaps();
    const vis = getVisible();
    const vs = localState.visualSettings;
    const epgInfo = media.kind === 'live' ? getChannelEpgStatus(catalog.epg[media.id]) : null;
    const hasRealAudioSwitch = playerState.audioTracks.filter((t) => t.isRealTrack).length > 1;
    const hasRealSubs = playerState.subTracks.some((t) => t.id >= 0 && t.isRealTrack);
    const aspectOptions: Array<[AspectRatioMode, string]> = [
      ['auto', 'Otomatik'],
      ['16:9', '16:9'],
      ['4:3', '4:3'],
      ['21:9', '21:9'],
      ['zoom', 'Yakınlaştır'],
      ['fill', 'Ekranı Doldur']
    ];

    chrome.innerHTML = `
      ${
        playerState.reconnect && !playerState.error
          ? `<div onclick="event.stopPropagation()" style="position:absolute;top:calc(74px + var(--safe-top));left:50%;transform:translateX(-50%);padding:9px 15px;border-radius:999px;background:rgba(10,18,28,0.94);border:1px solid var(--border-strong);display:flex;align-items:center;gap:9px;font-size:0.81rem;z-index:115">
              ${svgIcon('refresh', 14, 'var(--accent)')}
              <span>Yeniden bağlanılıyor (${playerState.reconnect.attempt}/${playerState.reconnect.max})...</span>
              <button class="btn-ghost" data-cancel-reconnect="1" style="min-height:26px;padding:0 8px;font-size:0.74rem">İptal</button>
            </div>`
          : ''
      }

      ${
        playerState.error
          ? `<div onclick="event.stopPropagation()" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);max-width:410px;width:88vw;padding:18px;border-radius:18px;background:rgba(12,20,30,0.96);border:1px solid rgba(244,63,94,0.45);text-align:center;z-index:118">
              <strong style="display:block;margin-bottom:6px">Yayın Başlatılamadı</strong>
              <p class="poster-sub" style="white-space:normal;margin:0 0 14px">${esc(playerState.error)}</p>
              <button class="btn-primary" data-close-player="1">Kapat</button>
            </div>`
          : ''
      }

      <div id="nova-hud" class="player-hud${playerState.controlsVisible ? '' : ' hidden'}">
        <div onclick="event.stopPropagation()" style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <div style="display:flex;align-items:center;gap:10px;min-width:0">
            <button class="btn-ghost" data-close-player="1" aria-label="Kapat">${svgIcon('x', 18)}</button>
            <div style="min-width:0">
              <div style="font-weight:700;font-size:0.96rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(media.title)}</div>
              <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:3px">
                ${media.kind === 'live' ? '<span class="badge live">CANLI</span>' : ''}
                <span id="nova-res-badge" class="badge accent">${playerState.width > 0 ? `${playerState.width}×${playerState.height}` : 'Hazırlanıyor'}</span>
                <span id="nova-fps-badge" class="badge">${playerState.fps ? `${playerState.fps} FPS` : 'FPS: Mevcut değil'}</span>
                <span class="badge">${esc(playerState.engineName)}</span>
              </div>
            </div>
          </div>

          <div style="display:flex;gap:6px;flex-shrink:0">
            <button class="btn-ghost" data-airplay="1" ${caps.airplay ? '' : 'disabled'} title="${caps.airplay ? 'AirPlay' : 'AirPlay bu cihazda desteklenmiyor (Pasif)'}">${svgIcon('airplay', 16)}</button>
            <button class="btn-ghost" data-pip="1" ${caps.pip ? '' : 'disabled'} title="${caps.pip ? 'PiP' : 'PiP desteklenmiyor (Pasif)'}">${svgIcon('pip', 16)}</button>
            ${
              media.kind === 'live'
                ? `<button class="btn-ghost ${playerState.drawer === 'channels' ? 'active' : ''}" data-drawer="channels" ${vis.channels.length <= 1 ? 'disabled' : ''} title="Kanal listesi">${svgIcon('listVideo', 16)}</button>`
                : ''
            }
            <button class="btn-ghost ${playerState.drawer === 'settings' ? 'active' : ''}" data-drawer="settings" title="Ayarlar">${svgIcon('sliders', 16)}</button>
            <button class="btn-ghost" data-fs="1" ${caps.fs ? '' : 'disabled'} title="${caps.fs ? 'Tam Ekran' : 'Tam Ekran API kısıtlı (Pasif)'}">${svgIcon('maximize', 16)}</button>
          </div>
        </div>

        <div onclick="event.stopPropagation()" style="display:flex;align-items:center;justify-content:center;gap:20px">
          ${
            media.kind === 'live'
              ? `<button class="btn-ghost" data-zap="-1" ${vis.channels.length <= 1 ? 'disabled' : ''}>${svgIcon('chevronLeft', 18)} <span>Önceki</span></button>`
              : `<button class="btn-ghost" data-seek="-10">-10 sn</button>`
          }
          <button data-toggle-play="1" style="width:64px;height:64px;border-radius:999px;background:linear-gradient(135deg,#27f4e4,#08a4b5);color:#031518;display:grid;place-items:center;box-shadow:0 10px 28px rgba(20,224,210,0.38)" aria-label="${playerState.isPlaying ? 'Duraklat' : 'Oynat'}">
            ${playerState.isPlaying ? svgIcon('pause', 26, '#031518') : svgIcon('play', 26, '#031518')}
          </button>
          ${
            media.kind === 'live'
              ? `<button class="btn-ghost" data-zap="1" ${vis.channels.length <= 1 ? 'disabled' : ''}><span>Sonraki</span> ${svgIcon('chevronRight', 18)}</button>`
              : `<button class="btn-ghost" data-seek="10">+10 sn</button>`
          }
        </div>

        <div onclick="event.stopPropagation()" style="display:flex;flex-direction:column;gap:8px">
          ${
            epgInfo?.current
              ? `<div style="background:rgba(10,18,28,0.76);border:1px solid var(--border-subtle);border-radius:14px;padding:10px 13px">
                  <div style="display:flex;justify-content:space-between;font-size:0.83rem">
                    <strong>${esc(epgInfo.current.title)}</strong>
                    <span style="color:var(--text-secondary)">${formatTimeHM(epgInfo.current.start)} – ${formatTimeHM(epgInfo.current.end)}</span>
                  </div>
                  <div class="epg-bar"><span style="width:${epgInfo.progressPercent}%"></span></div>
                  ${epgInfo.next ? `<div style="font-size:0.75rem;color:var(--text-secondary);margin-top:4px">Sonraki (${formatTimeHM(epgInfo.next.start)}): ${esc(epgInfo.next.title)}</div>` : ''}
                </div>`
              : ''
          }
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <div style="display:flex;gap:8px;align-items:center">
              <button class="btn-ghost" data-toggle-mute="1">${playerState.isMuted ? svgIcon('mute', 16) : svgIcon('volume', 16)} <span>${playerState.isMuted ? 'Sessiz' : 'Ses Açık'}</span></button>
              ${
                media.kind === 'episode' && media.nextEpisode
                  ? `<button class="btn-primary" style="min-height:38px;padding:0 13px;font-size:0.81rem" data-next-ep="1">${svgIcon('skipForward', 15, '#031518')} <span>Sonraki Bölüm (S${media.nextEpisode.episode.seasonNum}B${media.nextEpisode.episode.episodeNum})</span></button>`
                  : ''
              }
            </div>
            <span style="font-size:0.75rem;color:var(--text-secondary)">Oran: ${aspectOptions.find((x) => x[0] === vs.aspectRatio)?.[1]} • Ekrana dokunarak kontrolleri göster/gizle</span>
          </div>
        </div>
      </div>

      ${
        playerState.drawer === 'settings'
          ? `<aside class="player-drawer" onclick="event.stopPropagation()">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
                <h3 style="margin:0;font-size:0.98rem">Oynatıcı Ayarları</h3>
                <button class="btn-ghost" data-drawer="none">${svgIcon('x', 16)}</button>
              </div>
              <div style="font-size:0.78rem;color:var(--text-secondary);margin-bottom:7px">En-Boy Oranı ve Sığdırma</div>
              <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:16px">
                ${aspectOptions
                  .map(
                    ([id, lbl]) =>
                      `<button class="btn-ghost ${vs.aspectRatio === id ? 'active' : ''}" data-aspect="${id}" style="font-size:0.76rem;padding:0 6px">${lbl}</button>`
                  )
                  .join('')}
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                <span style="font-size:0.78rem;color:var(--text-secondary)">Görüntü Ayarları (Kaydedilir)</span>
                <button class="btn-ghost" data-reset-visual="1" style="min-height:28px;font-size:0.74rem">Sıfırla</button>
              </div>
              <div class="field"><label id="lbl-brightness">Parlaklık (${vs.brightness}%)</label><input type="range" min="50" max="150" value="${vs.brightness}" data-vis="brightness"></div>
              <div class="field"><label id="lbl-contrast">Kontrast (${vs.contrast}%)</label><input type="range" min="50" max="150" value="${vs.contrast}" data-vis="contrast"></div>
              <div class="field"><label id="lbl-saturation">Doygunluk (${vs.saturation}%)</label><input type="range" min="0" max="200" value="${vs.saturation}" data-vis="saturation"></div>

              <div style="font-size:0.78rem;color:var(--text-secondary);margin:14px 0 7px">Ses Parçası ${!hasRealAudioSwitch ? '(Alternatif Ses Yok — Pasif)' : ''}</div>
              <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:14px">
                ${playerState.audioTracks
                  .map(
                    (t) =>
                      `<button class="btn-ghost ${t.active ? 'active' : ''}" ${!t.isRealTrack || playerState.audioTracks.length <= 1 ? 'disabled' : ''} data-audio="${t.id}" style="justify-content:flex-start;text-align:left">${esc(t.label)}</button>`
                  )
                  .join('')}
              </div>

              <div style="font-size:0.78rem;color:var(--text-secondary);margin-bottom:7px">Altyazı ${!hasRealSubs ? '(Altyazı Parçası Yok — Pasif)' : ''}</div>
              <div style="display:flex;flex-direction:column;gap:6px">
                ${playerState.subTracks
                  .map(
                    (t) =>
                      `<button class="btn-ghost ${t.active ? 'active' : ''}" ${!hasRealSubs ? 'disabled' : ''} data-sub="${t.id}" style="justify-content:flex-start;text-align:left">${esc(t.label)}</button>`
                  )
                  .join('')}
              </div>
            </aside>`
          : ''
      }

      ${
        playerState.drawer === 'channels'
          ? `<aside class="player-drawer" onclick="event.stopPropagation()">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
                <h3 style="margin:0;font-size:0.98rem">Hızlı Kanal Değiştir</h3>
                <button class="btn-ghost" data-drawer="none">${svgIcon('x', 16)}</button>
              </div>
              <div style="display:flex;flex-direction:column;gap:7px">
                ${vis.channels
                  .map((ch) => {
                    const active = ch.id === media.id;
                    const e = getChannelEpgStatus(catalog.epg[ch.id]);
                    return `<button class="channel-card" data-switch-ch="${ch.id}" style="${active ? 'border-color:var(--accent);background:var(--accent-soft)' : ''}">
                      <div class="channel-logo" style="width:38px;height:38px;font-size:0.76rem">${esc(ch.name.slice(0, 2).toUpperCase())}</div>
                      <div style="min-width:0;flex:1"><div style="font-weight:700;font-size:0.86rem">${esc(ch.name)}</div><div class="poster-sub">${esc(e.current ? e.current.title : ch.categoryName)}</div></div>
                    </button>`;
                  })
                  .join('')}
              </div>
            </aside>`
          : ''
      }
    `;

    bindPlayerChromeEvents();
  }

  function startStreamOnMountedVideo(media: PlayableMedia) {
    teardownStreamOnly();
    const sid = playerState.sessionId;
    const videoEl = document.getElementById('nova-video') as WebKitVideo | null;
    if (!videoEl) return;

    playerState.error = null;
    playerState.lastSavedSec = 0;

    const startTelemetry = (engineLabel: string) => {
      playerState.engineName = engineLabel;
      playerState.lastFrames = { count: 0, ts: performance.now() };
      const tick = () => {
        if (sid !== playerState.sessionId || !playerState.active) return;
        playerState.width = videoEl.videoWidth || 0;
        playerState.height = videoEl.videoHeight || 0;
        if (typeof videoEl.getVideoPlaybackQuality === 'function') {
          const q = videoEl.getVideoPlaybackQuality();
          const now = performance.now();
          const dt = (now - playerState.lastFrames.ts) / 1000;
          if (dt >= 0.4 && q.totalVideoFrames >= playerState.lastFrames.count) {
            const calc = Math.round((q.totalVideoFrames - playerState.lastFrames.count) / dt);
            if (calc > 0 && calc <= 120) playerState.fps = calc;
            playerState.lastFrames = { count: q.totalVideoFrames, ts: now };
          }
        }
        const resEl = document.getElementById('nova-res-badge');
        const fpsEl = document.getElementById('nova-fps-badge');
        if (resEl) resEl.textContent = playerState.width > 0 ? `${playerState.width}×${playerState.height}` : 'Hazırlanıyor';
        if (fpsEl) fpsEl.textContent = playerState.fps ? `${playerState.fps} FPS` : 'FPS: Mevcut değil';
      };
      tick();
      playerState.fpsTimer = setInterval(tick, 1000);
    };

    videoEl.ontimeupdate = () => {
      if (sid !== playerState.sessionId) return;
      const ct = videoEl.currentTime || 0;
      const dur = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
      if (media.kind !== 'live' && Math.abs(ct - playerState.lastSavedSec) >= 5) {
        playerState.lastSavedSec = ct;
        saveProgress(ct, dur);
      }
    };

    videoEl.onended = () => {
      if (sid !== playerState.sessionId) return;
      const dur = Number.isFinite(videoEl.duration) ? videoEl.duration : 3600;
      saveProgress(dur, dur);
      if (media.kind === 'episode' && media.nextEpisode) {
        const ser = catalog.series.find((s) => s.id === media.nextEpisode!.seriesId);
        if (ser) playEpisode(ser, media.nextEpisode.episode, 0);
      }
    };

    if (media.streamUrl.startsWith('demo://')) {
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext('2d');
      const accent = media.accentColor || '#14E0D2';
      let frame = 0;

      const draw = () => {
        if (sid !== playerState.sessionId) return;
        frame += 1;
        const t = frame * 0.022;
        if (ctx) {
          const g = ctx.createLinearGradient(0, 0, 1280, 720);
          g.addColorStop(0, '#060f18');
          g.addColorStop(0.55, '#0c2030');
          g.addColorStop(1, '#04070d');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, 1280, 720);

          for (let i = 0; i < 3; i++) {
            const cx = 300 + i * 330 + Math.sin(t + i * 1.5) * 95;
            const cy = 340 + Math.cos(t * 0.8 + i) * 58;
            const rg = ctx.createRadialGradient(cx, cy, 18, cx, cy, 310);
            rg.addColorStop(0, i === 1 ? `${accent}48` : 'rgba(20,224,210,0.16)');
            rg.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = rg;
            ctx.fillRect(0, 0, 1280, 720);
          }

          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.fillRect(72, 60, 220, 44);
          ctx.fillStyle = media.kind === 'live' ? '#fb7185' : accent;
          ctx.beginPath();
          ctx.arc(98, 82, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 17px -apple-system, sans-serif';
          ctx.fillText(media.kind === 'live' ? 'CANLI DEMO AKIŞI' : 'VOD DEMO AKIŞI', 116, 88);

          ctx.fillStyle = 'rgba(225,240,250,0.75)';
          ctx.font = '600 19px ui-monospace, monospace';
          ctx.fillText(`NOVA TV 2.0 • ${new Date().toTimeString().slice(0, 8)} • OTURUM #${sid}`, 790, 88);

          ctx.fillStyle = '#F3F8FC';
          ctx.font = '800 50px -apple-system, sans-serif';
          ctx.fillText(media.title.slice(0, 38), 72, 574);
          ctx.fillStyle = 'rgba(210,232,246,0.78)';
          ctx.font = '500 24px -apple-system, sans-serif';
          ctx.fillText((media.subtitle || 'Tek Aktif Yayın Oturumu').slice(0, 62), 72, 620);
        }
        playerState.raf = requestAnimationFrame(draw);
      };
      draw();

      if (typeof canvas.captureStream === 'function') {
        const stream = canvas.captureStream(30);
        playerState.demoStream = stream;
        videoEl.srcObject = stream;
        videoEl.muted = true;
        playerState.isMuted = true;
        videoEl.play().catch(() => undefined);
      }

      // Attach real browser TextTracks via VTTCue
      try {
        if (typeof VTTCue !== 'undefined' && typeof videoEl.addTextTrack === 'function') {
          const tr = videoEl.addTextTrack('subtitles', 'Türkçe (Demo VTT)', 'tr');
          tr.mode = 'disabled';
          tr.addCue(new VTTCue(0, 3600, `${media.title} — Türkçe altyazı etkin.`));
          const en = videoEl.addTextTrack('subtitles', 'English (Demo VTT)', 'en');
          en.mode = 'disabled';
          en.addCue(new VTTCue(0, 3600, `${media.title} — English subtitles active.`));
        }
      } catch {
        // ignore
      }

      const subCount = videoEl.textTracks ? videoEl.textTracks.length : 0;
      playerState.audioTracks = [
        { id: 0, label: 'Demo Akışı (Çoklu ses gerçek HLS akışında algılanır)', active: true, isRealTrack: false }
      ];
      playerState.subTracks = [
        { id: -1, label: 'Kapalı', active: true, isRealTrack: subCount > 0 }
      ];
      for (let i = 0; i < subCount; i++) {
        playerState.subTracks.push({
          id: i,
          label: videoEl.textTracks[i].label || `Altyazı ${i + 1}`,
          active: false,
          isRealTrack: true
        });
      }
      startTelemetry('Demo Akış Motoru');
    } else {
      const delays = [1500, 3500, 7000];
      const connectReal = () => {
        if (sid !== playerState.sessionId) return;
        const canNativeHls = Boolean(videoEl.canPlayType?.('application/vnd.apple.mpegurl'));
        videoEl.src = media.streamUrl;
        videoEl.load();
        videoEl.play().catch(() => undefined);

        videoEl.onloadedmetadata = () => {
          if (sid !== playerState.sessionId) return;
          playerState.reconnectAttempt = 0;
          playerState.reconnect = null;
          if (media.kind !== 'live' && media.startPositionSec && media.startPositionSec > 5 && Number.isFinite(videoEl.duration)) {
            videoEl.currentTime = Math.min(videoEl.duration - 2, media.startPositionSec);
          }
          // Detect native audio & text tracks
          const auds: AudioTrackOption[] = [];
          if (videoEl.audioTracks && videoEl.audioTracks.length > 0) {
            for (let i = 0; i < videoEl.audioTracks.length; i++) {
              const t = videoEl.audioTracks[i];
              auds.push({
                id: i,
                label: t.label || t.language || `Ses ${i + 1}`,
                active: Boolean(t.enabled),
                isRealTrack: videoEl.audioTracks.length > 1
              });
            }
          } else {
            auds.push({ id: 0, label: 'Varsayılan Ses (Tek Parça)', active: true, isRealTrack: false });
          }
          const tCount = videoEl.textTracks ? videoEl.textTracks.length : 0;
          const subs: SubtitleTrackOption[] = [{ id: -1, label: 'Kapalı', active: true, isRealTrack: tCount > 0 }];
          for (let i = 0; i < tCount; i++) {
            subs.push({
              id: i,
              label: videoEl.textTracks[i].label || videoEl.textTracks[i].language || `Altyazı ${i + 1}`,
              active: videoEl.textTracks[i].mode === 'showing',
              isRealTrack: true
            });
          }
          playerState.audioTracks = auds;
          playerState.subTracks = subs;
          updatePlayerChrome();
        };

        videoEl.onerror = () => {
          if (sid !== playerState.sessionId) return;
          if (media.kind === 'live' && playerState.reconnectAttempt < delays.length) {
            const wait = delays[playerState.reconnectAttempt];
            playerState.reconnectAttempt += 1;
            playerState.reconnect = { attempt: playerState.reconnectAttempt, max: delays.length };
            updatePlayerChrome();
            playerState.reconnectTimer = setTimeout(connectReal, wait);
            return;
          }
          playerState.reconnect = null;
          playerState.error =
            'Yayın akışına erişilemedi. CORS, Mixed Content (HTTP/HTTPS) veya ağ bağlantısı kısıtlaması olabilir.';
          updatePlayerChrome();
        };

        startTelemetry(canNativeHls ? 'Safari Native HLS' : 'HTML5 Video');
      };
      connectReal();
    }

    updatePlayerChrome();
    schedulePlayerHide();
  }

  async function openPlayer(media: PlayableMedia) {
    const reqId = ++guardReqSeq;
    // Tear down any existing stream BEFORE probing provider active_cons so NOVA TV never overlaps or counts itself
    teardownStreamOnly();

    if (isShortcutManagedStream(media.streamUrl)) {
      playerState.active = null;
      playerMount.innerHTML = '';
      persist((prev) => ({
        ...prev,
        recentlyWatched: [
          {
            mediaId: media.id,
            kind: media.kind,
            title: media.title,
            subtitle: media.subtitle,
            watchedAt: Date.now(),
            isKidsSafe: media.isKidsSafe,
            seriesId: media.seriesId
          },
          ...prev.recentlyWatched.filter((r) => r.mediaId !== media.id)
        ].slice(0, 24)
      }));
      ui.blockedGuard = null;
      ui.externalPlayerMedia = media;
      renderModals();
      if (ui.tab === 'home') renderPage();
      return;
    }

    const activeSource = localState.playlists.find((p) => p.id === localState.activePlaylistId);
    const activeSecrets = activeSource ? sessionSecrets[activeSource.id] : undefined;

    ui.checkingGuard = true;
    if (ui.blockedGuard) renderModals();

    const decision = await verifyPlaybackConnectionGuard({
      streamUrl: media.streamUrl,
      source: activeSource,
      credentials: activeSecrets
    });

    if (reqId !== guardReqSeq) return;
    ui.checkingGuard = false;

    if (decision.accountInfo) {
      catalog = { ...catalog, accountInfo: decision.accountInfo };
    }

    if (!decision.allowed) {
      playerState.active = null;
      playerMount.innerHTML = '';
      ui.blockedGuard = { decision, media };
      renderModals();
      return;
    }

    ui.blockedGuard = null;
    if (modalMount.innerHTML) renderModals();

    persist((prev) => ({
      ...prev,
      recentlyWatched: [
        {
          mediaId: media.id,
          kind: media.kind,
          title: media.title,
          subtitle: media.subtitle,
          watchedAt: Date.now(),
          isKidsSafe: media.isKidsSafe,
          seriesId: media.seriesId
        },
        ...prev.recentlyWatched.filter((r) => r.mediaId !== media.id)
      ].slice(0, 24)
    }));

    const alreadyMounted = Boolean(document.getElementById('nova-video'));
    playerState.active = media;
    playerState.isPlaying = true;
    playerState.controlsVisible = true;
    playerState.drawer = 'none';
    playerState.error = null;

    if (!alreadyMounted) {
      playerMount.innerHTML = `
        <div class="player-overlay" id="nova-player-root" role="dialog" aria-label="NOVA TV Oynatıcı">
          <div class="player-stage" id="nova-player-stage">
            <video id="nova-video" class="player-video ${getAspectClass(localState.visualSettings.aspectRatio)}" playsinline autoplay x-webkit-airplay="allow"></video>
            <div id="nova-player-chrome"></div>
          </div>
        </div>
      `;
      const stage = document.getElementById('nova-player-stage')!;
      // Tapping anywhere on outer stage reliably restores hidden HUD controls!
      stage.addEventListener('click', () => {
        if (!playerState.active) return;
        if (playerState.drawer !== 'none') {
          playerState.drawer = 'none';
          updatePlayerChrome();
          schedulePlayerHide();
          return;
        }
        playerState.controlsVisible = !playerState.controlsVisible;
        const hud = document.getElementById('nova-hud');
        if (hud) hud.classList.toggle('hidden', !playerState.controlsVisible);
        if (playerState.controlsVisible) schedulePlayerHide();
      });
    }

    startStreamOnMountedVideo(media);
    if (ui.tab === 'home') renderPage();
  }

  function closePlayer() {
    const videoEl = document.getElementById('nova-video') as HTMLVideoElement | null;
    if (playerState.active && playerState.active.kind !== 'live' && videoEl && videoEl.currentTime > 3) {
      saveProgress(videoEl.currentTime, Number.isFinite(videoEl.duration) ? videoEl.duration : 3600);
    }
    teardownStreamOnly();
    playerState.active = null;
    playerMount.innerHTML = '';
    renderPage();
  }

  function playChannel(ch: LiveChannel) {
    openPlayer({
      id: ch.id,
      kind: 'live',
      title: ch.name,
      subtitle: ch.categoryName,
      streamUrl: ch.streamUrl,
      accentColor: ch.accentColor,
      isKidsSafe: ch.isKidsSafe
    });
  }

  function playMovie(mov: VodMovie, startSec?: number) {
    openPlayer({
      id: mov.id,
      kind: 'movie',
      title: mov.title,
      subtitle: [mov.year, mov.categoryName].filter(Boolean).join(' • '),
      streamUrl: mov.streamUrl,
      accentColor: mov.accentColor,
      isKidsSafe: mov.isKidsSafe,
      startPositionSec: startSec
    });
  }

  function playEpisode(ser: SeriesItem, ep: SeriesEpisode, startSec?: number) {
    openPlayer({
      id: ep.id,
      kind: 'episode',
      title: `${ser.title} — ${ep.episodeNum}. ${ep.title}`,
      subtitle: `${ep.seasonNum}. Sezon`,
      streamUrl: ep.streamUrl,
      accentColor: ser.accentColor,
      isKidsSafe: ser.isKidsSafe,
      seriesId: ser.id,
      seasonNum: ep.seasonNum,
      episodeNum: ep.episodeNum,
      startPositionSec: startSec,
      nextEpisode: computeNextEp(ser, ep)
    });
  }

  function bindPlayerChromeEvents() {
    const chrome = document.getElementById('nova-player-chrome');
    if (!chrome) return;
    const q = (sel: string) => chrome.querySelectorAll<HTMLElement>(sel);

    q('[data-close-player]').forEach((b) => b.addEventListener('click', closePlayer));
    q('[data-cancel-reconnect]').forEach((b) =>
      b.addEventListener('click', () => {
        if (playerState.reconnectTimer) clearTimeout(playerState.reconnectTimer);
        playerState.reconnect = null;
        playerState.error = 'Yeniden bağlanma kullanıcı tarafından durduruldu.';
        updatePlayerChrome();
      })
    );
    q('[data-drawer]').forEach((b) =>
      b.addEventListener('click', () => {
        const target = b.dataset.drawer as 'none' | 'settings' | 'channels';
        playerState.drawer = playerState.drawer === target ? 'none' : target;
        playerState.controlsVisible = true;
        updatePlayerChrome();
        if (playerState.drawer === 'none') schedulePlayerHide();
      })
    );
    q('[data-toggle-play]').forEach((b) =>
      b.addEventListener('click', () => {
        const v = document.getElementById('nova-video') as HTMLVideoElement | null;
        if (!v) return;
        if (v.paused) {
          v.play().catch(() => undefined);
          playerState.isPlaying = true;
        } else {
          v.pause();
          playerState.isPlaying = false;
        }
        updatePlayerChrome();
        schedulePlayerHide();
      })
    );
    q('[data-toggle-mute]').forEach((b) =>
      b.addEventListener('click', () => {
        const v = document.getElementById('nova-video') as HTMLVideoElement | null;
        if (!v) return;
        v.muted = !v.muted;
        playerState.isMuted = v.muted;
        updatePlayerChrome();
        schedulePlayerHide();
      })
    );
    q('[data-zap]').forEach((b) =>
      b.addEventListener('click', () => {
        const vis = getVisible();
        if (!playerState.active || vis.channels.length === 0) return;
        const idx = vis.channels.findIndex((c) => c.id === playerState.active!.id);
        const next = vis.channels[(idx + Number(b.dataset.zap) + vis.channels.length) % vis.channels.length];
        playChannel(next);
      })
    );
    q('[data-switch-ch]').forEach((b) =>
      b.addEventListener('click', () => {
        const ch = catalog.liveChannels.find((c) => c.id === b.dataset.switchCh);
        if (ch) playChannel(ch);
      })
    );
    q('[data-seek]').forEach((b) =>
      b.addEventListener('click', () => {
        const v = document.getElementById('nova-video') as HTMLVideoElement | null;
        if (v && Number.isFinite(v.duration)) {
          v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + Number(b.dataset.seek)));
        }
        schedulePlayerHide();
      })
    );
    q('[data-next-ep]').forEach((b) =>
      b.addEventListener('click', () => {
        const nxt = playerState.active?.nextEpisode;
        if (!nxt) return;
        const ser = catalog.series.find((s) => s.id === nxt.seriesId);
        if (ser) playEpisode(ser, nxt.episode, 0);
      })
    );
    q('[data-aspect]').forEach((b) =>
      b.addEventListener('click', () => {
        const mode = b.dataset.aspect as AspectRatioMode;
        persist((prev) => ({ ...prev, visualSettings: { ...prev.visualSettings, aspectRatio: mode } }));
        updatePlayerChrome();
      })
    );
    q('[data-reset-visual]').forEach((b) =>
      b.addEventListener('click', () => {
        persist((prev) => ({ ...prev, visualSettings: { ...DEFAULT_VISUAL_SETTINGS } }));
        updatePlayerChrome();
      })
    );
    chrome.querySelectorAll<HTMLInputElement>('input[data-vis]').forEach((inp) =>
      inp.addEventListener('input', () => {
        const key = inp.dataset.vis as 'brightness' | 'contrast' | 'saturation';
        const val = Number(inp.value);
        persist((prev) => ({
          ...prev,
          visualSettings: { ...prev.visualSettings, [key]: val }
        }));
        syncVideoVisualStyle();
        const lbl = document.getElementById(`lbl-${key}`);
        if (lbl) lbl.textContent = lbl.textContent!.replace(/\(\d+%\)/, `(${val}%)`);
      })
    );
    q('[data-audio]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = Number(b.dataset.audio);
        const v = document.getElementById('nova-video') as WebKitVideo | null;
        if (v?.audioTracks) {
          for (let i = 0; i < v.audioTracks.length; i++) v.audioTracks[i].enabled = i === id;
        }
        playerState.audioTracks = playerState.audioTracks.map((t) => ({ ...t, active: t.id === id }));
        updatePlayerChrome();
      })
    );
    q('[data-sub]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = Number(b.dataset.sub);
        const v = document.getElementById('nova-video') as WebKitVideo | null;
        if (v?.textTracks) {
          for (let i = 0; i < v.textTracks.length; i++) {
            v.textTracks[i].mode = i === id ? 'showing' : 'disabled';
          }
        }
        playerState.subTracks = playerState.subTracks.map((t) => ({ ...t, active: t.id === id }));
        updatePlayerChrome();
      })
    );
    q('[data-pip]').forEach((b) =>
      b.addEventListener('click', () => {
        const v = document.getElementById('nova-video') as WebKitVideo | null;
        if (!v) return;
        if (v.webkitSupportsPresentationMode?.('picture-in-picture')) {
          v.webkitSetPresentationMode?.(v.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
        } else if (document.pictureInPictureEnabled) {
          if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => undefined);
          else v.requestPictureInPicture().catch(() => undefined);
        }
      })
    );
    q('[data-airplay]').forEach((b) =>
      b.addEventListener('click', () => {
        const v = document.getElementById('nova-video') as WebKitVideo | null;
        v?.webkitShowPlaybackTargetPicker?.();
      })
    );
    q('[data-fs]').forEach((b) =>
      b.addEventListener('click', () => {
        const wrap = document.getElementById('nova-player-root');
        if (!document.fullscreenElement && wrap?.requestFullscreen) wrap.requestFullscreen().catch(() => undefined);
        else if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => undefined);
      })
    );
  }

  /* ===================== MODALS (MOVIE DETAIL, SERIES DETAIL, TV'DE BUL) ===================== */
  async function openMovieModal(movieId: string) {
    ui.detailMovieId = movieId;
    renderModals();
    const mov = catalog.movies.find((m) => m.id === movieId);
    const activeSrc = localState.playlists.find((p) => p.id === localState.activePlaylistId);
    const creds = activeSrc ? sessionSecrets[activeSrc.id] : undefined;
    if (mov && !mov.infoLoaded && activeSrc?.type === 'xtream' && creds?.serverUrl && creds.username) {
      ui.loadingMovieInfo = true;
      renderModals();
      try {
        const patch = await fetchXtreamVodInfo({
          serverUrl: creds.serverUrl,
          username: creds.username,
          password: creds.password || '',
          vodId: mov.streamId
        });
        catalog = {
          ...catalog,
          movies: catalog.movies.map((m) => (m.id === movieId ? { ...m, ...patch } : m))
        };
        searchIndex = new CatalogSearchIndex(catalog);
      } catch {
        // Keep genuine stream list fields without fabricating
      } finally {
        ui.loadingMovieInfo = false;
        renderModals();
      }
    }
  }

  async function openSeriesModal(seriesId: string) {
    ui.detailSeriesId = seriesId;
    const ser = catalog.series.find((s) => s.id === seriesId);
    ui.detailSeasonNum = ser?.seasons[0]?.seasonNumber ?? 1;
    renderModals();
    const activeSrc = localState.playlists.find((p) => p.id === localState.activePlaylistId);
    const creds = activeSrc ? sessionSecrets[activeSrc.id] : undefined;
    if (ser && ser.seasons.length === 0 && activeSrc?.type === 'xtream' && creds?.serverUrl && creds.username) {
      ui.loadingSeriesInfo = true;
      renderModals();
      try {
        const { seasons, metaPatch } = await fetchXtreamSeriesInfo({
          serverUrl: creds.serverUrl,
          username: creds.username,
          password: creds.password || '',
          seriesId: ser.seriesId
        });
        catalog = {
          ...catalog,
          series: catalog.series.map((s) => (s.id === seriesId ? { ...s, ...metaPatch, seasons } : s))
        };
        ui.detailSeasonNum = seasons[0]?.seasonNumber ?? 1;
        searchIndex = new CatalogSearchIndex(catalog);
      } catch {
        // ignore
      } finally {
        ui.loadingSeriesInfo = false;
        renderModals();
      }
    }
  }

  function renderModals() {
    let html = '';

    if (ui.detailMovieId) {
      const m = catalog.movies.find((x) => x.id === ui.detailMovieId);
      if (m) {
        const isFav = localState.favoriteVodIds.includes(m.id);
        const inWl = localState.watchlist.some((w) => w.mediaId === m.id);
        const prog = localState.continueWatching[m.id];
        const resumeSec = prog && prog.positionSec > 10 ? prog.positionSec : 0;
        html += `
          <div class="sheet-backdrop" data-close-modal="movie">
            <div class="sheet-card" onclick="event.stopPropagation()">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
                <div>
                  <div style="display:flex;gap:7px;flex-wrap:wrap;margin-bottom:8px">
                    ${m.rating !== undefined && m.rating > 0 ? `<span class="badge accent">IMDb ${m.rating.toFixed(1)}</span>` : ''}
                    ${m.year !== undefined ? `<span class="badge">${m.year}</span>` : ''}
                    ${m.durationMin !== undefined && m.durationMin > 0 ? `<span class="badge">${m.durationMin} dk</span>` : ''}
                    <span class="badge">${esc(formatVersionBadge(m.versionTag))}</span>
                  </div>
                  <h2 style="margin:0 0 4px">${esc(m.title)}</h2>
                  ${m.originalTitle && m.originalTitle !== m.title ? `<div style="font-size:0.86rem;color:var(--text-secondary)">Orijinal Ad: ${esc(m.originalTitle)}</div>` : ''}
                </div>
                <button class="btn-ghost" data-close-modal="movie">${svgIcon('x', 18)}</button>
              </div>
              ${ui.loadingMovieInfo ? `<p style="font-size:0.82rem;color:var(--accent)">Sağlayıcıdan film detayları (get_vod_info) alınıyor...</p>` : ''}
              <p style="color:${m.description ? 'var(--text-secondary)' : 'var(--text-muted)'};line-height:1.6;margin:12px 0">
                ${esc(m.description || 'Sağlayıcı bu içerik için Türkçe açıklama metni sunmamış.')}
              </p>
              <div style="display:flex;flex-direction:column;gap:4px;font-size:0.83rem;color:var(--text-secondary)">
                <div>Kategori: <strong style="color:var(--text-primary)">${esc(m.categoryName)}</strong> (Sıra #${m.providerOrder})</div>
                ${m.genres?.length ? `<div>Tür: ${esc(m.genres.join(', '))}</div>` : ''}
                ${m.director ? `<div>Yönetmen: <strong style="color:var(--text-primary)">${esc(m.director)}</strong></div>` : ''}
                ${m.cast?.length ? `<div>Oyuncular: ${esc(m.cast.join(', '))}</div>` : ''}
              </div>
              <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:18px">
                ${
                  resumeSec > 0
                    ? `<button class="btn-primary" data-play-mov="${m.id}:${resumeSec}">${svgIcon('play', 16, '#031518')} <span>Devam Et (${Math.floor(resumeSec / 60)}:${String(Math.floor(resumeSec % 60)).padStart(2, '0')})</span></button>
                       <button class="btn-ghost" data-play-mov="${m.id}:0">Baştan İzle</button>`
                    : `<button class="btn-primary" data-play-mov="${m.id}:0">${svgIcon('play', 16, '#031518')} <span>Filmi Başlat</span></button>`
                }
                <button class="btn-ghost ${inWl ? 'active' : ''}" data-toggle-wl="movie:${m.id}">${inWl ? svgIcon('bookmarkFill', 15) : svgIcon('bookmark', 15)} <span>${inWl ? 'İzleme Listemde' : 'İzleme Listeme Ekle'}</span></button>
                <button class="btn-ghost ${isFav ? 'active' : ''}" data-fav-vod="${m.id}">${isFav ? svgIcon('starFill', 15) : svgIcon('star', 15)} <span>${isFav ? 'Favorilerde' : 'Favori'}</span></button>
                <button class="btn-ghost" data-open-tvf="movie:${m.id}">${svgIcon('tv', 15, 'var(--accent)')} <span>TV’de Bul</span></button>
              </div>
            </div>
          </div>
        `;
      }
    }

    if (ui.detailSeriesId) {
      const s = catalog.series.find((x) => x.id === ui.detailSeriesId);
      if (s) {
        const inWl = localState.watchlist.some((w) => w.mediaId === s.id);
        const curSeason = s.seasons.find((sn) => sn.seasonNumber === ui.detailSeasonNum) || s.seasons[0];
        html += `
          <div class="sheet-backdrop" data-close-modal="series">
            <div class="sheet-card" onclick="event.stopPropagation()">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
                <div>
                  <div style="display:flex;gap:7px;flex-wrap:wrap;margin-bottom:8px">
                    ${s.rating !== undefined && s.rating > 0 ? `<span class="badge accent">IMDb ${s.rating.toFixed(1)}</span>` : ''}
                    ${s.year !== undefined ? `<span class="badge">${s.year}</span>` : ''}
                    ${s.seasons.length > 0 ? `<span class="badge">${s.seasons.length} Sezon</span>` : ''}
                  </div>
                  <h2 style="margin:0 0 4px">${esc(s.title)}</h2>
                  ${s.originalTitle && s.originalTitle !== s.title ? `<div style="font-size:0.86rem;color:var(--text-secondary)">Orijinal Ad: ${esc(s.originalTitle)}</div>` : ''}
                </div>
                <button class="btn-ghost" data-close-modal="series">${svgIcon('x', 18)}</button>
              </div>
              ${s.description ? `<p style="color:var(--text-secondary);line-height:1.55;margin:10px 0">${esc(s.description)}</p>` : ''}
              <div style="display:flex;flex-direction:column;gap:4px;font-size:0.82rem;color:var(--text-secondary);margin-bottom:12px">
                ${s.director ? `<div>Yönetmen: <strong style="color:var(--text-primary)">${esc(s.director)}</strong></div>` : ''}
                ${s.cast?.length ? `<div>Oyuncular: ${esc(s.cast.join(', '))}</div>` : ''}
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">
                <button class="btn-ghost ${inWl ? 'active' : ''}" data-toggle-wl="series:${s.id}">${inWl ? svgIcon('bookmarkFill', 15) : svgIcon('bookmark', 15)} <span>${inWl ? 'İzleme Listemde' : 'İzleme Listeme Ekle'}</span></button>
                <button class="btn-ghost" data-open-tvf="series:${s.id}">${svgIcon('tv', 15, 'var(--accent)')} <span>TV’de Bul</span></button>
              </div>
              ${
                ui.loadingSeriesInfo
                  ? `<div class="panel">Sezon ve bölümler (get_series_info) yükleniyor...</div>`
                  : s.seasons.length === 0
                    ? `<div class="panel" style="color:var(--text-secondary)">Bu dizi için henüz bölüm listesi bulunmuyor.</div>`
                    : `<div class="pill-row">
                        ${s.seasons
                          .map(
                            (sn) =>
                              `<button class="pill ${curSeason?.seasonNumber === sn.seasonNumber ? 'active' : ''}" data-pick-sn="${sn.seasonNumber}">${esc(sn.title)} (${sn.episodes.length})</button>`
                          )
                          .join('')}
                      </div>
                      <div style="display:flex;flex-direction:column;gap:8px">
                        ${(curSeason?.episodes ?? [])
                          .map((ep) => {
                            const prog = localState.continueWatching[ep.id];
                            const pct = prog && prog.durationSec > 0 ? Math.min(100, Math.round((prog.positionSec / prog.durationSec) * 100)) : 0;
                            return `<button class="channel-card" data-play-ep="${s.id}:${ep.id}">
                              <div class="channel-logo" style="width:42px;height:42px;font-size:0.8rem">B${ep.episodeNum}</div>
                              <div style="flex:1;min-width:0">
                                <div style="font-weight:700;font-size:0.92rem">${ep.episodeNum}. ${esc(ep.title)}</div>
                                <div style="font-size:0.78rem;color:var(--text-secondary);margin-top:2px">${esc(ep.description || '')}${ep.durationMin ? ` • ${ep.durationMin} dk` : ''}</div>
                                ${pct > 0 ? `<div class="epg-bar"><span style="width:${pct}%"></span></div>` : ''}
                              </div>
                              ${svgIcon('play', 16, 'var(--accent)')}
                            </button>`;
                          })
                          .join('')}
                      </div>`
              }
            </div>
          </div>
        `;
      }
    }

    if (ui.tvFinder) {
      const res = buildTvFinderResult(catalog, ui.tvFinder.target, {
        sortMode: ui.tvFinder.sortMode,
        overrideCategoryId: ui.tvFinder.overrideCategoryId
      });
      if (res) {
        const rootName = res.kind === 'live' ? 'Canlı TV' : res.kind === 'movie' ? 'Filmler' : 'Diziler';
        const sortLabel =
          res.sortMode === 'provider'
            ? 'Sağlayıcı sırası'
            : res.sortMode === 'alpha'
              ? 'Alfabetik sıra (A-Z)'
              : 'Eklenme tarihi sırası';
        const pp = res.primaryPlacement;

        html += `
          <div class="sheet-backdrop" data-close-modal="tvf">
            <div class="sheet-card" onclick="event.stopPropagation()">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">
                    <span class="badge accent">${svgIcon('tv', 12)} TV’de Bul · MK IPTV Yardımcı</span>
                    <span class="badge">${esc(res.versionBadge)}</span>
                  </div>
                  <h2 style="margin:0 0 4px;font-size:1.28rem">${esc(res.cleanTitle)}${res.year ? ` (${res.year})` : ''}</h2>
                  ${res.originalTitle && res.originalTitle !== res.cleanTitle ? `<div style="font-size:0.84rem;color:var(--text-secondary);margin-bottom:4px">Orijinal Ad: ${esc(res.originalTitle)}</div>` : ''}
                  <div style="font-size:0.8rem;color:var(--text-muted)">Sağlayıcıdaki Orijinal Ad: <strong style="color:var(--text-primary)">${esc(res.providerName)}</strong></div>
                </div>
                <button class="btn-ghost" data-close-modal="tvf">${svgIcon('x', 18)}</button>
              </div>

              <div style="margin-top:14px">
                <div style="font-size:0.78rem;color:var(--text-secondary);margin-bottom:7px">Televizyondaki Sıralama Düzeni</div>
                <div class="pill-row" style="margin-bottom:10px">
                  <button class="pill ${res.sortMode === 'provider' ? 'active' : ''}" data-tvf-sort="provider">Sağlayıcı Sırası</button>
                  <button class="pill ${res.sortMode === 'alpha' ? 'active' : ''}" data-tvf-sort="alpha">Alfabetik (A-Z)</button>
                  <button class="pill ${res.sortMode === 'added' ? 'active' : ''}" data-tvf-sort="added">Eklenme Tarihi</button>
                </div>
              </div>

              <div style="padding:14px 16px;border-radius:16px;background:rgba(20,224,210,0.08);border:1px solid var(--border-strong);display:flex;flex-direction:column;gap:8px">
                <div style="display:flex;align-items:center;gap:8px;font-size:0.9rem;font-weight:700">
                  ${svgIcon('folder', 16, 'var(--accent)')}
                  <span>${rootName} → ${esc(pp.categoryName)}</span>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:10px;font-size:0.84rem;color:var(--text-secondary)">
                  <span>Kategori No: <strong style="color:var(--text-primary)">#${pp.categoryOrder}</strong>${pp.providerCategoryId ? ` (ID: ${esc(pp.providerCategoryId)})` : ''}</span>
                  <span>•</span>
                  <span style="display:inline-flex;align-items:center;gap:5px">${svgIcon('pin', 14, 'var(--accent)')} ${sortLabel}: <strong style="color:var(--accent);font-size:0.96rem">${pp.position} / ${pp.totalInCategory}</strong></span>
                </div>
                ${res.sortMode === 'added' && !pp.hasCompleteTimestamps ? `<div style="font-size:0.76rem;color:var(--warning)">Bazı içerikler için sağlayıcı eklenme tarihi sunmamış; tarihi olmayanlar sağlayıcı sırasıyla korunur.</div>` : ''}
              </div>

              <div style="margin-top:14px">
                <div style="font-size:0.8rem;font-weight:700;color:var(--text-secondary);margin-bottom:6px">Komşu İçerikler (Önceki 3 ve Sonraki 3)</div>
                <div class="tv-neighbor-list">
                  ${pp.neighbors
                    .map(
                      (nb) => `
                    <div class="tv-neighbor-row${nb.isTarget ? ' target' : ''}">
                      <span class="tv-neighbor-pos">${nb.position}.</span>
                      <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(nb.providerName)}</span>
                      ${nb.isTarget ? '<span class="badge accent">Hedef</span>' : ''}
                    </div>`
                    )
                    .join('')}
                </div>
              </div>

              ${
                res.otherCategories.length > 0
                  ? `<div style="margin-top:14px">
                      <div style="font-size:0.8rem;font-weight:700;color:var(--text-secondary);margin-bottom:8px">Bulunduğu Diğer Kategoriler (${res.otherCategories.length})</div>
                      <div style="display:flex;flex-wrap:wrap;gap:8px">
                        ${res.otherCategories
                          .map(
                            (oc) =>
                              `<button class="btn-ghost" data-tvf-cat="${oc.categoryId}">${svgIcon('folder', 14)} <span>${esc(oc.categoryName)} (${oc.position} / ${oc.totalInCategory})</span></button>`
                          )
                          .join('')}
                      </div>
                    </div>`
                  : ''
              }

              ${
                res.versions.length > 1
                  ? `<div style="margin-top:14px">
                      <div style="font-size:0.8rem;font-weight:700;color:var(--text-secondary);margin-bottom:8px;display:flex;align-items:center;gap:6px">${svgIcon('layers', 14, 'var(--accent)')} <span>Farklı Yayın Versiyonları (${res.versions.length})</span></div>
                      <div style="display:flex;flex-direction:column;gap:6px">
                        ${res.versions
                          .map(
                            (ver) =>
                              `<button class="btn-ghost ${ver.id === res.targetId ? 'active' : ''}" data-tvf-ver="${ver.kind}:${ver.id}" style="justify-content:space-between;text-align:left;padding:8px 12px">
                                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(ver.providerName)}</span>
                                <span class="badge accent" style="flex-shrink:0">${esc(ver.versionBadge)} · ${esc(ver.categoryName)}</span>
                              </button>`
                          )
                          .join('')}
                      </div>
                    </div>`
                  : ''
              }

              <div style="margin-top:16px;padding:11px 13px;border-radius:12px;background:var(--bg-elevated);border:1px solid var(--border-subtle);display:flex;gap:10px;align-items:flex-start;font-size:0.77rem;color:var(--text-secondary);line-height:1.45">
                ${svgIcon('info', 16, 'var(--accent)')}
                <span>Samsung TV’deki MK IPTV uygulamasının aktif sıralama düzeni veya gizli kategori ayarları doğrulanmadan kesin sıra numarası garanti edilemez; yukarıdan sıralama düzenini seçerek komşu 3 içerikle doğrulayabilirsiniz.</span>
              </div>

              <div style="display:flex;gap:10px;margin-top:16px">
                <button class="btn-primary" data-tvf-play="${res.kind}:${res.targetId}">${svgIcon('play', 16, '#031518')} <span>Telefonda Oynat</span></button>
                <button class="btn-ghost" data-close-modal="tvf">Kapat</button>
              </div>
            </div>
          </div>
        `;
      }
    }

    if (ui.externalPlayerMedia) {
      const em = ui.externalPlayerMedia;
      const isSc = isShortcutManagedStream(em.streamUrl);
      const extPlayers: Array<{ id: ExternalPlayerId; label: string; desc: string }> = [
        {
          id: 'vlc',
          label: 'VLC ile Güvenli İzle',
          desc: 'Ücretsiz & reklamsız • HTTP HLS, MKV, 4K HEVC, çoklu ses & altyazı, AirPlay'
        },
        {
          id: 'outplayer',
          label: 'Outplayer ile Güvenli İzle',
          desc: 'Ücretsiz & reklamsız • iOS 932pt tam ekran, PiP (Resim İçinde Resim), hızlı geçiş'
        },
        {
          id: 'infuse',
          label: 'Infuse ile Güvenli İzle',
          desc: 'Harici iOS medya oynatıcı bağlantısı'
        }
      ];
      html += `
        <div class="modal-backdrop">
          <div class="modal-sheet">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px">
              <div>
                <span class="badge accent">iPhone Hibrit Oynatıcı Köprüsü</span>
                <h3 style="margin:6px 0 2px;font-size:1.1rem">${esc(em.title)}</h3>
                ${em.subtitle ? `<div style="font-size:0.82rem;color:var(--text-secondary)">${esc(em.subtitle)}</div>` : ''}
              </div>
              <button class="btn-ghost" data-close-modal="extplayer" aria-label="Kapat">${svgIcon('x', 16)}</button>
            </div>
            <div class="panel" style="margin-bottom:14px;font-size:0.84rem;line-height:1.5">
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;color:var(--accent);font-weight:700">
                ${svgIcon('shield', 16, 'var(--accent)')}
                <span>Aktif Bağlantı Kontrollü HTTP Oynatma (${esc(SHORTCUT_NAMES.safePlay)})</span>
              </div>
              <span style="color:var(--text-secondary)">Seçtiğiniz oynatıcıya dokunduğunuzda iPhone Kısayolu önce sağlayıcıdaki anlık <strong>aktif bağlantı sayısını (0/1)</strong> kontrol eder; TV açık veya durum bilinmiyorsa yayını engeller, uygunsa şifreyi tarayıcıya hiç sokmadan doğrudan oynatıcıda tam ekran açar.</span>
            </div>
            <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px">
              ${extPlayers
                .map((pl) => {
                  const scHref = buildShortcutSafePlayUrl(em, pl.id);
                  const dirHref = !isSc ? buildDirectExternalPlayerUrl(em.streamUrl, pl.id, em.title) : null;
                  const href = scHref || dirHref;
                  if (!href) return '';
                  return `<a href="${esc(href)}" class="${pl.id === 'vlc' ? 'btn-primary' : 'btn-ghost'}" style="display:flex;justify-content:space-between;align-items:center;padding:12px 14px;text-decoration:none;height:auto">
                    <div style="text-align:left">
                      <div style="font-weight:700;font-size:0.93rem;display:flex;align-items:center;gap:7px">
                        ${svgIcon('play', 14, pl.id === 'vlc' ? '#031518' : 'var(--accent)')}
                        <span>${esc(pl.label)}</span>
                      </div>
                      <div style="font-size:0.76rem;opacity:0.84;marginTop:3px;font-weight:500">${esc(pl.desc)}</div>
                    </div>
                  </a>`;
                })
                .join('')}
            </div>
            <button class="btn-ghost" style="width:100%" data-close-modal="extplayer">Kapat</button>
          </div>
        </div>
      `;
    }

    if (ui.blockedGuard) {
      const { decision, media } = ui.blockedGuard;
      const connBadge =
        decision.activeConnections !== null && decision.maxConnections !== null
          ? `Aktif Bağlantı: ${decision.activeConnections} / ${decision.maxConnections}`
          : 'Aktif Bağlantı: Doğrulanamadı (Bilinmiyor)';
      const scVlc = decision.reason === 'unknown_connection_state' ? buildShortcutSafePlayUrl(media, 'vlc') : null;
      const scOut = decision.reason === 'unknown_connection_state' ? buildShortcutSafePlayUrl(media, 'outplayer') : null;

      html += `
        <div class="modal-backdrop" data-guard-modal="1">
          <div class="modal-sheet">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px">
              <div>
                <span class="badge" style="color:var(--danger);border-color:rgba(244,63,94,0.45)">Yayın Güvenlik Kilidi</span>
                <h3 style="margin:6px 0 0;font-size:1.08rem">${esc(decision.title)}</h3>
              </div>
              <button class="btn-ghost" data-close-modal="guard" aria-label="Kapat">${svgIcon('x', 16)}</button>
            </div>
            <div class="panel" style="margin-bottom:14px;background:rgba(244,63,94,0.09);border-color:rgba(244,63,94,0.35)">
              <div style="font-size:0.84rem;color:var(--text-secondary);margin-bottom:6px">
                İstenen Yayın: <strong style="color:var(--text-primary)">${esc(media.title)}</strong>
              </div>
              <div style="font-size:0.9rem;line-height:1.5;color:var(--text-primary)">${esc(decision.message)}</div>
              <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
                <span class="badge">${esc(connBadge)}</span>
                <span class="badge">Fail-Closed Koruma Aktif</span>
              </div>
            </div>
            <p style="margin:0 0 14px;font-size:0.8rem;color:var(--text-muted);line-height:1.45">
              Televizyondaki (ör. MK IPTV) açık yayını kapattıktan veya ağ bağlantınızı kontrol ettikten sonra yeniden doğrulama yapabilirsiniz. Doğrulama geçmeden sunucuya hiçbir medya akış isteği gönderilmez.
            </p>
            ${
              scVlc || scOut
                ? `<div class="panel" style="margin-bottom:14px;font-size:0.81rem">
                    <strong style="display:block;margin-bottom:8px;color:var(--accent)">HTTP Sağlayıcı için iPhone Kısayol Köprüsü (Cihaz İçi Bağlantı Kontrollü):</strong>
                    <div style="display:flex;gap:8px;flex-wrap:wrap">
                      ${scVlc ? `<a href="${esc(scVlc)}" class="btn-ghost" style="text-decoration:none">Kısayol + VLC ile Dene</a>` : ''}
                      ${scOut ? `<a href="${esc(scOut)}" class="btn-ghost" style="text-decoration:none">Kısayol + Outplayer ile Dene</a>` : ''}
                    </div>
                  </div>`
                : ''
            }
            <div style="display:flex;gap:10px;flex-wrap:wrap">
              <button class="btn-primary" data-recheck-guard="1" ${ui.checkingGuard ? 'disabled' : ''}>
                ${svgIcon('refresh', 15, '#031518')}
                <span>${ui.checkingGuard ? 'Kontrol Ediliyor...' : 'Tekrar Kontrol Et ve İzle'}</span>
              </button>
              <button class="btn-ghost" data-close-modal="guard">Vazgeç</button>
            </div>
          </div>
        </div>
      `;
    }

    modalMount.innerHTML = html;
    bindModalEvents();
  }

  function bindModalEvents() {
    const q = (sel: string) => modalMount.querySelectorAll<HTMLElement>(sel);
    q('[data-close-modal]').forEach((b) =>
      b.addEventListener('click', () => {
        const which = b.dataset.closeModal;
        if (which === 'tvf') ui.tvFinder = null;
        else if (which === 'movie') ui.detailMovieId = null;
        else if (which === 'series') ui.detailSeriesId = null;
        else if (which === 'guard') ui.blockedGuard = null;
        else if (which === 'extplayer') ui.externalPlayerMedia = null;
        renderModals();
      })
    );
    q('[data-recheck-guard]').forEach((b) =>
      b.addEventListener('click', () => {
        if (ui.blockedGuard) {
          void openPlayer(ui.blockedGuard.media);
        }
      })
    );
    q('[data-play-mov]').forEach((b) =>
      b.addEventListener('click', () => {
        const [id, secStr] = b.dataset.playMov!.split(':');
        const mov = catalog.movies.find((m) => m.id === id);
        ui.detailMovieId = null;
        renderModals();
        if (mov) playMovie(mov, Number(secStr) || 0);
      })
    );
    q('[data-fav-vod]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.dataset.favVod!;
        persist((prev) => ({
          ...prev,
          favoriteVodIds: prev.favoriteVodIds.includes(id)
            ? prev.favoriteVodIds.filter((x) => x !== id)
            : [...prev.favoriteVodIds, id]
        }));
        renderModals();
      })
    );
    q('[data-toggle-wl]').forEach((b) =>
      b.addEventListener('click', () => {
        const [kind, id] = b.dataset.toggleWl!.split(':') as ['movie' | 'series' | 'live', string];
        const safe =
          kind === 'movie'
            ? catalog.movies.find((m) => m.id === id)?.isKidsSafe
            : catalog.series.find((s) => s.id === id)?.isKidsSafe;
        persist((prev) => ({
          ...prev,
          watchlist: prev.watchlist.some((w) => w.mediaId === id)
            ? prev.watchlist.filter((w) => w.mediaId !== id)
            : [{ mediaId: id, kind, addedAt: Date.now(), isKidsSafe: safe }, ...prev.watchlist]
        }));
        renderModals();
        if (ui.tab === 'home') renderHomeBodyOnly();
      })
    );
    q('[data-open-tvf]').forEach((b) =>
      b.addEventListener('click', () => {
        const [kind, id] = b.dataset.openTvf!.split(':') as ['live' | 'movie' | 'series', string];
        ui.tvFinder = { target: { kind, id }, sortMode: 'provider' };
        renderModals();
      })
    );
    q('[data-pick-sn]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.detailSeasonNum = Number(b.dataset.pickSn);
        renderModals();
      })
    );
    q('[data-play-ep]').forEach((b) =>
      b.addEventListener('click', () => {
        const [sid, eid] = b.dataset.playEp!.split(':');
        const ser = catalog.series.find((s) => s.id === sid);
        const ep = ser?.seasons.flatMap((sn) => sn.episodes).find((e) => e.id === eid);
        const resume = ep ? localState.continueWatching[ep.id]?.positionSec : undefined;
        ui.detailSeriesId = null;
        renderModals();
        if (ser && ep) playEpisode(ser, ep, resume);
      })
    );
    q('[data-tvf-sort]').forEach((b) =>
      b.addEventListener('click', () => {
        if (ui.tvFinder) {
          ui.tvFinder.sortMode = b.dataset.tvfSort as TvFinderSortMode;
          renderModals();
        }
      })
    );
    q('[data-tvf-cat]').forEach((b) =>
      b.addEventListener('click', () => {
        if (ui.tvFinder) {
          ui.tvFinder.overrideCategoryId = b.dataset.tvfCat;
          renderModals();
        }
      })
    );
    q('[data-tvf-ver]').forEach((b) =>
      b.addEventListener('click', () => {
        const [kind, id] = b.dataset.tvfVer!.split(':') as ['live' | 'movie' | 'series', string];
        if (ui.tvFinder) {
          ui.tvFinder.target = { kind, id };
          ui.tvFinder.overrideCategoryId = undefined;
          renderModals();
        }
      })
    );
    q('[data-tvf-play]').forEach((b) =>
      b.addEventListener('click', () => {
        const [kind, id] = b.dataset.tvfPlay!.split(':') as ['live' | 'movie' | 'series', string];
        ui.tvFinder = null;
        renderModals();
        if (kind === 'live') {
          const ch = catalog.liveChannels.find((c) => c.id === id);
          if (ch) playChannel(ch);
        } else if (kind === 'movie') {
          const mov = catalog.movies.find((m) => m.id === id);
          if (mov) playMovie(mov, localState.continueWatching[mov.id]?.positionSec);
        } else {
          void openSeriesModal(id);
        }
      })
    );
  }

  /* ===================== ISOLATED GLOBAL SEARCH RESULTS RENDERER ===================== */
  function recordSearchTerm(term: string) {
    const clean = term.trim();
    if (clean.length < 2) return;
    persist((prev) => ({
      ...prev,
      searchHistory: [
        { query: clean, timestamp: Date.now(), isKidsSafeContext: prev.kidsProfile.enabled },
        ...prev.searchHistory.filter((h) => h.query.toLowerCase() !== clean.toLowerCase())
      ].slice(0, 12)
    }));
  }

  function renderPosterCard(
    kind: 'movie' | 'series',
    item: VodMovie | SeriesItem,
    extraClass = '',
    fixedHeightPx?: number
  ): string {
    const prog = kind === 'movie' ? localState.continueWatching[item.id] : undefined;
    const pct =
      prog && prog.durationSec > 0
        ? Math.min(100, Math.round((prog.positionSec / prog.durationSec) * 100))
        : 0;
    const attr = kind === 'movie' ? `data-open-mov="${item.id}"` : `data-open-ser="${item.id}"`;
    const sub =
      kind === 'movie'
        ? `${formatVersionBadge(item.versionTag)}${item.durationMin ? ` • ${item.durationMin} dk` : ''}`
        : `${item.categoryName}${item.year ? ` • ${item.year}` : ''}`;
    const styleAttr = fixedHeightPx ? ` style="height:${fixedHeightPx}px"` : '';

    return `
      <button type="button" class="poster-card ${extraClass}" ${attr}${styleAttr}>
        <div class="poster-art" style="background:radial-gradient(circle at 80% 18%,${item.accentColor || '#14E0D2'}44,transparent 56%),linear-gradient(165deg,#14283b 0%,#070d15 100%)">
          ${item.poster ? `<img src="${esc(item.poster)}" alt="${esc(item.title)}" loading="lazy">` : ''}
          <div style="position:relative;z-index:2;display:flex;justify-content:space-between;gap:4px">
            ${item.rating !== undefined && item.rating > 0 ? `<span class="badge accent">IMDb ${item.rating.toFixed(1)}</span>` : '<span></span>'}
            ${
              kind === 'series' && 'seasons' in item && item.seasons.length > 0
                ? `<span class="badge">${item.seasons.length} Sezon</span>`
                : item.year !== undefined
                  ? `<span class="badge">${item.year}</span>`
                  : ''
            }
          </div>
          ${!item.poster ? `<div class="poster-art-title">${esc(item.title)}</div>` : ''}
        </div>
        <div class="poster-meta">
          <div class="poster-title">${esc(item.title)}</div>
          <div class="poster-sub">${esc(sub)}</div>
          ${pct > 0 ? `<div class="epg-bar"><span style="width:${pct}%"></span></div>` : ''}
        </div>
      </button>
    `;
  }

  /**
   * Updates ONLY `#nova-home-dynamic-region` (never touching `<input id="nova-global-input">`!)
   * so typing in global search NEVER causes full-app re-renders or focus jumps.
   */
  function renderHomeBodyOnly() {
    const region = document.getElementById('nova-home-dynamic-region');
    if (!region) return;

    const clearBtn = document.getElementById('nova-global-clear');
    if (clearBtn) clearBtn.style.display = ui.globalQuery ? 'inline-flex' : 'none';

    const vis = getVisible();
    const trimmed = ui.globalQuery.trim();
    const kidsOnly = localState.kidsProfile.enabled;

    if (trimmed) {
      const resp = searchIndex.search(trimmed, {
        filterKind: ui.searchKind,
        qualityFilter: ui.searchQuality,
        kidsOnly,
        hiddenCategoryIds: localState.hiddenCategoryIds,
        limit: 60
      });

      const kindFilters: Array<[SearchFilterKind, string]> = [
        ['all', 'Tümü'],
        ['movie', 'Filmler'],
        ['series', 'Diziler'],
        ['live', 'Canlı TV']
      ];
      const qualFilters: Array<[SearchQualityFilter, string]> = [
        ['all', 'Tüm Versiyonlar'],
        ['4K', '4K UHD'],
        ['1080p', '1080p'],
        ['dublaj', 'Türkçe Dublaj / Dual'],
        ['altyazi', 'Altyazılı']
      ];

      region.innerHTML = `
        <div class="pill-row" style="margin-bottom:8px">
          ${kindFilters.map(([id, lbl]) => `<button class="pill ${ui.searchKind === id ? 'active' : ''}" data-skind="${id}">${lbl}</button>`).join('')}
        </div>
        <div class="pill-row">
          ${qualFilters.map(([id, lbl]) => `<button class="pill ${ui.searchQuality === id ? 'active' : ''}" data-squal="${id}">${lbl}</button>`).join('')}
        </div>
        <div class="section-head" style="margin-top:8px">
          <h3>Arama Sonuçları (${resp.totalGroups} başlık${resp.totalVariants > resp.totalGroups ? ` · ${resp.totalVariants} versiyon` : ''})</h3>
          <span style="font-size:0.76rem;color:var(--text-muted)">${resp.elapsedMs} ms</span>
        </div>
        ${
          resp.results.length === 0
            ? `<div class="panel" style="color:var(--text-secondary)">“${esc(ui.globalQuery)}” ile eşleşen içerik bulunamadı.</div>`
            : `<div style="display:flex;flex-direction:column;gap:10px">
                ${resp.results
                  .map((g) => {
                    const p = g.primary;
                    const kLbl = g.kind === 'live' ? 'Canlı TV' : g.kind === 'movie' ? 'Film' : 'Dizi';
                    const kIco = g.kind === 'live' ? svgIcon('tv', 12) : g.kind === 'movie' ? svgIcon('film', 12) : svgIcon('clapper', 12);
                    const openAttr =
                      p.kind === 'live'
                        ? `data-play-ch="${p.id}"`
                        : p.kind === 'movie'
                          ? `data-open-mov="${p.id}"`
                          : `data-open-ser="${p.id}"`;
                    return `
                      <div class="search-result-card">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
                          <div style="min-width:0;flex:1">
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:5px">
                              <span class="badge accent">${kIco} ${kLbl}</span>
                              ${g.matchType === 'exact' ? `<span class="badge" style="color:var(--success)">Tam Eşleşme</span>` : ''}
                              ${p.year ? `<span class="badge">${p.year}</span>` : ''}
                              ${p.rating !== undefined ? `<span class="badge">IMDb ${p.rating.toFixed(1)}</span>` : ''}
                              ${g.variants.length > 1 ? `<span class="badge accent">${svgIcon('layers', 11)} ${g.variants.length} Versiyon</span>` : ''}
                            </div>
                            <div style="font-weight:800;font-size:1.01rem">
                              ${esc(p.title)}${p.originalTitle && p.originalTitle !== p.title ? ` <span style="font-weight:500;color:var(--text-secondary);font-size:0.87rem">(${esc(p.originalTitle)})</span>` : ''}
                            </div>
                            <div style="font-size:0.79rem;color:var(--text-secondary);margin-top:3px">${esc(p.categoryName)} • Sağlayıcı sırası: #${p.providerOrder}</div>
                          </div>
                          <div style="display:flex;gap:8px;flex-shrink:0">
                            <button class="btn-ghost" data-open-tvf="${p.kind}:${p.id}" data-rec-search="1">${svgIcon('tv', 15, 'var(--accent)')} <span>TV’de Bul</span></button>
                            <button class="btn-primary" style="min-height:40px;padding:0 14px" ${openAttr} data-rec-search="1">${svgIcon('play', 14, '#031518')} <span>${g.kind === 'live' ? 'İzle' : 'Detay'}</span></button>
                          </div>
                        </div>
                        ${
                          g.variants.length > 1
                            ? `<div style="display:flex;flex-wrap:wrap;gap:7px;padding-top:8px;border-top:1px solid var(--border-subtle)">
                                ${g.variants
                                  .map((v) => {
                                    const vAttr =
                                      v.kind === 'live'
                                        ? `data-play-ch="${v.id}"`
                                        : v.kind === 'movie'
                                          ? `data-open-mov="${v.id}"`
                                          : `data-open-ser="${v.id}"`;
                                    return `<div style="display:inline-flex;align-items:center;gap:5px;padding:4px 6px 4px 10px;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-subtle);font-size:0.77rem">
                                      <button ${vAttr} data-rec-search="1" style="font-weight:600">${esc(v.versionBadge)} · ${esc(v.categoryName)}</button>
                                      <button data-open-tvf="${v.kind}:${v.id}" data-rec-search="1" style="padding:2px 6px;border-radius:6px;background:var(--accent-soft);color:var(--accent);font-weight:700;font-size:0.7rem">TV</button>
                                    </div>`;
                                  })
                                  .join('')}
                              </div>`
                            : ''
                        }
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      `;
      bindDynamicRegionEvents(region);
      return;
    }

    // Idle Cinematic Home Page
    const visHistory = localState.searchHistory.filter((h) => !kidsOnly || h.isKidsSafeContext).slice(0, 10);
    const heroMov = vis.movies[0];
    const heroCh = vis.channels[0];
    const favChannels = localState.favoriteChannelIds
      .map((id) => vis.channels.find((c) => c.id === id))
      .filter((c): c is LiveChannel => Boolean(c));
    const recentMovies = [...vis.movies].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)).slice(0, 14);
    const recentSeries = [...vis.series].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)).slice(0, 14);
    const inHeroWl = heroMov ? localState.watchlist.some((w) => w.mediaId === heroMov.id) : false;

    const wlCards = vis.watchlist
      .map((w) => {
        if (w.kind === 'movie') {
          const m = vis.movies.find((x) => x.id === w.mediaId);
          return m ? renderPosterCard('movie', m, 'rail-poster') : '';
        }
        if (w.kind === 'series') {
          const s = vis.series.find((x) => x.id === w.mediaId);
          return s ? renderPosterCard('series', s, 'rail-poster') : '';
        }
        return '';
      })
      .filter(Boolean);

    region.innerHTML = `
      ${
        visHistory.length > 0
          ? `<div style="margin-bottom:16px">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:7px">
                <span style="font-size:0.78rem;color:var(--text-secondary);display:inline-flex;align-items:center;gap:5px">${svgIcon('clock', 13)} Son Aramalar</span>
                <button data-clear-shist="1" style="font-size:0.75rem;color:var(--text-muted);display:inline-flex;align-items:center;gap:4px">${svgIcon('trash', 12)} Geçmişi Temizle</button>
              </div>
              <div class="pill-row" style="margin-bottom:4px">
                ${visHistory
                  .map(
                    (h) => `<div class="pill" style="padding-right:8px">
                      <button data-apply-shist="${esc(h.query)}" style="font-weight:600">${esc(h.query)}</button>
                      <button data-del-shist="${esc(h.query)}" style="color:var(--text-muted);display:grid;place-items:center">${svgIcon('x', 13)}</button>
                    </div>`
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }

      <section class="hero-card">
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <span class="badge accent">SİNEMATİK VİTRİN</span>
          <span class="badge">${esc(catalog.sourceName)}</span>
          ${heroMov?.rating !== undefined ? `<span class="badge accent">IMDb ${heroMov.rating.toFixed(1)}</span>` : ''}
          ${heroMov?.year !== undefined ? `<span class="badge">${heroMov.year}</span>` : ''}
          ${heroMov ? `<span class="badge">${esc(formatVersionBadge(heroMov.versionTag))}</span>` : ''}
        </div>
        <h2>${esc(heroMov ? heroMov.title : heroCh?.name || 'NOVA TV 2.0')}</h2>
        ${heroMov?.originalTitle && heroMov.originalTitle !== heroMov.title ? `<div style="font-size:0.88rem;color:var(--accent);font-weight:600">${esc(heroMov.originalTitle)}</div>` : ''}
        <p>${esc(heroMov?.description || 'Özel tam ekran video kontrolleri, TV’de Bul asistanı, canlı EPG rehberi ve reklamsız kişisel IPTV deneyimi.')}</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">
          ${
            heroMov
              ? `<button class="btn-primary" data-open-mov="${heroMov.id}">${svgIcon('play', 16, '#031518')} <span>Şimdi İzle</span></button>
                 <button class="btn-ghost ${inHeroWl ? 'active' : ''}" data-home-wl="movie:${heroMov.id}">${inHeroWl ? svgIcon('bookmarkFill', 15) : svgIcon('bookmark', 15)} <span>${inHeroWl ? 'İzleme Listemde' : 'İzleme Listem'}</span></button>
                 <button class="btn-ghost" data-open-tvf="movie:${heroMov.id}">${svgIcon('tv', 15, 'var(--accent)')} <span>TV’de Bul</span></button>`
              : ''
          }
          ${heroCh ? `<button class="btn-ghost" data-play-ch="${heroCh.id}">Canlı Yayına Geç</button>` : ''}
        </div>
      </section>

      ${
        vis.continueList.length > 0
          ? `<div class="section-head"><h3>${svgIcon('clock', 17, 'var(--accent)')} Kaldığın Yerden Devam Et</h3></div>
             <div class="rail">
               ${vis.continueList
                 .map((item) => {
                   const pct = item.durationSec > 0 ? Math.min(100, Math.round((item.positionSec / item.durationSec) * 100)) : 20;
                   return `<button class="sport-card" style="text-align:left" data-resume="${item.mediaId}">
                     <div style="display:flex;justify-content:space-between"><span class="badge accent">DEVAM ET · %${pct}</span></div>
                     <strong>${esc(item.title)}</strong>
                     <span style="font-size:0.78rem;color:var(--text-secondary)">${esc(item.subtitle || '')}</span>
                     <div class="epg-bar"><span style="width:${pct}%"></span></div>
                   </button>`;
                 })
                 .join('')}
             </div>`
          : ''
      }

      ${
        wlCards.length > 0
          ? `<div class="section-head"><h3>${svgIcon('bookmark', 17, 'var(--accent)')} İzleme Listem</h3></div>
             <div class="rail">${wlCards.join('')}</div>`
          : ''
      }

      ${
        favChannels.length > 0
          ? `<div class="section-head"><h3>${svgIcon('star', 17, 'var(--accent)')} Favori Kanallar</h3></div>
             <div class="channel-list">
               ${favChannels
                 .map((ch) => {
                   const e = getChannelEpgStatus(catalog.epg[ch.id]);
                   return `<button class="channel-card" data-play-ch="${ch.id}">
                     <div class="channel-logo">${ch.logo ? `<img src="${esc(ch.logo)}" alt="" loading="lazy">` : esc(ch.name.slice(0, 2).toUpperCase())}</div>
                     <div style="min-width:0;flex:1">
                       <div style="font-weight:700;font-size:0.93rem">${esc(ch.name)}</div>
                       <div class="poster-sub">${esc(e.current ? e.current.title : ch.categoryName)}</div>
                       ${e.current ? `<div class="epg-bar"><span style="width:${e.progressPercent}%"></span></div>` : ''}
                     </div>
                   </button>`;
                 })
                 .join('')}
             </div>`
          : ''
      }

      ${
        recentMovies.length > 0
          ? `<div class="section-head"><h3>${svgIcon('film', 17, 'var(--accent)')} Son Eklenen Filmler</h3></div>
             <div class="rail">${recentMovies.map((m) => renderPosterCard('movie', m, 'rail-poster')).join('')}</div>`
          : ''
      }

      ${
        recentSeries.length > 0
          ? `<div class="section-head"><h3>${svgIcon('clapper', 17, 'var(--accent)')} Son Eklenen Diziler</h3></div>
             <div class="rail">${recentSeries.map((s) => renderPosterCard('series', s, 'rail-poster')).join('')}</div>`
          : ''
      }

      ${
        !kidsOnly && catalog.sportMatches.length > 0
          ? `<div class="section-head"><h3>${svgIcon('trophy', 17, 'var(--accent)')} Spor Merkezi</h3><button class="btn-ghost" style="min-height:32px" data-goto-sports="1">Tüm Spor Kanalları</button></div>
             <div class="rail">
               ${catalog.sportMatches
                 .map(
                   (m) => `<button class="sport-card" style="text-align:left" data-play-ch="${m.channelId}">
                     <div style="display:flex;justify-content:space-between;align-items:center">
                       <span style="font-size:0.74rem;color:var(--text-secondary)">${esc(m.league)}</span>
                       <span class="badge ${m.status === 'LIVE' ? 'live' : ''}">${m.status === 'LIVE' ? `CANLI ${m.minute || ''}` : esc(m.scoreOrTime)}</span>
                     </div>
                     <div style="font-weight:700;font-size:0.94rem">${esc(m.homeTeam)} — ${esc(m.awayTeam)}</div>
                     <div style="display:flex;justify-content:space-between;font-size:0.82rem">
                       <span style="color:var(--accent);font-weight:700">${esc(m.scoreOrTime)}</span>
                       <span style="color:var(--text-secondary)">${esc(m.channelName)}</span>
                     </div>
                   </button>`
                 )
                 .join('')}
             </div>`
          : ''
      }

      ${
        vis.recent.length > 0
          ? `<div class="section-head"><h3>Son İzlenenler</h3></div>
             <div class="rail">
               ${vis.recent
                 .slice(0, 10)
                 .map(
                   (r) => `<div class="sport-card" style="min-width:200px">
                     <span class="badge">${r.kind === 'live' ? 'Canlı TV' : r.kind === 'movie' ? 'Film' : 'Dizi'}</span>
                     <strong>${esc(r.title)}</strong>
                     <span class="poster-sub">${esc(r.subtitle || '')}</span>
                   </div>`
                 )
                 .join('')}
             </div>`
          : ''
      }
    `;

    bindDynamicRegionEvents(region);
  }

  function bindDynamicRegionEvents(scope: HTMLElement) {
    const q = (sel: string) => scope.querySelectorAll<HTMLElement>(sel);
    q('[data-skind]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.searchKind = b.dataset.skind as SearchFilterKind;
        renderHomeBodyOnly();
      })
    );
    q('[data-squal]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.searchQuality = b.dataset.squal as SearchQualityFilter;
        renderHomeBodyOnly();
      })
    );
    q('[data-apply-shist]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.globalQuery = b.dataset.applyShist || '';
        const inp = document.getElementById('nova-global-input') as HTMLInputElement | null;
        if (inp) inp.value = ui.globalQuery;
        renderHomeBodyOnly();
      })
    );
    q('[data-del-shist]').forEach((b) =>
      b.addEventListener('click', () => {
        const target = b.dataset.delShist;
        persist((prev) => ({
          ...prev,
          searchHistory: prev.searchHistory.filter((h) => h.query !== target)
        }));
        renderHomeBodyOnly();
      })
    );
    q('[data-clear-shist]').forEach((b) =>
      b.addEventListener('click', () => {
        persist((prev) => ({ ...prev, searchHistory: [] }));
        renderHomeBodyOnly();
      })
    );
    q('[data-rec-search]').forEach((b) =>
      b.addEventListener('click', () => {
        if (ui.globalQuery.trim().length >= 2) recordSearchTerm(ui.globalQuery);
      })
    );
    q('[data-play-ch]').forEach((b) =>
      b.addEventListener('click', () => {
        const ch = catalog.liveChannels.find((c) => c.id === b.dataset.playCh);
        if (ch) playChannel(ch);
      })
    );
    q('[data-open-mov]').forEach((b) =>
      b.addEventListener('click', () => {
        void openMovieModal(b.dataset.openMov!);
      })
    );
    q('[data-open-ser]').forEach((b) =>
      b.addEventListener('click', () => {
        void openSeriesModal(b.dataset.openSer!);
      })
    );
    q('[data-open-tvf]').forEach((b) =>
      b.addEventListener('click', () => {
        const [kind, id] = b.dataset.openTvf!.split(':') as ['live' | 'movie' | 'series', string];
        ui.tvFinder = { target: { kind, id }, sortMode: 'provider' };
        renderModals();
      })
    );
    q('[data-home-wl]').forEach((b) =>
      b.addEventListener('click', () => {
        const [kind, id] = b.dataset.homeWl!.split(':') as ['movie' | 'series', string];
        const safe = catalog.movies.find((m) => m.id === id)?.isKidsSafe;
        persist((prev) => ({
          ...prev,
          watchlist: prev.watchlist.some((w) => w.mediaId === id)
            ? prev.watchlist.filter((w) => w.mediaId !== id)
            : [{ mediaId: id, kind, addedAt: Date.now(), isKidsSafe: safe }, ...prev.watchlist]
        }));
        renderHomeBodyOnly();
      })
    );
    q('[data-resume]').forEach((b) =>
      b.addEventListener('click', () => {
        const prog = localState.continueWatching[b.dataset.resume!];
        if (!prog) return;
        if (prog.kind === 'movie') {
          const mov = catalog.movies.find((m) => m.id === prog.mediaId);
          if (mov) playMovie(mov, prog.positionSec);
        } else if (prog.kind === 'episode' && prog.seriesId) {
          const ser = catalog.series.find((s) => s.id === prog.seriesId);
          const ep = ser?.seasons.flatMap((sn) => sn.episodes).find((e) => e.id === prog.mediaId);
          if (ser && ep) playEpisode(ser, ep, prog.positionSec);
        }
      })
    );
    q('[data-goto-sports]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.tab = 'live';
        ui.liveCat = 'sports';
        renderPage();
      })
    );
  }

  /* ===================== VIEWPORT VIRTUALIZATION FOR 50K+ LISTS ===================== */
  let activeVirtual: {
    items: unknown[];
    mode: VirtualGridMode;
    renderItem: (item: unknown, heightPx: number) => string;
    lastKey: string;
  } | null = null;
  let virtualRaf: number | null = null;

  function mountVirtualList<T>(
    items: T[],
    mode: VirtualGridMode,
    renderItem: (item: T, heightPx: number) => string,
    emptyMessage = 'Eşleşen içerik bulunamadı.'
  ): string {
    if (items.length === 0) {
      activeVirtual = null;
      return `<div class="panel" style="text-align:center;color:var(--text-secondary);padding:24px 16px">${esc(emptyMessage)}</div>`;
    }
    activeVirtual = {
      items,
      mode,
      renderItem: renderItem as (item: unknown, heightPx: number) => string,
      lastKey: ''
    };
    return `<div id="nova-virtual-host" data-virtual-grid="${mode}" data-total-items="${items.length}" style="position:relative;width:100%;contain:layout style"><div id="nova-virtual-slice"></div></div>`;
  }

  function syncVirtualSlice(force = false) {
    const host = document.getElementById('nova-virtual-host');
    const sliceEl = document.getElementById('nova-virtual-slice');
    if (!host || !sliceEl || !activeVirtual) return;

    const scrollY = window.scrollY || window.pageYOffset || 0;
    const viewportHeight = window.innerHeight || 932;
    const rect = host.getBoundingClientRect();
    const width = rect.width || host.clientWidth || 398;
    const top = rect.top + scrollY;

    const m = computeVirtualGridMetrics(
      activeVirtual.items.length,
      activeVirtual.mode,
      { width, top, viewportHeight, scrollY },
      4
    );
    host.style.height = `${m.totalHeight}px`;
    host.dataset.renderedItems = String(m.endIndex - m.startIndex);

    const key = `${m.startIndex}:${m.endIndex}:${m.columns}:${m.itemHeight}`;
    if (!force && key === activeVirtual.lastKey) return;
    activeVirtual.lastKey = key;

    sliceEl.style.cssText = `position:absolute;top:0;left:0;right:0;transform:translate3d(0,${m.offsetY}px,0);display:grid;grid-template-columns:repeat(${m.columns},minmax(0,1fr));gap:${m.gap}px`;
    sliceEl.innerHTML = activeVirtual.items
      .slice(m.startIndex, m.endIndex)
      .map((it) => activeVirtual!.renderItem(it, m.itemHeight))
      .join('');
  }

  function scheduleVirtualSync() {
    if (virtualRaf !== null || !activeVirtual) return;
    virtualRaf = requestAnimationFrame(() => {
      virtualRaf = null;
      syncVirtualSlice(false);
    });
  }

  window.addEventListener('scroll', scheduleVirtualSync, { passive: true });
  window.addEventListener('resize', scheduleVirtualSync, { passive: true });

  // Single delegated click listener on pageMount for virtualized Live, Movies, and Series items
  pageMount.addEventListener('click', (e) => {
    if (ui.tab === 'home' || ui.tab === 'settings') return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const btn = target.closest<HTMLElement>(
      '[data-fav-ch],[data-open-tvf],[data-play-ch],[data-open-mov],[data-open-ser]'
    );
    if (!btn) return;

    if (btn.dataset.favCh) {
      const id = btn.dataset.favCh;
      persist((prev) => ({
        ...prev,
        favoriteChannelIds: prev.favoriteChannelIds.includes(id)
          ? prev.favoriteChannelIds.filter((x) => x !== id)
          : [...prev.favoriteChannelIds, id]
      }));
      if (ui.liveCat === 'favorites') renderPage();
      else syncVirtualSlice(true);
      return;
    }
    if (btn.dataset.openTvf) {
      const [kind, id] = btn.dataset.openTvf.split(':') as ['live' | 'movie' | 'series', string];
      ui.tvFinder = { target: { kind, id }, sortMode: 'provider' };
      renderModals();
      return;
    }
    if (btn.dataset.playCh) {
      const ch = catalog.liveChannels.find((c) => c.id === btn.dataset.playCh);
      if (ch) playChannel(ch);
      return;
    }
    if (btn.dataset.openMov) {
      void openMovieModal(btn.dataset.openMov);
      return;
    }
    if (btn.dataset.openSer) {
      void openSeriesModal(btn.dataset.openSer);
    }
  });

  /* ===================== PAGE VIEWS ===================== */
  function renderLiveSection(): string {
    const vis = getVisible();
    const qNorm = normalizeTr(ui.liveQuery);
    const favSet = new Set(localState.favoriteChannelIds);
    const list = vis.channels.filter((c) => {
      if (ui.liveCat === 'favorites' && !favSet.has(c.id)) return false;
      if (ui.liveCat === 'sports' && !c.isSports) return false;
      if (!['all', 'favorites', 'sports'].includes(ui.liveCat) && c.categoryId !== ui.liveCat) return false;
      if (qNorm && !normalizeTr(c.name).includes(qNorm) && !normalizeTr(c.categoryName).includes(qNorm)) return false;
      return true;
    });

    const listHtml = ui.showEpg
      ? mountVirtualList(
          list,
          'epg',
          (ch, h) => {
            const progs = catalog.epg[ch.id] || [];
            const now = Date.now();
            return `<div class="panel" style="height:${h}px;margin-bottom:0;overflow:hidden">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px">
                <div style="display:flex;align-items:center;gap:10px;min-width:0">
                  <div class="channel-logo" style="width:36px;height:36px;font-size:0.78rem">${esc(ch.name.slice(0, 2).toUpperCase())}</div>
                  <strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ch.name)}</strong>
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0">
                  <button class="btn-ghost" style="min-height:34px;padding:0 10px;font-size:0.78rem" data-open-tvf="live:${ch.id}">${svgIcon('tv', 14, 'var(--accent)')} TV’de Bul</button>
                  <button class="btn-primary" style="min-height:34px;padding:0 12px;font-size:0.8rem" data-play-ch="${ch.id}">İzle</button>
                </div>
              </div>
              <div class="rail">
                ${
                  progs.length
                    ? progs
                        .map((p) => {
                          const isNow = now >= p.start && now < p.end;
                          return `<div style="min-width:205px;padding:8px 11px;border-radius:12px;background:${isNow ? 'var(--accent-soft)' : 'var(--bg-elevated)'};border:1px solid ${isNow ? 'var(--border-strong)' : 'var(--border-subtle)'}">
                            <div style="font-size:0.73rem;color:${isNow ? 'var(--accent)' : 'var(--text-secondary)'}">${formatTimeHM(p.start)} – ${formatTimeHM(p.end)} ${isNow ? '• ŞİMDİ' : ''}</div>
                            <div style="font-weight:700;font-size:0.85rem;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.title)}</div>
                          </div>`;
                        })
                        .join('')
                    : '<span class="poster-sub">EPG yayın akışı verisi yok.</span>'
                }
              </div>
            </div>`;
          },
          'Bu filtreyle eşleşen canlı kanal bulunamadı.'
        )
      : mountVirtualList(
          list,
          'channel',
          (ch, h) => {
            const fav = localState.favoriteChannelIds.includes(ch.id);
            const e = getChannelEpgStatus(catalog.epg[ch.id]);
            return `<div class="channel-card" style="height:${h}px">
              <button data-play-ch="${ch.id}" style="display:flex;align-items:center;gap:11px;flex:1;min-width:0;text-align:left">
                <div class="channel-logo">${ch.logo ? `<img src="${esc(ch.logo)}" alt="" loading="lazy">` : esc(ch.name.slice(0, 2).toUpperCase())}</div>
                <div style="min-width:0;flex:1">
                  <div style="display:flex;align-items:center;gap:6px">
                    <strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ch.name)}</strong>
                    ${ch.qualityHint ? `<span class="badge accent">${esc(ch.qualityHint)}</span>` : ''}
                  </div>
                  <div class="poster-sub">${esc(e.current ? `${e.current.title} • ${e.remainingMin} dk kaldı` : ch.categoryName)}</div>
                  ${e.current ? `<div class="epg-bar"><span style="width:${e.progressPercent}%"></span></div>` : ''}
                </div>
              </button>
              <button data-open-tvf="live:${ch.id}" title="TV'de Bul" style="padding:6px;color:var(--text-secondary)">${svgIcon('tv', 16)}</button>
              <button data-fav-ch="${ch.id}" title="Favori" style="padding:6px;color:${fav ? 'var(--accent)' : 'var(--text-muted)'}">${fav ? svgIcon('starFill', 18) : svgIcon('star', 18)}</button>
            </div>`;
          },
          'Bu filtreyle eşleşen canlı kanal bulunamadı.'
        );

    return `
      <div style="display:flex;gap:10px;align-items:center;margin-bottom:14px">
        <div class="nova-search" style="flex:1;margin-bottom:0">
          ${svgIcon('search', 18, 'var(--text-muted)')}
          <input id="nova-live-input" type="search" placeholder="Canlı kanal veya kategori filtrele..." value="${esc(ui.liveQuery)}">
        </div>
        <button class="btn-ghost ${ui.showEpg ? 'active' : ''}" data-toggle-epg="1" style="height:48px">${svgIcon('calendar', 17)} <span>EPG</span></button>
      </div>
      <div class="pill-row">
        <button class="pill ${ui.liveCat === 'all' ? 'active' : ''}" data-lcat="all">Tümü (${vis.channels.length})</button>
        <button class="pill ${ui.liveCat === 'favorites' ? 'active' : ''}" data-lcat="favorites">Favoriler</button>
        <button class="pill ${ui.liveCat === 'sports' ? 'active' : ''}" data-lcat="sports">${svgIcon('trophy', 13)} Spor Merkezi</button>
        ${vis.liveCats.map((c) => `<button class="pill ${ui.liveCat === c.id ? 'active' : ''}" data-lcat="${c.id}">${esc(c.name)}</button>`).join('')}
      </div>
      ${listHtml}
    `;
  }

  function renderMoviesSection(): string {
    const vis = getVisible();
    const qNorm = normalizeTr(ui.movieQuery);
    const favSet = new Set(localState.favoriteVodIds);
    const wlSet = new Set(localState.watchlist.filter((w) => w.kind === 'movie').map((w) => w.mediaId));
    const list = vis.movies.filter((m) => {
      if (ui.movieCat === 'favorites' && !favSet.has(m.id)) return false;
      if (ui.movieCat === 'watchlist' && !wlSet.has(m.id)) return false;
      if (!['all', 'favorites', 'watchlist'].includes(ui.movieCat) && m.categoryId !== ui.movieCat) return false;
      if (qNorm && !normalizeTr(m.title).includes(qNorm) && !normalizeTr(m.originalTitle).includes(qNorm)) return false;
      return true;
    });

    return `
      <div class="nova-search">
        ${svgIcon('search', 18, 'var(--text-muted)')}
        <input id="nova-movie-input" type="search" placeholder="Film filtrele (Türkçe veya Orijinal ad)..." value="${esc(ui.movieQuery)}">
      </div>
      <div class="pill-row">
        <button class="pill ${ui.movieCat === 'all' ? 'active' : ''}" data-mcat="all">Tümü (${vis.movies.length})</button>
        <button class="pill ${ui.movieCat === 'watchlist' ? 'active' : ''}" data-mcat="watchlist">İzleme Listem</button>
        <button class="pill ${ui.movieCat === 'favorites' ? 'active' : ''}" data-mcat="favorites">Favoriler</button>
        ${vis.movieCats.map((c) => `<button class="pill ${ui.movieCat === c.id ? 'active' : ''}" data-mcat="${c.id}">${esc(c.name)}</button>`).join('')}
      </div>
      ${mountVirtualList(list, 'poster', (m, h) => renderPosterCard('movie', m, '', h), 'Bu filtreyle eşleşen film bulunamadı.')}
    `;
  }

  function renderSeriesSection(): string {
    const vis = getVisible();
    const qNorm = normalizeTr(ui.seriesQuery);
    const wlSet = new Set(localState.watchlist.filter((w) => w.kind === 'series').map((w) => w.mediaId));
    const list = vis.series.filter((s) => {
      if (ui.seriesCat === 'watchlist' && !wlSet.has(s.id)) return false;
      if (!['all', 'watchlist'].includes(ui.seriesCat) && s.categoryId !== ui.seriesCat) return false;
      if (qNorm && !normalizeTr(s.title).includes(qNorm) && !normalizeTr(s.originalTitle).includes(qNorm)) return false;
      return true;
    });

    return `
      <div class="nova-search">
        ${svgIcon('search', 18, 'var(--text-muted)')}
        <input id="nova-series-input" type="search" placeholder="Dizi filtrele (Türkçe veya Orijinal ad)..." value="${esc(ui.seriesQuery)}">
      </div>
      <div class="pill-row">
        <button class="pill ${ui.seriesCat === 'all' ? 'active' : ''}" data-scat="all">Tümü (${vis.series.length})</button>
        <button class="pill ${ui.seriesCat === 'watchlist' ? 'active' : ''}" data-scat="watchlist">İzleme Listem</button>
        ${vis.seriesCats.map((c) => `<button class="pill ${ui.seriesCat === c.id ? 'active' : ''}" data-scat="${c.id}">${esc(c.name)}</button>`).join('')}
      </div>
      ${mountVirtualList(list, 'poster', (s, h) => renderPosterCard('series', s, '', h), 'Bu filtreyle eşleşen dizi bulunamadı.')}
    `;
  }

  function renderSettingsSection(): string {
    activeVirtual = null;
    const allCats = [...catalog.liveCategories, ...catalog.movieCategories, ...catalog.seriesCategories];
    const favObjs = localState.favoriteChannelIds
      .map((id) => catalog.liveChannels.find((c) => c.id === id))
      .filter((c): c is LiveChannel => Boolean(c));
    const caps = detectCaps();
    const acct = catalog.accountInfo;
    const syncShortcutHref = `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAMES.syncCatalog)}`;

    return `
      ${
        ui.storageError
          ? `<div class="panel" style="border-color:rgba(244,63,94,0.5);background:rgba(244,63,94,0.14);font-size:0.84rem"><strong>Depolama Hatası:</strong> ${esc(ui.storageError)}</div>`
          : ''
      }

      ${
        acct
          ? `<section class="panel">
              <h4 style="display:flex;align-items:center;gap:7px">${svgIcon('userCheck', 16, 'var(--accent)')} Xtream Hesap Bilgileri (${esc(catalog.sourceName)})</h4>
              <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px;font-size:0.83rem">
                ${acct.status ? `<div>Hesap Durumu: <strong style="color:var(--success)">${esc(acct.status)}</strong></div>` : ''}
                <div>Üyelik Bitiş Tarihi: <strong>${acct.isUnlimited ? 'Sınırsız / Belirtilmemiş' : acct.expDateEpochSec ? new Date(acct.expDateEpochSec * 1000).toLocaleDateString('tr-TR') : 'Sağlayıcı belirtmedi'}</strong></div>
                ${acct.remainingDays !== null && acct.remainingDays !== undefined ? `<div>Kalan Gün: <strong style="color:var(--accent)">${acct.remainingDays >= 0 ? `${acct.remainingDays} gün` : 'Süresi Dolmuş'}</strong></div>` : ''}
                ${acct.maxConnections !== null && acct.maxConnections !== undefined ? `<div>Maksimum Bağlantı: <strong>${acct.maxConnections}</strong></div>` : ''}
                ${acct.activeConnections !== null && acct.activeConnections !== undefined ? `<div>Aktif Bağlantı: <strong>${acct.activeConnections}</strong></div>` : ''}
              </div>
            </section>`
          : ''
      }

      <section class="panel" style="border-color:var(--border-strong)">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:8px">
          <div>
            <span class="badge accent" style="margin-bottom:6px">iPhone 15 Plus • Sıfır İmza Hibrit Mod</span>
            <h4 style="margin:4px 0">HTTP Sağlayıcı Kısayol Kataloğu & VLC / Outplayer Köprüsü</h4>
          </div>
        </div>
        <p class="poster-sub" style="white-space:normal;margin:0 0 12px;line-height:1.48">
          Yalnızca HTTP destekleyen sağlayıcılarda SideStore, VPN veya 7 günlük imza olmadan tam ekran çalışır:
          <strong>1)</strong> iPhone Kısayolu (<code>${esc(SHORTCUT_NAMES.syncCatalog)}</code>) kataloğu cihaz içinde indirip <code>Dosyalar → NOVA TV → nova-katalog.json</code> olarak kaydeder.
          <strong>2)</strong> Dosyayı aşağıdan yüklediğinizde 100.000+ içerik <strong>şifresiz</strong> olarak cihazın IndexedDB belleğine kaydedilir; TV açıkken bile çevrimdışı <strong>Akıllı Arama</strong> ve <strong>TV’de Bul</strong> anında çalışır.
          <strong>3)</strong> Telefonda izlerken <code>${esc(SHORTCUT_NAMES.safePlay)}</code> kısayolu önce <strong>aktif bağlantıyı (0/1)</strong> doğrular ve yayını ücretsiz/reklamsız <strong>VLC</strong> veya <strong>Outplayer</strong>’da açar.
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <label class="btn-primary" style="display:inline-flex;cursor:pointer">
            ${svgIcon('upload', 15, '#031518')}
            <span>${ui.connecting ? 'Katalog İşleniyor...' : 'nova-katalog.json / M3U Yükle (IndexedDB)'}</span>
            <input type="file" id="shortcut-catalog-file" accept=".json,.m3u,.m3u8,application/json,text/plain" hidden ${ui.connecting ? 'disabled' : ''}>
          </label>
          <a href="${esc(syncShortcutHref)}" class="btn-ghost" style="text-decoration:none">
            ${svgIcon('refresh', 15, 'var(--accent)')}
            <span>iPhone Kısayolunu Çalıştır</span>
          </a>
        </div>
      </section>

      <section class="panel">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
          <div>
            <h4 style="margin-bottom:4px">Açık Xtream Test Sunucusu (75 sn Zaman Aşımı)</h4>
            <div class="poster-sub">${PUBLIC_TEST_ACCOUNT.serverUrl} • Kullanıcı: demo</div>
          </div>
          <button class="btn-primary" data-connect-demo="1" ${ui.connecting ? 'disabled' : ''}>
            ${svgIcon('refresh', 16, '#031518')}
            <span>${ui.connecting ? 'Bağlanıyor (en fazla 75 sn)...' : 'Test Sunucusuna Bağlan'}</span>
          </button>
        </div>
        ${
          ui.xtreamReport
            ? `<div style="margin-top:11px;padding:10px 12px;border-radius:11px;font-size:0.82rem;background:${ui.xtreamReport.ok ? 'rgba(16,185,129,0.14)' : 'rgba(245,158,11,0.14)'};border:1px solid ${ui.xtreamReport.ok ? 'rgba(16,185,129,0.4)' : 'rgba(245,158,11,0.4)'}">
                <strong>${esc(ui.xtreamReport.message)}</strong> (${Math.round(ui.xtreamReport.elapsedMs)} ms)
              </div>`
            : ''
        }
      </section>

      <section class="panel">
        <h4>Yayın Kaynakları (${MIN_VAULT_PASSPHRASE_LENGTH}+ Karakter AES-256-GCM Kasa & WebAuthn PRF)</h4>
        <p class="poster-sub" style="white-space:normal;margin:0 0 11px">Kimlik bilgileri bağlantı ve hesap durumu doğrulanmadan işlenmez; şifre çözme anahtarı hiçbir zaman açık saklanmaz.</p>
        <div class="pill-row">
          <button class="pill ${ui.sourceFormTab === 'xtream' ? 'active' : ''}" data-src-tab="xtream">Xtream Codes API</button>
          <button class="pill ${ui.sourceFormTab === 'm3u' ? 'active' : ''}" data-src-tab="m3u">M3U / M3U8 URL veya Dosya</button>
        </div>

        <div style="padding:12px;border-radius:12px;background:var(--bg-elevated);border:1px solid var(--border-subtle);margin-bottom:12px">
          <div style="font-size:0.79rem;font-weight:700;margin-bottom:8px;color:var(--accent)">Kimlik Bilgisi Saklama Modu</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn-ghost ${ui.persistenceMode === 'session' ? 'active' : ''}" data-pmode="session">Yalnızca Bu Oturum (RAM — Kaydetme)</button>
            <button type="button" class="btn-ghost ${ui.persistenceMode === 'encrypted' ? 'active' : ''}" data-pmode="encrypted" ${caps.webCrypto ? '' : 'disabled'}>${svgIcon('lock', 14)} AES-256-GCM Şifreli Kasa</button>
          </div>
          ${
            ui.persistenceMode === 'encrypted'
              ? `<div class="field" style="margin-top:10px;margin-bottom:0">
                  <label>Kasa Parolası (en az ${MIN_VAULT_PASSPHRASE_LENGTH} karakter — kaydedilmez)</label>
                  <input type="password" id="vault-pass" minlength="${MIN_VAULT_PASSPHRASE_LENGTH}" placeholder="En az ${MIN_VAULT_PASSPHRASE_LENGTH} karakterli kasa parolası..." autocomplete="new-password">
                </div>`
              : ''
          }
        </div>

        ${
          ui.sourceFeedback
            ? `<div style="margin-bottom:12px;padding:10px 12px;border-radius:11px;font-size:0.82rem;background:${ui.sourceFeedback.ok ? 'rgba(16,185,129,0.14)' : 'rgba(244,63,94,0.14)'};border:1px solid ${ui.sourceFeedback.ok ? 'rgba(16,185,129,0.4)' : 'rgba(244,63,94,0.4)'}">${esc(ui.sourceFeedback.text)}</div>`
            : ''
        }

        ${
          ui.sourceFormTab === 'xtream'
            ? `<form id="xtream-form">
                <div class="field"><label>Kaynak Adı</label><input type="text" id="xt-name" placeholder="Örn: Kişisel Listem"></div>
                <div class="field"><label>Sunucu URL (HTTPS önerilir)</label><input type="url" id="xt-url" placeholder="https://..."></div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
                  <div class="field"><label>Kullanıcı Adı</label><input type="text" id="xt-user" autocomplete="off"></div>
                  <div class="field"><label>Şifre</label><input type="password" id="xt-pass" autocomplete="new-password"></div>
                </div>
                <button type="submit" class="btn-primary" ${ui.connecting ? 'disabled' : ''}>${ui.connecting ? 'Doğrulanıyor...' : 'Bağlantıyı Doğrula ve Ekle'}</button>
              </form>`
            : `<form id="m3u-url-form" style="margin-bottom:12px">
                <div class="field"><label>Liste Adı</label><input type="text" id="m3u-name" placeholder="Örn: Açık M3U8"></div>
                <div class="field"><label>M3U / M3U8 URL</label><input type="url" id="m3u-url" placeholder="https://.../playlist.m3u8"></div>
                <button type="submit" class="btn-primary" ${ui.connecting ? 'disabled' : ''}>URL Doğrula ve Yükle</button>
              </form>
              <label class="btn-ghost" style="display:inline-flex;cursor:pointer">
                ${svgIcon('upload', 15)} <span>Cihazdan .m3u / .m3u8 Dosyası Seç</span>
                <input type="file" id="m3u-file" accept=".m3u,.m3u8,text/plain" hidden>
              </label>`
        }

        <div style="margin-top:14px;display:flex;flex-direction:column;gap:8px">
          ${localState.playlists
            .map((pl) => {
              const active = pl.id === localState.activePlaylistId;
              const isShortcutCat = pl.id === 'shortcut_local_catalog';
              const unlocked = Boolean(sessionSecrets[pl.id]) || isShortcutCat;
              const locked = pl.type !== 'demo' && !pl.isPublicTestAccount && !isShortcutCat && Boolean(pl.encryptedVault) && !unlocked;
              const canEnrollBio = pl.type !== 'demo' && !isShortcutCat && pl.persistenceMode === 'encrypted' && unlocked && !pl.biometricVault;
              return `<div style="padding:10px 12px;border-radius:12px;background:${active ? 'var(--accent-soft)' : 'var(--bg-elevated)'};border:1px solid ${active ? 'var(--border-strong)' : 'var(--border-subtle)'}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                  <button data-select-pl="${pl.id}" style="text-align:left;flex:1;min-width:160px">
                    <strong>${esc(pl.name)}</strong>
                    <div class="poster-sub">Tip: ${esc(pl.type)} • ${pl.type === 'demo' ? 'Yerel Demo' : isShortcutCat ? 'IndexedDB Kalıcı Kısayol Kataloğu (Şifresiz)' : pl.persistenceMode === 'session' ? 'Oturum Belleği (RAM)' : locked ? 'Kilitli (AES-256-GCM)' : 'Açık (AES-256-GCM)'}${pl.biometricVault ? ' • Face ID Etkin' : ''}${active ? ' • Aktif' : ''}</div>
                  </button>
                  <div style="display:flex;gap:6px;flex-wrap:wrap">
                    ${locked && pl.biometricVault ? `<button class="btn-primary" style="min-height:36px;padding:0 11px;font-size:0.79rem" data-bio-unlock="${pl.id}" ${caps.webAuthn ? '' : 'disabled'}>${svgIcon('fingerprint', 14, '#031518')} Face ID ile Aç</button>` : ''}
                    ${locked ? `<button class="btn-ghost" data-toggle-unlock="${pl.id}">${svgIcon('unlock', 14)} Parola ile Aç</button>` : ''}
                    ${canEnrollBio ? `<button class="btn-ghost" data-bio-enroll="${pl.id}" ${caps.webAuthn ? '' : 'disabled'} title="${caps.webAuthn ? 'WebAuthn PRF Face ID tanımla' : 'Bu ortamda WebAuthn PRF pasif — Kasa Parolası kullanılır'}">${svgIcon('fingerprint', 14)} <span>${caps.webAuthn ? 'Face ID Tanımla' : 'Face ID (Pasif)'}</span></button>` : ''}
                    ${pl.type !== 'demo' ? `<button class="btn-ghost" data-del-pl="${pl.id}" aria-label="Sil">${svgIcon('trash', 15)}</button>` : ''}
                  </div>
                </div>
                ${
                  locked && ui.unlockTargetId === pl.id
                    ? `<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
                        <input type="password" id="unlock-pass-${pl.id}" placeholder="12+ karakterli kasa parolası..." style="height:38px;flex:1;min-width:160px;padding:0 11px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-subtle)">
                        <button class="btn-primary" style="min-height:38px" data-unlock-pl="${pl.id}">Çöz ve Bağlan</button>
                      </div>`
                    : ''
                }
              </div>`;
            })
            .join('')}
        </div>
      </section>

      <section class="panel">
        <h4>Favori Kanalları Sırala</h4>
        ${
          favObjs.length
            ? favObjs
                .map(
                  (c, idx) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border-radius:11px;background:var(--bg-elevated);margin-bottom:6px">
                    <span style="font-weight:600">${idx + 1}. ${esc(c.name)}</span>
                    <div style="display:flex;gap:6px">
                      <button class="btn-ghost" style="min-height:32px;padding:0 10px" data-move-fav="${idx}:up" ${idx === 0 ? 'disabled' : ''}>${svgIcon('arrowUp', 14)}</button>
                      <button class="btn-ghost" style="min-height:32px;padding:0 10px" data-move-fav="${idx}:down" ${idx === favObjs.length - 1 ? 'disabled' : ''}>${svgIcon('arrowDown', 14)}</button>
                    </div>
                  </div>`
                )
                .join('')
            : '<div class="poster-sub">Henüz favori kanal yok.</div>'
        }
      </section>

      <section class="panel">
        <h4>Kategori Yönetimi (Gizle / Göster)</h4>
        <div style="display:flex;flex-wrap:wrap;gap:8px">
          ${allCats
            .map((c) => {
              const hid = localState.hiddenCategoryIds.includes(c.id);
              return `<button class="btn-ghost ${hid ? '' : 'active'}" data-toggle-cat="${c.id}">${hid ? svgIcon('eyeOff', 14) : svgIcon('eye', 14)} <span>${esc(c.name)}</span></button>`;
            })
            .join('')}
        </div>
      </section>

      <section class="panel">
        <h4 style="display:flex;align-items:center;gap:7px">${svgIcon('lock', 16, 'var(--accent)')} Çocuk Profili ve Güvenli PIN Yönetimi</h4>
        <p class="poster-sub" style="white-space:normal;margin-top:0">Aktifken katalog, arama, izleme listesi, geçmiş ve devam et bölümleri yalnızca çocuk içerikleriyle filtrelenir. Varsayılan PIN: <code>0000</code></p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
          ${localState.kidsProfile.enabled ? `<input id="kids-pin-in" type="password" inputmode="numeric" maxlength="4" placeholder="PIN (0000)" style="height:42px;width:130px;padding:0 11px;border-radius:11px;background:var(--bg-elevated);border:1px solid var(--border-subtle)">` : ''}
          <button class="btn-primary" data-toggle-kids="1">${localState.kidsProfile.enabled ? 'PIN ile Çocuk Profilinden Çık' : 'Çocuk Profilini Etkinleştir'}</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <input id="kids-pin-curr" type="password" inputmode="numeric" maxlength="4" placeholder="Mevcut PIN" style="height:40px;width:125px;padding:0 11px;border-radius:11px;background:var(--bg-elevated);border:1px solid var(--border-subtle)">
          <input id="kids-pin-new" type="password" inputmode="numeric" maxlength="4" placeholder="Yeni 4 haneli PIN" style="height:40px;width:150px;padding:0 11px;border-radius:11px;background:var(--bg-elevated);border:1px solid var(--border-subtle)">
          <button class="btn-ghost" data-change-pin="1">Doğrula ve PIN Değiştir</button>
        </div>
        ${ui.pinMessage ? `<div style="margin-top:8px;font-size:0.8rem;color:${ui.pinMessage.ok ? 'var(--accent)' : 'var(--danger)'}">${esc(ui.pinMessage.text)}</div>` : ''}
      </section>

      <section class="panel">
        <h4 style="display:flex;align-items:center;gap:7px">${svgIcon('shield', 16, 'var(--accent)')} Cihaz Yetenekleri ve Güvenlik Mimarisi</h4>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;font-size:0.8rem">
          <div>Safari Native HLS: <strong>${caps.safariHls ? 'Destekleniyor' : 'Pasif'}</strong></div>
          <div>PiP API: <strong>${caps.pip ? 'Mevcut' : 'Pasif'}</strong></div>
          <div>AirPlay API: <strong>${caps.airplay ? 'Mevcut' : 'Pasif'}</strong></div>
          <div>WebAuthn PRF (Face ID): <strong>${caps.webAuthn ? 'Aday Ortam Uygun' : 'Pasif (Parolaya Geri Döner)'}</strong></div>
          <div>PWA Standalone: <strong>${caps.standalone ? 'Aktif' : 'Tarayıcı'}</strong></div>
          <div>Viewport: <strong>${caps.vw}×${caps.vh} (@${caps.dpr}x)</strong></div>
        </div>
        <p class="poster-sub" style="white-space:normal;margin-top:10px">Not: Şifreleme anahtarı hiçbir zaman açık saklanmaz. Yalnızca HTTP destekleyen sağlayıcılar HTTPS PWA içinden Mixed Content politikası nedeniyle doğrudan açılamaz; yukarıdaki iPhone Hibrit Kısayol + VLC/Outplayer köprüsü ile güvenli kullanılır.</p>
        <button class="btn-ghost" data-clear-data="1" style="color:var(--danger)">${svgIcon('trash', 15)} Yerel Verileri Sıfırla</button>
      </section>
    `;
  }

  function renderPage() {
    const navItems: Array<[TabId, Parameters<typeof svgIcon>[0], string]> = [
      ['home', 'home', 'Ana Sayfa'],
      ['live', 'tv', 'Canlı TV'],
      ['movies', 'film', 'Filmler'],
      ['series', 'clapper', 'Diziler'],
      ['settings', 'settings', 'Ayarlar']
    ];

    if (ui.tab === 'home') activeVirtual = null;

    const mainContent =
      ui.tab === 'home'
        ? `<div class="nova-search">
             ${svgIcon('search', 19, 'var(--accent)')}
             <input id="nova-global-input" type="search" aria-label="Global içerik arama" placeholder="Canlı TV, film veya dizi ara (Türkçe / Orijinal ad, örn: Yıldızlararası, Interstellar)..." value="${esc(ui.globalQuery)}">
             <button id="nova-global-clear" type="button" class="btn-ghost" style="min-height:30px;padding:0 8px;display:${ui.globalQuery ? 'inline-flex' : 'none'}">${svgIcon('x', 15)}</button>
           </div>
           <div id="nova-home-dynamic-region"></div>`
        : ui.tab === 'live'
          ? renderLiveSection()
          : ui.tab === 'movies'
            ? renderMoviesSection()
            : ui.tab === 'series'
              ? renderSeriesSection()
              : renderSettingsSection();

    pageMount.innerHTML = `
      <div class="nova-shell">
        <header class="nova-header">
          <div class="nova-brand">
            <div class="nova-brand-mark">N</div>
            <div>
              <h1>NOVA TV 2.0</h1>
              <div style="font-size:0.72rem;color:var(--text-muted)">${esc(catalog.isMockFallback ? 'Yerel Demo Kataloğu' : catalog.sourceName)}</div>
            </div>
          </div>
          <div class="nova-header-actions">
            ${localState.kidsProfile.enabled ? `<span class="badge kids">${svgIcon('shield', 12)} Çocuk Profili</span>` : ''}
            <span class="badge accent">Reklamsız</span>
          </div>
        </header>
        <main class="nova-main">${mainContent}</main>
        <nav class="bottom-nav">
          ${navItems
            .map(
              ([id, ic, lbl]) => `
            <button class="nav-item ${ui.tab === id ? 'active' : ''}" data-tab="${id}">
              ${svgIcon(ic, 20)}
              <span>${lbl}</span>
            </button>`
            )
            .join('')}
        </nav>
      </div>
    `;

    if (ui.tab === 'home') {
      renderHomeBodyOnly();
      const gInput = document.getElementById('nova-global-input') as HTMLInputElement | null;
      const gClear = document.getElementById('nova-global-clear');
      // Keystroke handler updates ONLY `#nova-home-dynamic-region` — ZERO full-app re-render!
      gInput?.addEventListener('input', () => {
        ui.globalQuery = gInput.value;
        renderHomeBodyOnly();
      });
      gInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && ui.globalQuery.trim().length >= 2) {
          recordSearchTerm(ui.globalQuery);
        }
      });
      gClear?.addEventListener('click', () => {
        ui.globalQuery = '';
        if (gInput) gInput.value = '';
        renderHomeBodyOnly();
      });
    } else if (activeVirtual) {
      syncVirtualSlice(true);
    }

    bindPageEvents();
  }

  function bindPageEvents() {
    const q = (sel: string) => pageMount.querySelectorAll<HTMLElement>(sel);

    q('[data-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        const nextTab = b.dataset.tab as TabId;
        if (nextTab === 'live' && ui.tab !== 'live') ui.liveCat = 'all';
        ui.tab = nextTab;
        renderPage();
      })
    );

    // Live tab events
    const liveInp = document.getElementById('nova-live-input') as HTMLInputElement | null;
    liveInp?.addEventListener('input', () => {
      ui.liveQuery = liveInp.value;
      const pos = liveInp.selectionStart ?? ui.liveQuery.length;
      renderPage();
      const nextInp = document.getElementById('nova-live-input') as HTMLInputElement | null;
      nextInp?.focus();
      nextInp?.setSelectionRange(pos, pos);
    });
    q('[data-lcat]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.liveCat = b.dataset.lcat!;
        renderPage();
      })
    );
    q('[data-toggle-epg]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.showEpg = !ui.showEpg;
        renderPage();
      })
    );

    // Movies & Series tab events
    const movInp = document.getElementById('nova-movie-input') as HTMLInputElement | null;
    movInp?.addEventListener('input', () => {
      ui.movieQuery = movInp.value;
      const pos = movInp.selectionStart ?? ui.movieQuery.length;
      renderPage();
      const nextInp = document.getElementById('nova-movie-input') as HTMLInputElement | null;
      nextInp?.focus();
      nextInp?.setSelectionRange(pos, pos);
    });
    q('[data-mcat]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.movieCat = b.dataset.mcat!;
        renderPage();
      })
    );

    const serInp = document.getElementById('nova-series-input') as HTMLInputElement | null;
    serInp?.addEventListener('input', () => {
      ui.seriesQuery = serInp.value;
      const pos = serInp.selectionStart ?? ui.seriesQuery.length;
      renderPage();
      const nextInp = document.getElementById('nova-series-input') as HTMLInputElement | null;
      nextInp?.focus();
      nextInp?.setSelectionRange(pos, pos);
    });
    q('[data-scat]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.seriesCat = b.dataset.scat!;
        renderPage();
      })
    );

    // Settings tab events — iPhone Hybrid Shortcut Catalog importer (IndexedDB)
    const scFile = document.getElementById('shortcut-catalog-file') as HTMLInputElement | null;
    scFile?.addEventListener('change', async () => {
      const file = scFile.files?.[0];
      if (!file) return;
      ui.connecting = true;
      ui.sourceFeedback = null;
      renderPage();
      try {
        const rawText = await file.text();
        const imported = await importShortcutCatalogFile(rawText, {
          sourceId: 'shortcut_local_catalog',
          sourceName: file.name.replace(/\.(json|m3u8?)$/i, '') || 'iPhone Kısayol Kataloğu'
        });
        await saveCatalogToIndexedDb(imported.source.id, imported.catalog);
        persist((prev) => ({
          ...prev,
          playlists: [
            imported.source,
            ...prev.playlists.filter((p) => p.id !== imported.source.id)
          ],
          activePlaylistId: imported.source.id
        }));
        catalog = imported.catalog;
        searchIndex = new CatalogSearchIndex(catalog);
        ui.sourceFeedback = {
          ok: true,
          text: `${imported.summary} Katalog şifresiz olarak cihazın kalıcı IndexedDB belleğine kaydedildi.`
        };
        showToast('Kısayol kataloğu IndexedDB belleğine kaydedildi');
      } catch (err) {
        ui.sourceFeedback = {
          ok: false,
          text: err instanceof Error ? err.message : 'Kısayol katalog dosyası içe aktarılamadı.'
        };
      } finally {
        ui.connecting = false;
        renderPage();
      }
    });

    q('[data-src-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.sourceFormTab = b.dataset.srcTab as 'xtream' | 'm3u';
        renderPage();
      })
    );
    q('[data-pmode]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.persistenceMode = b.dataset.pmode as SourcePersistenceMode;
        renderPage();
      })
    );

    q('[data-connect-demo]').forEach((b) =>
      b.addEventListener('click', async () => {
        ui.connecting = true;
        ui.sourceFeedback = null;
        renderPage();
        try {
          const res = await verifyAndPrepareXtreamSource({
            id: 'source_public_xtream_demo',
            name: PUBLIC_TEST_ACCOUNT.name,
            serverUrl: PUBLIC_TEST_ACCOUNT.serverUrl,
            username: PUBLIC_TEST_ACCOUNT.username,
            password: PUBLIC_TEST_ACCOUNT.password,
            persistenceMode: 'session',
            isPublicTestAccount: true,
            timeoutMs: PUBLIC_TEST_ACCOUNT.timeoutMs
          });
          if (res.report) ui.xtreamReport = res.report;
          if (!res.ok) {
            ui.sourceFeedback = { ok: false, text: res.error };
            showToast('Test sunucusu doğrulanamadı');
          } else {
            sessionSecrets[res.source.id] = res.credentials;
            persist((prev) => ({
              ...prev,
              playlists: [res.source, ...prev.playlists.filter((p) => p.id !== res.source.id)],
              activePlaylistId: res.source.id
            }));
            catalog = res.catalog;
            searchIndex = new CatalogSearchIndex(catalog);
            ui.sourceFeedback = { ok: true, text: 'Açık test sunucusu doğrulandı ve oturum belleğine yüklendi.' };
            showToast('Xtream bağlantısı başarılı');
          }
        } finally {
          ui.connecting = false;
          renderPage();
        }
      })
    );

    const xtForm = document.getElementById('xtream-form') as HTMLFormElement | null;
    xtForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = (document.getElementById('xt-name') as HTMLInputElement)?.value || 'Xtream Kaynağı';
      const serverUrl = (document.getElementById('xt-url') as HTMLInputElement)?.value || '';
      const username = (document.getElementById('xt-user') as HTMLInputElement)?.value || '';
      const password = (document.getElementById('xt-pass') as HTMLInputElement)?.value || '';
      const vaultPassphrase = (document.getElementById('vault-pass') as HTMLInputElement)?.value || '';
      if (!serverUrl.trim() || !username.trim()) return;

      ui.connecting = true;
      ui.sourceFeedback = null;
      renderPage();
      try {
        const res = await verifyAndPrepareXtreamSource({
          name,
          serverUrl,
          username,
          password,
          persistenceMode: ui.persistenceMode,
          vaultPassphrase
        });
        if (res.report) ui.xtreamReport = res.report;
        if (!res.ok) {
          ui.sourceFeedback = { ok: false, text: res.error };
          return;
        }
        const savedOk = persist((prev) => ({
          ...prev,
          playlists: [res.source, ...prev.playlists.filter((p) => p.id !== res.source.id)],
          activePlaylistId: res.source.id
        }));
        if (ui.persistenceMode === 'encrypted' && !savedOk) {
          ui.sourceFeedback = { ok: false, text: 'Bağlantı doğrulandı ancak depolama hatası nedeniyle kaydedilemedi.' };
          return;
        }
        sessionSecrets[res.source.id] = res.credentials;
        catalog = res.catalog;
        searchIndex = new CatalogSearchIndex(catalog);
        ui.sourceFeedback = {
          ok: true,
          text:
            ui.persistenceMode === 'encrypted'
              ? 'Bağlantı doğrulandı ve 12+ karakterli AES-256-GCM kasasına şifrelenerek kaydedildi.'
              : 'Bağlantı doğrulandı ve yalnızca oturum belleğine (RAM) yüklendi.'
        };
      } finally {
        ui.connecting = false;
        renderPage();
      }
    });

    const m3uForm = document.getElementById('m3u-url-form') as HTMLFormElement | null;
    m3uForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = (document.getElementById('m3u-name') as HTMLInputElement)?.value || 'M3U Listesi';
      const m3uUrl = (document.getElementById('m3u-url') as HTMLInputElement)?.value || '';
      const vaultPassphrase = (document.getElementById('vault-pass') as HTMLInputElement)?.value || '';
      if (!m3uUrl.trim()) return;

      ui.connecting = true;
      ui.sourceFeedback = null;
      renderPage();
      try {
        const res = await verifyAndPrepareM3uUrlSource({
          name,
          m3uUrl,
          persistenceMode: ui.persistenceMode,
          vaultPassphrase
        });
        if (!res.ok) {
          ui.sourceFeedback = { ok: false, text: res.error };
          return;
        }
        const savedOk = persist((prev) => ({
          ...prev,
          playlists: [res.source, ...prev.playlists.filter((p) => p.id !== res.source.id)],
          activePlaylistId: res.source.id
        }));
        if (ui.persistenceMode === 'encrypted' && !savedOk) {
          ui.sourceFeedback = { ok: false, text: 'M3U doğrulandı ancak depolama hatası nedeniyle kaydedilemedi.' };
          return;
        }
        sessionSecrets[res.source.id] = res.credentials;
        catalog = res.catalog;
        searchIndex = new CatalogSearchIndex(catalog);
        ui.sourceFeedback = { ok: true, text: 'M3U kaynağı doğrulandı ve yüklendi.' };
      } finally {
        ui.connecting = false;
        renderPage();
      }
    });

    const m3uFile = document.getElementById('m3u-file') as HTMLInputElement | null;
    m3uFile?.addEventListener('change', () => {
      const file = m3uFile.files?.[0];
      if (!file) return;
      const vaultPassphrase = (document.getElementById('vault-pass') as HTMLInputElement)?.value || '';
      const reader = new FileReader();
      reader.onload = async () => {
        const res = await prepareM3uFileSource({
          name: file.name.replace(/\.(m3u8?)$/i, ''),
          m3uRaw: String(reader.result || ''),
          persistenceMode: ui.persistenceMode,
          vaultPassphrase
        });
        if (!res.ok) {
          ui.sourceFeedback = { ok: false, text: res.error };
          renderPage();
          return;
        }
        const savedOk = persist((prev) => ({
          ...prev,
          playlists: [res.source, ...prev.playlists],
          activePlaylistId: res.source.id
        }));
        if (ui.persistenceMode === 'encrypted' && !savedOk) {
          ui.sourceFeedback = { ok: false, text: 'Dosya ayrıştırıldı ancak depolama kotası nedeniyle kaydedilemedi.' };
          renderPage();
          return;
        }
        sessionSecrets[res.source.id] = res.credentials;
        catalog = res.catalog;
        searchIndex = new CatalogSearchIndex(catalog);
        ui.sourceFeedback = { ok: true, text: `M3U yüklendi: ${catalog.liveChannels.length} kanal, ${catalog.movies.length} film.` };
        renderPage();
      };
      reader.readAsText(file);
    });

    q('[data-toggle-unlock]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.dataset.toggleUnlock!;
        ui.unlockTargetId = ui.unlockTargetId === id ? null : id;
        renderPage();
      })
    );

    q('[data-unlock-pl]').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = b.dataset.unlockPl!;
        const target = localState.playlists.find((p) => p.id === id);
        const pass = (document.getElementById(`unlock-pass-${id}`) as HTMLInputElement)?.value || '';
        if (!target || !pass) return;
        try {
          const creds = await unlockEncryptedSourceCredentials(target, pass);
          await activateUnlockedCredentials(target.id, creds);
        } catch (err) {
          ui.sourceFeedback = { ok: false, text: err instanceof Error ? err.message : 'Kilit açılamadı.' };
          renderPage();
        }
      })
    );

    q('[data-bio-enroll]').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = b.dataset.bioEnroll!;
        const target = localState.playlists.find((p) => p.id === id);
        const creds = sessionSecrets[id];
        if (!target || !creds) return;
        try {
          const bioVault = await enrollSourceBiometricUnlock(target, creds);
          const ok = persist((prev) => ({
            ...prev,
            playlists: prev.playlists.map((p) => (p.id === id ? { ...p, biometricVault: bioVault } : p))
          }));
          ui.sourceFeedback = ok
            ? { ok: true, text: 'Face ID / Touch ID (WebAuthn PRF) etkinleştirildi.' }
            : { ok: false, text: 'Biyometrik kasa kaydedilemedi.' };
        } catch (err) {
          ui.sourceFeedback = { ok: false, text: err instanceof Error ? err.message : 'WebAuthn PRF etkinleştirilemedi.' };
        }
        renderPage();
      })
    );

    q('[data-bio-unlock]').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = b.dataset.bioUnlock!;
        const target = localState.playlists.find((p) => p.id === id);
        if (!target) return;
        try {
          const creds = await unlockSourceWithBiometrics(target);
          await activateUnlockedCredentials(target.id, creds);
        } catch (err) {
          ui.sourceFeedback = {
            ok: false,
            text: err instanceof Error ? `${err.message} Kasa parolasıyla açabilirsiniz.` : 'Biyometrik doğrulama başarısız.'
          };
          renderPage();
        }
      })
    );

    q('[data-select-pl]').forEach((b) =>
      b.addEventListener('click', async () => {
        const pl = localState.playlists.find((p) => p.id === b.dataset.selectPl);
        if (!pl) return;
        if (pl.type === 'demo') {
          persist((prev) => ({ ...prev, activePlaylistId: pl.id }));
          catalog = createMockCatalog();
          searchIndex = new CatalogSearchIndex(catalog);
          renderPage();
          return;
        }
        const cached = await loadCatalogFromIndexedDb(pl.id);
        if (cached) {
          persist((prev) => ({ ...prev, activePlaylistId: pl.id }));
          catalog = cached;
          searchIndex = new CatalogSearchIndex(catalog);
          ui.sourceFeedback = {
            ok: true,
            text: `"${pl.name}" IndexedDB kalıcı önbelleğinden yüklendi.`
          };
          renderPage();
          return;
        }
        const creds = sessionSecrets[pl.id];
        if (!creds) {
          ui.unlockTargetId = pl.id;
          renderPage();
          return;
        }
        await activateUnlockedCredentials(pl.id, creds);
      })
    );

    q('[data-del-pl]').forEach((b) =>
      b.addEventListener('click', () => {
        const delId = b.dataset.delPl!;
        delete sessionSecrets[delId];
        void deleteCatalogFromIndexedDb(delId);
        persist((prev) => {
          const rem = prev.playlists.filter((p) => p.id !== delId);
          return {
            ...prev,
            playlists: rem,
            activePlaylistId: prev.activePlaylistId === delId ? rem[0]?.id || 'source_demo_builtin' : prev.activePlaylistId
          };
        });
        catalog = createMockCatalog();
        searchIndex = new CatalogSearchIndex(catalog);
        renderPage();
      })
    );

    q('[data-move-fav]').forEach((b) =>
      b.addEventListener('click', () => {
        const [idxStr, dir] = b.dataset.moveFav!.split(':') as [string, 'up' | 'down'];
        persist((prev) => ({
          ...prev,
          favoriteChannelIds: reorderList(prev.favoriteChannelIds, Number(idxStr), dir)
        }));
        renderPage();
      })
    );

    q('[data-toggle-cat]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.dataset.toggleCat!;
        persist((prev) => ({
          ...prev,
          hiddenCategoryIds: prev.hiddenCategoryIds.includes(id)
            ? prev.hiddenCategoryIds.filter((x) => x !== id)
            : [...prev.hiddenCategoryIds, id]
        }));
        renderPage();
      })
    );

    q('[data-toggle-kids]').forEach((b) =>
      b.addEventListener('click', () => {
        if (!localState.kidsProfile.enabled) {
          if (persist((prev) => ({ ...prev, kidsProfile: { ...prev.kidsProfile, enabled: true } }))) {
            ui.pinMessage = { ok: true, text: 'Çocuk profili etkinleştirildi.' };
          }
        } else {
          const val = (document.getElementById('kids-pin-in') as HTMLInputElement)?.value || '';
          if (verifyKidsPin(val, localState.kidsProfile)) {
            if (persist((prev) => ({ ...prev, kidsProfile: { ...prev.kidsProfile, enabled: false } }))) {
              ui.pinMessage = { ok: true, text: 'Çocuk profili kapatıldı.' };
            }
          } else {
            ui.pinMessage = { ok: false, text: 'Hatalı PIN. Geçerli 4 haneli PIN girin.' };
          }
        }
        renderPage();
      })
    );

    q('[data-change-pin]').forEach((b) =>
      b.addEventListener('click', () => {
        const curr = (document.getElementById('kids-pin-curr') as HTMLInputElement)?.value || '';
        const nw = (document.getElementById('kids-pin-new') as HTMLInputElement)?.value || '';
        const check = changeKidsPinSecure(curr, nw, localState.kidsProfile);
        if (!check.ok) {
          ui.pinMessage = { ok: false, text: check.error };
        } else if (persist((prev) => ({ ...prev, kidsProfile: check.next }))) {
          ui.pinMessage = { ok: true, text: 'Mevcut PIN doğrulandı ve yeni PIN kaydedildi.' };
        } else {
          ui.pinMessage = { ok: false, text: 'Yeni PIN depolamaya kaydedilemedi.' };
        }
        renderPage();
      })
    );

    q('[data-clear-data]').forEach((b) =>
      b.addEventListener('click', () => {
        localState = clearLocalState();
        void clearAllCatalogsFromIndexedDb();
        for (const k of Object.keys(sessionSecrets)) delete sessionSecrets[k];
        catalog = createMockCatalog();
        searchIndex = new CatalogSearchIndex(catalog);
        showToast('Tüm yerel veriler sıfırlandı.');
        renderPage();
      })
    );
  }

  async function activateUnlockedCredentials(id: string, creds: SourceCredentials) {
    const target = localState.playlists.find((p) => p.id === id);
    if (!target) return;
    ui.connecting = true;
    renderPage();
    try {
      if (target.type === 'm3u_file' && creds.m3uRaw) {
        catalog = parseM3UContent(creds.m3uRaw, target.id, target.name);
      } else if (target.type === 'm3u_url' && creds.m3uUrl) {
        catalog = await fetchM3UFromUrl(creds.m3uUrl, target.id, target.name);
      } else if (target.type === 'xtream' && creds.serverUrl && creds.username !== undefined) {
        const { catalog: xtCat, report } = await fetchXtreamCatalog({
          sourceId: target.id,
          sourceName: target.name,
          serverUrl: creds.serverUrl,
          username: creds.username,
          password: creds.password || ''
        });
        ui.xtreamReport = report;
        if (!xtCat || !report.ok) {
          ui.sourceFeedback = { ok: false, text: report.message };
          return;
        }
        catalog = xtCat;
      }
      sessionSecrets[id] = creds;
      ui.unlockTargetId = null;
      searchIndex = new CatalogSearchIndex(catalog);
      persist((prev) => ({ ...prev, activePlaylistId: id }));
      ui.sourceFeedback = { ok: true, text: `"${target.name}" etkinleştirildi.` };
    } finally {
      ui.connecting = false;
      renderPage();
    }
  }

  renderPage();
}

bootstrapNovaPreview();
