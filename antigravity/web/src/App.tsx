import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Shield } from 'lucide-react';
import type {
  CatalogData,
  LiveChannel,
  NextEpisodeCandidate,
  PlayableMedia,
  PlaybackGuardDecision,
  PlaylistSource,
  SeriesEpisode,
  SeriesItem,
  SourceCredentials,
  SourcePersistenceMode,
  TabId,
  TvFinderTarget,
  VodMovie,
  WatchProgress,
  XtreamTestReport
} from './types/iptv';
import { createMockCatalog } from './data/mockCatalog';
import {
  clearLocalState,
  loadLocalState,
  reorderList,
  saveLocalState,
  type NovaLocalState
} from './services/storage';
import {
  fetchXtreamCatalog,
  fetchXtreamSeriesInfo,
  fetchXtreamVodInfo,
  PUBLIC_TEST_ACCOUNT
} from './services/xtream';
import { verifyPlaybackConnectionGuard } from './services/connectionGuard';
import {
  clearAllCatalogsFromIndexedDb,
  deleteCatalogFromIndexedDb,
  loadCatalogFromIndexedDb,
  saveCatalogToIndexedDb
} from './services/catalogDb';
import {
  importShortcutCatalogFile,
  isShortcutManagedStream
} from './services/shortcutBridge';
import { fetchM3UFromUrl, parseM3UContent } from './services/m3u';
import {
  enrollSourceBiometricUnlock,
  prepareM3uFileSource,
  unlockEncryptedSourceCredentials,
  unlockSourceWithBiometrics,
  verifyAndPrepareM3uUrlSource,
  verifyAndPrepareXtreamSource
} from './services/sourceManager';
import { CatalogSearchIndex } from './services/searchEngine';
import { detectDeviceCapabilities, playerController } from './services/playerController';
import { BottomNav } from './components/BottomNav';
import { ConnectionGuardModal } from './components/ConnectionGuardModal';
import { ExternalPlayerModal } from './components/ExternalPlayerModal';
import { GlobalSearchPanel } from './components/GlobalSearchPanel';
import { HomeView } from './components/HomeView';
import { LiveTvView } from './components/LiveTvView';
import { MovieDetailSheet, SeriesDetailSheet } from './components/MediaDetailModals';
import { MoviesView } from './components/MoviesView';
import { SeriesView } from './components/SeriesView';
import { SettingsView } from './components/SettingsView';
import { TvFinderModal } from './components/TvFinderModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';

function computeNextEpisode(
  series: SeriesItem,
  currentEp: SeriesEpisode
): NextEpisodeCandidate | undefined {
  const orderedSeasons = [...series.seasons].sort((a, b) => a.seasonNumber - b.seasonNumber);
  for (let sIdx = 0; sIdx < orderedSeasons.length; sIdx++) {
    const season = orderedSeasons[sIdx];
    if (season.seasonNumber !== currentEp.seasonNum) continue;
    const epIdx = season.episodes.findIndex((e) => e.id === currentEp.id);
    if (epIdx >= 0 && epIdx + 1 < season.episodes.length) {
      return {
        seriesId: series.id,
        seriesTitle: series.title,
        episode: season.episodes[epIdx + 1]
      };
    }
    if (sIdx + 1 < orderedSeasons.length && orderedSeasons[sIdx + 1].episodes.length > 0) {
      return {
        seriesId: series.id,
        seriesTitle: series.title,
        episode: orderedSeasons[sIdx + 1].episodes[0]
      };
    }
  }
  return undefined;
}

export const App: React.FC = () => {
  const [localState, setLocalState] = useState<NovaLocalState>(() => loadLocalState());
  const [sessionSecrets, setSessionSecrets] = useState<Record<string, SourceCredentials>>({});
  const [catalog, setCatalog] = useState<CatalogData>(() => createMockCatalog());
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [liveInitialFilter, setLiveInitialFilter] = useState<'all' | 'sports'>('all');

  const [detailMovieId, setDetailMovieId] = useState<string | null>(null);
  const [loadingMovieInfo, setLoadingMovieInfo] = useState(false);
  const [detailSeriesId, setDetailSeriesId] = useState<string | null>(null);
  const [loadingSeriesInfo, setLoadingSeriesInfo] = useState(false);

  const [tvFinderTarget, setTvFinderTarget] = useState<TvFinderTarget | null>(null);
  const [activeMedia, setActiveMedia] = useState<PlayableMedia | null>(null);
  const [externalPlayerMedia, setExternalPlayerMedia] = useState<PlayableMedia | null>(null);

  const [xtreamReport, setXtreamReport] = useState<XtreamTestReport | null>(null);
  const [sourceFeedback, setSourceFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [capabilities, setCapabilities] = useState(() => detectDeviceCapabilities());

  // Automatically restore cached 100K Shortcut catalog from IndexedDB on Home Screen PWA launch
  useEffect(() => {
    const activeId = localState.activePlaylistId;
    if (!activeId || activeId === 'source_demo_builtin') return;
    let cancelled = false;
    loadCatalogFromIndexedDb(activeId)
      .then((cached) => {
        if (!cancelled && cached) {
          setCatalog(cached);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [localState.activePlaylistId]);

  // Persist changes and verify storage did not fail
  const updateLocalStateAndVerify = useCallback(
    (updater: (prev: NovaLocalState) => NovaLocalState): boolean => {
      let saveOk = true;
      setLocalState((prev) => {
        const next = updater(prev);
        const res = saveLocalState(next);
        if (!res.ok) {
          saveOk = false;
          setStorageError(res.error || 'Tarayıcı depolama kaydı başarısız oldu.');
        } else {
          setStorageError(null);
        }
        return next;
      });
      return saveOk;
    },
    []
  );

  useEffect(() => {
    const onResize = () => setCapabilities(detectDeviceCapabilities());
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  // Build inverted search index ONLY when catalog changes (never on keystrokes)
  const searchIndex = useMemo(() => new CatalogSearchIndex(catalog), [catalog]);

  const kidsOnly = localState.kidsProfile.enabled;

  const visibleLiveCategories = useMemo(
    () =>
      catalog.liveCategories.filter((c) => {
        if (localState.hiddenCategoryIds.includes(c.id)) return false;
        if (kidsOnly && !c.isKidsSafe) return false;
        return true;
      }),
    [catalog.liveCategories, localState.hiddenCategoryIds, kidsOnly]
  );

  const visibleChannels = useMemo(
    () =>
      catalog.liveChannels.filter((ch) => {
        if (localState.hiddenCategoryIds.includes(ch.categoryId)) return false;
        if (kidsOnly && !ch.isKidsSafe) return false;
        return true;
      }),
    [catalog.liveChannels, localState.hiddenCategoryIds, kidsOnly]
  );

  const visibleMovieCategories = useMemo(
    () =>
      catalog.movieCategories.filter((c) => {
        if (localState.hiddenCategoryIds.includes(c.id)) return false;
        if (kidsOnly && !c.isKidsSafe) return false;
        return true;
      }),
    [catalog.movieCategories, localState.hiddenCategoryIds, kidsOnly]
  );

  const visibleMovies = useMemo(
    () =>
      catalog.movies.filter((m) => {
        if (localState.hiddenCategoryIds.includes(m.categoryId)) return false;
        if (kidsOnly && !m.isKidsSafe) return false;
        return true;
      }),
    [catalog.movies, localState.hiddenCategoryIds, kidsOnly]
  );

  const visibleSeriesCategories = useMemo(
    () =>
      catalog.seriesCategories.filter((c) => {
        if (localState.hiddenCategoryIds.includes(c.id)) return false;
        if (kidsOnly && !c.isKidsSafe) return false;
        return true;
      }),
    [catalog.seriesCategories, localState.hiddenCategoryIds, kidsOnly]
  );

  const visibleSeries = useMemo(
    () =>
      catalog.series.filter((s) => {
        if (localState.hiddenCategoryIds.includes(s.categoryId)) return false;
        if (kidsOnly && !s.isKidsSafe) return false;
        return true;
      }),
    [catalog.series, localState.hiddenCategoryIds, kidsOnly]
  );

  // Kids-safe sets for filtering History & Continue Watching even across sessions
  const kidsSafeIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of catalog.liveChannels) if (c.isKidsSafe) set.add(c.id);
    for (const m of catalog.movies) if (m.isKidsSafe) set.add(m.id);
    for (const s of catalog.series) {
      if (s.isKidsSafe) {
        set.add(s.id);
        for (const sn of s.seasons) {
          for (const ep of sn.episodes) set.add(ep.id);
        }
      }
    }
    return set;
  }, [catalog]);

  const visibleRecentlyWatched = useMemo(
    () =>
      localState.recentlyWatched.filter(
        (r) => !kidsOnly || r.isKidsSafe === true || kidsSafeIds.has(r.mediaId)
      ),
    [localState.recentlyWatched, kidsOnly, kidsSafeIds]
  );

  const visibleContinueList: WatchProgress[] = useMemo(
    () =>
      Object.values(localState.continueWatching)
        .filter((p) => !kidsOnly || p.isKidsSafe === true || kidsSafeIds.has(p.mediaId))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 12),
    [localState.continueWatching, kidsOnly, kidsSafeIds]
  );

  const recordRecent = useCallback(
    (item: {
      mediaId: string;
      kind: 'live' | 'movie' | 'episode';
      title: string;
      subtitle?: string;
      isKidsSafe?: boolean;
      seriesId?: string;
    }) => {
      updateLocalStateAndVerify((prev) => {
        const filtered = prev.recentlyWatched.filter((r) => r.mediaId !== item.mediaId);
        return {
          ...prev,
          recentlyWatched: [{ ...item, watchedAt: Date.now() }, ...filtered].slice(0, 24)
        };
      });
    },
    [updateLocalStateAndVerify]
  );

  const activeSource = localState.playlists.find((p) => p.id === localState.activePlaylistId);
  const activeSecrets = activeSource ? sessionSecrets[activeSource.id] : undefined;

  const [blockedPlayback, setBlockedPlayback] = useState<{
    decision: PlaybackGuardDecision;
    pendingMedia: PlayableMedia;
    recentPayload: {
      mediaId: string;
      kind: 'live' | 'movie' | 'episode';
      title: string;
      subtitle?: string;
      isKidsSafe?: boolean;
      seriesId?: string;
    };
  } | null>(null);
  const [checkingConnection, setCheckingConnection] = useState(false);

  const launchGuardedPlayback = useCallback(
    async (
      candidate: PlayableMedia,
      recentPayload: {
        mediaId: string;
        kind: 'live' | 'movie' | 'episode';
        title: string;
        subtitle?: string;
        isKidsSafe?: boolean;
        seriesId?: string;
      }
    ) => {
      // Close any existing NOVA TV playback session BEFORE probing active connections on the server
      playerController.teardown();
      setActiveMedia(null);

      // Shortcut-imported catalogs hold zero credentials in browser; launch Apple Shortcut + VLC/Outplayer modal!
      if (isShortcutManagedStream(candidate.streamUrl)) {
        setBlockedPlayback(null);
        recordRecent(recentPayload);
        setExternalPlayerMedia(candidate);
        return;
      }

      setCheckingConnection(true);
      try {
        const decision = await verifyPlaybackConnectionGuard({
          streamUrl: candidate.streamUrl,
          source: activeSource,
          credentials: activeSecrets
        });

        if (decision.accountInfo) {
          setCatalog((prev) => ({
            ...prev,
            accountInfo: decision.accountInfo
          }));
        }

        if (!decision.allowed) {
          setBlockedPlayback({ decision, pendingMedia: candidate, recentPayload });
          return;
        }

        setBlockedPlayback(null);
        recordRecent(recentPayload);
        setActiveMedia(candidate);
      } finally {
        setCheckingConnection(false);
      }
    },
    [activeSource, activeSecrets, recordRecent]
  );

  const playChannel = useCallback(
    (ch: LiveChannel) => {
      void launchGuardedPlayback(
        {
          id: ch.id,
          kind: 'live',
          title: ch.name,
          subtitle: ch.categoryName,
          streamUrl: ch.streamUrl,
          accentColor: ch.accentColor,
          isKidsSafe: ch.isKidsSafe
        },
        {
          mediaId: ch.id,
          kind: 'live',
          title: ch.name,
          subtitle: ch.categoryName,
          isKidsSafe: ch.isKidsSafe
        }
      );
    },
    [launchGuardedPlayback]
  );

  const playMovie = useCallback(
    (mov: VodMovie, startPositionSec?: number) => {
      const subParts = [mov.year ? String(mov.year) : null, mov.categoryName].filter(Boolean);
      void launchGuardedPlayback(
        {
          id: mov.id,
          kind: 'movie',
          title: mov.title,
          subtitle: subParts.join(' • '),
          streamUrl: mov.streamUrl,
          accentColor: mov.accentColor,
          isKidsSafe: mov.isKidsSafe,
          startPositionSec
        },
        {
          mediaId: mov.id,
          kind: 'movie',
          title: mov.title,
          subtitle: subParts.join(' • '),
          isKidsSafe: mov.isKidsSafe
        }
      );
    },
    [launchGuardedPlayback]
  );

  const playEpisode = useCallback(
    (ser: SeriesItem, ep: SeriesEpisode, startPositionSec?: number) => {
      const sub = `${ser.title} • S${ep.seasonNum}B${ep.episodeNum}`;
      void launchGuardedPlayback(
        {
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
          startPositionSec,
          nextEpisode: computeNextEpisode(ser, ep)
        },
        {
          mediaId: ep.id,
          kind: 'episode',
          title: ep.title,
          subtitle: sub,
          isKidsSafe: ser.isKidsSafe,
          seriesId: ser.id
        }
      );
    },
    [launchGuardedPlayback]
  );

  const handlePlayNextEpisode = useCallback(
    (next: NextEpisodeCandidate) => {
      const ser = catalog.series.find((s) => s.id === next.seriesId);
      if (ser) {
        playEpisode(ser, next.episode, 0);
      }
    },
    [catalog.series, playEpisode]
  );

  const handleSaveProgress = useCallback(
    (positionSec: number, durationSec: number) => {
      if (!activeMedia || activeMedia.kind === 'live') return;
      updateLocalStateAndVerify((prev) => {
        const nextMap = { ...prev.continueWatching };
        // Remove from Continue Watching when finished (>= 95%)
        if (durationSec > 30 && positionSec / durationSec >= 0.95) {
          delete nextMap[activeMedia.id];
        } else if (positionSec >= 5) {
          nextMap[activeMedia.id] = {
            mediaId: activeMedia.id,
            kind: activeMedia.kind,
            title: activeMedia.title,
            subtitle: activeMedia.subtitle,
            positionSec,
            durationSec,
            updatedAt: Date.now(),
            isKidsSafe: activeMedia.isKidsSafe,
            seriesId: activeMedia.seriesId,
            seasonNum: activeMedia.seasonNum,
            episodeNum: activeMedia.episodeNum
          };
        }
        return { ...prev, continueWatching: nextMap };
      });
    },
    [activeMedia, updateLocalStateAndVerify]
  );

  const openMovieDetail = useCallback(
    async (mov: VodMovie) => {
      setDetailMovieId(mov.id);
      if (
        !mov.infoLoaded &&
        activeSource?.type === 'xtream' &&
        activeSecrets?.serverUrl &&
        activeSecrets.username
      ) {
        setLoadingMovieInfo(true);
        try {
          const patch = await fetchXtreamVodInfo({
            serverUrl: activeSecrets.serverUrl,
            username: activeSecrets.username,
            password: activeSecrets.password || '',
            vodId: mov.streamId
          });
          setCatalog((prev) => ({
            ...prev,
            movies: prev.movies.map((m) => (m.id === mov.id ? { ...m, ...patch } : m))
          }));
        } catch {
          // Keep existing stream list fields without fabricating missing info
        } finally {
          setLoadingMovieInfo(false);
        }
      }
    },
    [activeSource, activeSecrets]
  );

  const openSeriesDetail = useCallback(
    async (ser: SeriesItem) => {
      setDetailSeriesId(ser.id);
      if (
        ser.seasons.length === 0 &&
        activeSource?.type === 'xtream' &&
        activeSecrets?.serverUrl &&
        activeSecrets.username
      ) {
        setLoadingSeriesInfo(true);
        try {
          const { seasons, metaPatch } = await fetchXtreamSeriesInfo({
            serverUrl: activeSecrets.serverUrl,
            username: activeSecrets.username,
            password: activeSecrets.password || '',
            seriesId: ser.seriesId
          });
          setCatalog((prev) => ({
            ...prev,
            series: prev.series.map((s) =>
              s.id === ser.id ? { ...s, ...metaPatch, seasons } : s
            )
          }));
        } catch {
          // ignore
        } finally {
          setLoadingSeriesInfo(false);
        }
      }
    },
    [activeSource, activeSecrets]
  );

  const toggleWatchlist = useCallback(
    (mediaId: string, kind: 'live' | 'movie' | 'series', isKidsSafe?: boolean) => {
      updateLocalStateAndVerify((prev) => {
        const exists = prev.watchlist.some((w) => w.mediaId === mediaId);
        return {
          ...prev,
          watchlist: exists
            ? prev.watchlist.filter((w) => w.mediaId !== mediaId)
            : [{ mediaId, kind, addedAt: Date.now(), isKidsSafe }, ...prev.watchlist]
        };
      });
    },
    [updateLocalStateAndVerify]
  );

  const loadUnlockedSourceCatalog = useCallback(
    async (source: PlaylistSource, creds?: SourceCredentials): Promise<boolean> => {
      if (source.type === 'demo') {
        setCatalog(createMockCatalog());
        return true;
      }
      if (!creds) {
        setSourceFeedback({
          ok: false,
          text: 'Bu kaynak kilitli. Bağlanmak için kasa parolasını veya Face ID doğrulamasını kullanın.'
        });
        return false;
      }
      if (source.type === 'm3u_file' && creds.m3uRaw) {
        setCatalog(parseM3UContent(creds.m3uRaw, source.id, source.name));
        return true;
      }
      if (source.type === 'm3u_url' && creds.m3uUrl) {
        setConnecting(true);
        try {
          const parsed = await fetchM3UFromUrl(creds.m3uUrl, source.id, source.name);
          setCatalog(parsed);
          return true;
        } catch {
          setSourceFeedback({ ok: false, text: 'M3U kaynağına şu anda ulaşılamıyor.' });
          return false;
        } finally {
          setConnecting(false);
        }
      }
      if (source.type === 'xtream' && creds.serverUrl && creds.username !== undefined) {
        setConnecting(true);
        try {
          const { catalog: xtCatalog, report } = await fetchXtreamCatalog({
            sourceId: source.id,
            sourceName: source.name,
            serverUrl: creds.serverUrl,
            username: creds.username,
            password: creds.password || '',
            timeoutMs: PUBLIC_TEST_ACCOUNT.timeoutMs
          });
          setXtreamReport(report);
          if (xtCatalog && report.ok) {
            setCatalog(xtCatalog);
            return true;
          }
          return false;
        } finally {
          setConnecting(false);
        }
      }
      return false;
    },
    []
  );

  const commitVerifiedSource = useCallback(
    (source: PlaylistSource, credentials: SourceCredentials, nextCatalog: CatalogData): boolean => {
      const persistedOk = updateLocalStateAndVerify((prev) => ({
        ...prev,
        playlists: [source, ...prev.playlists.filter((p) => p.id !== source.id)],
        activePlaylistId: source.id
      }));
      if (source.persistenceMode === 'encrypted' && !persistedOk) {
        return false;
      }
      setSessionSecrets((prev) => ({ ...prev, [source.id]: credentials }));
      setCatalog(nextCatalog);
      return true;
    },
    [updateLocalStateAndVerify]
  );

  const connectPublicTestAccount = async () => {
    setConnecting(true);
    setSourceFeedback(null);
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
      if (res.report) setXtreamReport(res.report);
      if (!res.ok) {
        setSourceFeedback({ ok: false, text: res.error });
        return;
      }
      commitVerifiedSource(res.source, res.credentials, res.catalog);
      setSourceFeedback({
        ok: true,
        text: 'Açık test sunucusu doğrulandı ve yalnızca oturum belleğine yüklendi.'
      });
    } finally {
      setConnecting(false);
    }
  };

  const addXtreamSource = async (
    name: string,
    serverUrl: string,
    username: string,
    password: string,
    persistenceMode: SourcePersistenceMode,
    vaultPassphrase?: string
  ): Promise<boolean> => {
    setConnecting(true);
    setSourceFeedback(null);
    try {
      const res = await verifyAndPrepareXtreamSource({
        name,
        serverUrl,
        username,
        password,
        persistenceMode,
        vaultPassphrase
      });
      if (res.report) setXtreamReport(res.report);
      if (!res.ok) {
        setSourceFeedback({ ok: false, text: res.error });
        return false;
      }
      const savedOk = commitVerifiedSource(res.source, res.credentials, res.catalog);
      if (!savedOk) {
        setSourceFeedback({
          ok: false,
          text: 'Bağlantı doğrulandı ancak tarayıcı depolaması (localStorage) yazmayı reddettiği için kalıcı kayıt yapılamadı.'
        });
        return false;
      }
      setSourceFeedback({
        ok: true,
        text:
          persistenceMode === 'encrypted'
            ? 'Bağlantı doğrulandı ve kimlik bilgileri 12+ karakterli AES-256-GCM kasasına şifrelenerek kaydedildi.'
            : 'Bağlantı doğrulandı; kimlik bilgileri tarayıcıya kaydedilmeden yalnızca oturum belleğinde (RAM) tutuluyor.'
      });
      return true;
    } finally {
      setConnecting(false);
    }
  };

  const addM3uUrl = async (
    name: string,
    url: string,
    persistenceMode: SourcePersistenceMode,
    vaultPassphrase?: string
  ): Promise<boolean> => {
    setConnecting(true);
    setSourceFeedback(null);
    try {
      const res = await verifyAndPrepareM3uUrlSource({
        name,
        m3uUrl: url,
        persistenceMode,
        vaultPassphrase
      });
      if (!res.ok) {
        setSourceFeedback({ ok: false, text: res.error });
        return false;
      }
      const savedOk = commitVerifiedSource(res.source, res.credentials, res.catalog);
      if (!savedOk) {
        setSourceFeedback({
          ok: false,
          text: 'M3U doğrulandı ancak tarayıcı depolamasına yazılamadığı için kalıcı kayıt başarısız oldu.'
        });
        return false;
      }
      setSourceFeedback({
        ok: true,
        text:
          persistenceMode === 'encrypted'
            ? 'M3U listesi doğrulandı ve AES-256-GCM kasasına şifrelenerek kaydedildi.'
            : 'M3U listesi doğrulandı ve yalnızca oturum belleğine yüklendi.'
      });
      return true;
    } finally {
      setConnecting(false);
    }
  };

  const importM3uFile = async (
    name: string,
    content: string,
    persistenceMode: SourcePersistenceMode,
    vaultPassphrase?: string
  ): Promise<boolean> => {
    setSourceFeedback(null);
    const res = await prepareM3uFileSource({
      name,
      m3uRaw: content,
      persistenceMode,
      vaultPassphrase
    });
    if (!res.ok) {
      setSourceFeedback({ ok: false, text: res.error });
      return false;
    }
    const savedOk = commitVerifiedSource(res.source, res.credentials, res.catalog);
    if (!savedOk) {
      setSourceFeedback({
        ok: false,
        text: 'M3U dosyası ayrıştırıldı ancak depolama kotası nedeniyle kalıcı kaydedilemedi.'
      });
      return false;
    }
    setSourceFeedback({
      ok: true,
      text:
        persistenceMode === 'encrypted'
          ? 'M3U dosyası ayrıştırıldı ve AES-256-GCM kasasına şifrelenerek kaydedildi.'
          : 'M3U dosyası ayrıştırıldı ve yalnızca oturum belleğine alındı.'
    });
    return true;
  };

  const importShortcutCatalog = async (rawContent: string, fileName: string): Promise<boolean> => {
    setConnecting(true);
    setSourceFeedback(null);
    try {
      const cleanLabel = fileName.replace(/\.(json|m3u8?)$/i, '').trim() || 'iPhone Kısayol Kataloğu';
      const { source, catalog: importedCatalog, summary } = await importShortcutCatalogFile(
        rawContent,
        {
          sourceId: 'shortcut_local_catalog',
          sourceName: `Kısayol: ${cleanLabel}`
        }
      );
      const idbSaved = await saveCatalogToIndexedDb(source.id, importedCatalog);
      updateLocalStateAndVerify((prev) => ({
        ...prev,
        playlists: [source, ...prev.playlists.filter((p) => p.id !== source.id)],
        activePlaylistId: source.id
      }));
      setCatalog(importedCatalog);
      setSourceFeedback({
        ok: true,
        text: idbSaved
          ? `${summary} (IndexedDB'ye kalıcı olarak kaydedildi; her açılışta otomatik yüklenir.)`
          : `${summary} (Oturum belleğine yüklendi.)`
      });
      return true;
    } catch (err) {
      setSourceFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Kısayol katalog dosyası okunamadı.'
      });
      return false;
    } finally {
      setConnecting(false);
    }
  };

  const unlockPlaylist = async (id: string, passphrase: string): Promise<boolean> => {
    const target = localState.playlists.find((p) => p.id === id);
    if (!target) return false;
    setSourceFeedback(null);
    try {
      const creds = await unlockEncryptedSourceCredentials(target, passphrase);
      const loaded = await loadUnlockedSourceCatalog(target, creds);
      if (!loaded) return false;
      setSessionSecrets((prev) => ({ ...prev, [id]: creds }));
      updateLocalStateAndVerify((prev) => ({ ...prev, activePlaylistId: id }));
      setSourceFeedback({ ok: true, text: `"${target.name}" kaynağının kilidi açıldı ve bağlanıldı.` });
      return true;
    } catch (err) {
      setSourceFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Şifreli kaynak çözülemedi.'
      });
      return false;
    }
  };

  const enrollBiometricForPlaylist = async (id: string): Promise<boolean> => {
    const target = localState.playlists.find((p) => p.id === id);
    const creds = sessionSecrets[id];
    if (!target || !creds) {
      setSourceFeedback({ ok: false, text: 'Önce kaynağın kilidini kasa parolasıyla açın.' });
      return false;
    }
    try {
      const bioVault = await enrollSourceBiometricUnlock(target, creds);
      const savedOk = updateLocalStateAndVerify((prev) => ({
        ...prev,
        playlists: prev.playlists.map((p) =>
          p.id === id ? { ...p, biometricVault: bioVault } : p
        )
      }));
      if (!savedOk) {
        setSourceFeedback({ ok: false, text: 'Biyometrik kasa verisi depolamaya kaydedilemedi.' });
        return false;
      }
      setSourceFeedback({
        ok: true,
        text: 'Face ID / Touch ID (WebAuthn PRF) biyometrik kilit açma etkinleştirildi. Anahtar açık saklanmaz.'
      });
      return true;
    } catch (err) {
      setSourceFeedback({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : 'Biyometrik PRF etkinleştirilemedi; Kasa Parolası kullanılmaya devam edilecek.'
      });
      return false;
    }
  };

  const biometricUnlockPlaylist = async (id: string): Promise<boolean> => {
    const target = localState.playlists.find((p) => p.id === id);
    if (!target) return false;
    setSourceFeedback(null);
    try {
      const creds = await unlockSourceWithBiometrics(target);
      const loaded = await loadUnlockedSourceCatalog(target, creds);
      if (!loaded) return false;
      setSessionSecrets((prev) => ({ ...prev, [id]: creds }));
      updateLocalStateAndVerify((prev) => ({ ...prev, activePlaylistId: id }));
      setSourceFeedback({
        ok: true,
        text: `"${target.name}" Face ID / WebAuthn PRF ile açıldı ve bağlanıldı.`
      });
      return true;
    } catch (err) {
      setSourceFeedback({
        ok: false,
        text:
          err instanceof Error
            ? `${err.message} Kasa parolasıyla açabilirsiniz.`
            : 'Biyometrik doğrulama başarısız; kasa parolasıyla açabilirsiniz.'
      });
      return false;
    }
  };

  const resumeItem = useCallback(
    (prog: WatchProgress) => {
      if (prog.kind === 'movie') {
        const mov = visibleMovies.find((m) => m.id === prog.mediaId);
        if (mov) playMovie(mov, prog.positionSec);
      } else if (prog.kind === 'episode' && prog.seriesId) {
        const ser = visibleSeries.find((s) => s.id === prog.seriesId);
        const ep = ser?.seasons.flatMap((s) => s.episodes).find((e) => e.id === prog.mediaId);
        if (ser && ep) playEpisode(ser, ep, prog.positionSec);
      }
    },
    [visibleMovies, visibleSeries, playMovie, playEpisode]
  );

  const detailMovie = detailMovieId ? catalog.movies.find((m) => m.id === detailMovieId) ?? null : null;
  const detailSeries = detailSeriesId ? catalog.series.find((s) => s.id === detailSeriesId) ?? null : null;

  return (
    <div className="nova-shell">
      <header className="nova-header">
        <div className="nova-brand">
          <div className="nova-brand-mark">N</div>
          <div>
            <h1>NOVA TV 2.0</h1>
          </div>
        </div>
        <div className="nova-header-actions">
          {kidsOnly && (
            <span className="badge kids">
              <Shield size={12} /> Çocuk Profili
            </span>
          )}
          <span className="badge">{catalog.isMockFallback ? 'Demo Modu' : 'Canlı Kaynak'}</span>
        </div>
      </header>

      <main className="nova-main">
        {activeTab === 'home' && (
          <GlobalSearchPanel
            searchIndex={searchIndex}
            kidsOnly={kidsOnly}
            hiddenCategoryIds={localState.hiddenCategoryIds}
            searchHistory={localState.searchHistory}
            onRecordSearchHistory={(query) =>
              updateLocalStateAndVerify((prev) => ({
                ...prev,
                searchHistory: [
                  { query, timestamp: Date.now(), isKidsSafeContext: kidsOnly },
                  ...prev.searchHistory.filter((h) => h.query.toLowerCase() !== query.toLowerCase())
                ].slice(0, 15)
              }))
            }
            onRemoveSearchHistoryItem={(query) =>
              updateLocalStateAndVerify((prev) => ({
                ...prev,
                searchHistory: prev.searchHistory.filter((h) => h.query !== query)
              }))
            }
            onClearSearchHistory={() =>
              updateLocalStateAndVerify((prev) => ({ ...prev, searchHistory: [] }))
            }
            onPlayChannel={playChannel}
            onOpenMovie={openMovieDetail}
            onOpenSeries={openSeriesDetail}
            onOpenTvFinder={setTvFinderTarget}
            childrenWhenIdle={
              <HomeView
                catalog={catalog}
                visibleChannels={visibleChannels}
                visibleMovies={visibleMovies}
                visibleSeries={visibleSeries}
                favoriteChannelIds={localState.favoriteChannelIds}
                watchlist={localState.watchlist}
                recentlyWatched={visibleRecentlyWatched}
                continueWatching={visibleContinueList}
                kidsOnly={kidsOnly}
                onPlayChannel={playChannel}
                onOpenMovie={openMovieDetail}
                onOpenSeries={openSeriesDetail}
                onResumeItem={resumeItem}
                onToggleWatchlist={toggleWatchlist}
                onOpenTvFinder={setTvFinderTarget}
                onOpenSports={() => {
                  setLiveInitialFilter('sports');
                  setActiveTab('live');
                }}
              />
            }
          />
        )}

        {activeTab === 'live' && (
          <LiveTvView
            categories={visibleLiveCategories}
            channels={visibleChannels}
            epg={catalog.epg}
            favoriteChannelIds={localState.favoriteChannelIds}
            initialFilter={liveInitialFilter}
            onToggleFavorite={(id) =>
              updateLocalStateAndVerify((prev) => ({
                ...prev,
                favoriteChannelIds: prev.favoriteChannelIds.includes(id)
                  ? prev.favoriteChannelIds.filter((x) => x !== id)
                  : [...prev.favoriteChannelIds, id]
              }))
            }
            onPlayChannel={playChannel}
            onOpenTvFinder={setTvFinderTarget}
          />
        )}

        {activeTab === 'movies' && (
          <MoviesView
            categories={visibleMovieCategories}
            movies={visibleMovies}
            favoriteVodIds={localState.favoriteVodIds}
            watchlist={localState.watchlist}
            continueWatching={localState.continueWatching}
            onSelectMovie={openMovieDetail}
          />
        )}

        {activeTab === 'series' && (
          <SeriesView
            categories={visibleSeriesCategories}
            series={visibleSeries}
            watchlist={localState.watchlist}
            onSelectSeries={openSeriesDetail}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            catalog={catalog}
            playlists={localState.playlists}
            activePlaylistId={localState.activePlaylistId}
            unlockedSourceIds={Object.keys(sessionSecrets)}
            favoriteChannelIds={localState.favoriteChannelIds}
            allChannels={catalog.liveChannels}
            hiddenCategoryIds={localState.hiddenCategoryIds}
            kidsProfile={localState.kidsProfile}
            capabilities={capabilities}
            xtreamReport={xtreamReport}
            sourceFeedback={sourceFeedback}
            storageError={storageError}
            connecting={connecting}
            onConnectPublicTestAccount={connectPublicTestAccount}
            onAddXtreamSource={addXtreamSource}
            onAddM3uUrl={addM3uUrl}
            onImportM3uFile={importM3uFile}
            onImportShortcutCatalog={importShortcutCatalog}
            onSelectPlaylist={(id) => {
              const target = localState.playlists.find((p) => p.id === id);
              if (!target) return;
              if (target.type === 'demo') {
                updateLocalStateAndVerify((prev) => ({ ...prev, activePlaylistId: id }));
                setCatalog(createMockCatalog());
                return;
              }
              const creds = sessionSecrets[id];
              if (creds) {
                updateLocalStateAndVerify((prev) => ({ ...prev, activePlaylistId: id }));
                void loadUnlockedSourceCatalog(target, creds);
                return;
              }
              void loadCatalogFromIndexedDb(id).then((cached) => {
                if (cached) {
                  updateLocalStateAndVerify((prev) => ({ ...prev, activePlaylistId: id }));
                  setCatalog(cached);
                }
              });
            }}
            onUnlockPlaylist={unlockPlaylist}
            onEnrollBiometricUnlock={enrollBiometricForPlaylist}
            onBiometricUnlockPlaylist={biometricUnlockPlaylist}
            onDeletePlaylist={(id) => {
              void deleteCatalogFromIndexedDb(id);
              setSessionSecrets((prev) => {
                const next = { ...prev };
                delete next[id];
                return next;
              });
              updateLocalStateAndVerify((prev) => {
                const remaining = prev.playlists.filter((p) => p.id !== id);
                const nextActive =
                  prev.activePlaylistId === id
                    ? remaining[0]?.id || 'source_demo_builtin'
                    : prev.activePlaylistId;
                if (prev.activePlaylistId === id) {
                  setCatalog(createMockCatalog());
                }
                return {
                  ...prev,
                  playlists: remaining,
                  activePlaylistId: nextActive
                };
              });
            }}
            onToggleCategoryHidden={(catId) =>
              updateLocalStateAndVerify((prev) => ({
                ...prev,
                hiddenCategoryIds: prev.hiddenCategoryIds.includes(catId)
                  ? prev.hiddenCategoryIds.filter((x) => x !== catId)
                  : [...prev.hiddenCategoryIds, catId]
              }))
            }
            onMoveFavorite={(idx, dir) =>
              updateLocalStateAndVerify((prev) => ({
                ...prev,
                favoriteChannelIds: reorderList(prev.favoriteChannelIds, idx, dir)
              }))
            }
            onUpdateKidsProfile={(next) =>
              updateLocalStateAndVerify((prev) => ({ ...prev, kidsProfile: next }))
            }
            onClearAllData={() => {
              void clearAllCatalogsFromIndexedDb();
              const reset = clearLocalState();
              setSessionSecrets({});
              setLocalState(reset);
              setCatalog(createMockCatalog());
              setSourceFeedback({ ok: true, text: 'Tüm yerel veriler ve oturum belleği temizlendi.' });
            }}
          />
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onChange={(tab) => {
          if (tab === 'live') setLiveInitialFilter('all');
          setActiveTab(tab);
        }}
      />

      {detailMovie && (
        <MovieDetailSheet
          movie={detailMovie}
          isFavorite={localState.favoriteVodIds.includes(detailMovie.id)}
          inWatchlist={localState.watchlist.some((w) => w.mediaId === detailMovie.id)}
          progress={localState.continueWatching[detailMovie.id]}
          loadingInfo={loadingMovieInfo}
          onClose={() => setDetailMovieId(null)}
          onPlay={playMovie}
          onToggleFavorite={(id) =>
            updateLocalStateAndVerify((prev) => ({
              ...prev,
              favoriteVodIds: prev.favoriteVodIds.includes(id)
                ? prev.favoriteVodIds.filter((x) => x !== id)
                : [...prev.favoriteVodIds, id]
            }))
          }
          onToggleWatchlist={(id, safe) => toggleWatchlist(id, 'movie', safe)}
          onOpenTvFinder={(t) => setTvFinderTarget(t)}
        />
      )}

      {detailSeries && (
        <SeriesDetailSheet
          series={detailSeries}
          inWatchlist={localState.watchlist.some((w) => w.mediaId === detailSeries.id)}
          continueWatching={localState.continueWatching}
          loadingSeasons={loadingSeriesInfo}
          onClose={() => setDetailSeriesId(null)}
          onPlayEpisode={playEpisode}
          onToggleWatchlist={(id, safe) => toggleWatchlist(id, 'series', safe)}
          onOpenTvFinder={(t) => setTvFinderTarget(t)}
        />
      )}

      {tvFinderTarget && (
        <TvFinderModal
          catalog={catalog}
          initialTarget={tvFinderTarget}
          onClose={() => setTvFinderTarget(null)}
          onPlayTarget={(target) => {
            if (target.kind === 'live') {
              const ch = catalog.liveChannels.find((c) => c.id === target.id);
              if (ch) playChannel(ch);
            } else if (target.kind === 'movie') {
              const mov = catalog.movies.find((m) => m.id === target.id);
              if (mov) playMovie(mov, localState.continueWatching[mov.id]?.positionSec);
            } else {
              const ser = catalog.series.find((s) => s.id === target.id);
              if (ser) void openSeriesDetail(ser);
            }
          }}
        />
      )}

      {externalPlayerMedia && (
        <ExternalPlayerModal
          media={externalPlayerMedia}
          onClose={() => setExternalPlayerMedia(null)}
        />
      )}

      {blockedPlayback && (
        <ConnectionGuardModal
          decision={blockedPlayback.decision}
          media={blockedPlayback.pendingMedia}
          checking={checkingConnection}
          onRecheck={() =>
            void launchGuardedPlayback(
              blockedPlayback.pendingMedia,
              blockedPlayback.recentPayload
            )
          }
          onClose={() => setBlockedPlayback(null)}
        />
      )}

      {activeMedia && (
        <VideoPlayerModal
          media={activeMedia}
          channels={visibleChannels}
          epg={catalog.epg}
          visualSettings={localState.visualSettings}
          capabilities={capabilities}
          onVisualSettingsChange={(next) =>
            updateLocalStateAndVerify((prev) => ({ ...prev, visualSettings: next }))
          }
          onSwitchChannel={playChannel}
          onPlayNextEpisode={handlePlayNextEpisode}
          onSaveProgress={handleSaveProgress}
          onClose={() => setActiveMedia(null)}
        />
      )}
    </div>
  );
};
export default App;
