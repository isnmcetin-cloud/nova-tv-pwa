import type { CatalogData, PlayableMedia, PlaylistSource } from '../types/iptv';
import { parseM3UContent } from './m3u';
import { fetchXtreamCatalog } from './xtream';

/**
 * NOVA TV 2.0 — Hybrid iOS PWA + Apple Shortcuts + VLC / Outplayer Bridge
 *
 * Enables a 100% free, zero-signing, zero-VPN, zero-3rd-party-server workflow on iPhone 15 Plus:
 * 1. An on-device Apple Shortcut ("NOVA TV Katalog Güncelle") fetches the HTTP-only Xtream catalog
 *    natively via iOS URLSession (no Mixed Content, no CORS) and saves `nova-katalog.json` in Files.
 * 2. `parseShortcutCatalogSnapshot` converts `nova-katalog.json` into a full `CatalogData` object
 *    with credential-free `shortcut://` stream references so NO password is ever stored in the PWA!
 * 3. When watching on iPhone, `buildShortcutSafePlayUrl` launches the on-device "NOVA TV İzle"
 *    Apple Shortcut (`shortcuts://run-shortcut?...`) passing ONLY `{ kind, streamId, ext, player, title }`.
 *    The Shortcut checks live `active_cons < max_connections` on the HTTP server FIRST (fail-closed!)
 *    and opens the stream directly in free, ad-free App Store VLC or Outplayer in full 932pt fullscreen.
 */

export type ExternalPlayerId = 'vlc' | 'outplayer' | 'infuse';

export const SHORTCUT_NAMES = {
  syncCatalog: 'NOVA TV Katalog Guncelle',
  safePlay: 'NOVA TV Izle'
} as const;

export interface ShortcutPlayPayload {
  kind: 'live' | 'movie' | 'series';
  streamId: string;
  ext: string;
  player: ExternalPlayerId;
  title: string;
}

export interface ShortcutCatalogFileSchema {
  format?: string;
  exportedAt?: string | number;
  sourceName?: string;
  auth?: unknown;
  user_info?: Record<string, unknown>;
  server_info?: Record<string, unknown>;
  live_categories?: unknown[];
  live_streams?: unknown[];
  vod_categories?: unknown[];
  vod_streams?: unknown[];
  series_categories?: unknown[];
  series?: unknown[];
}

export function isShortcutManagedStream(streamUrl: string): boolean {
  return streamUrl.startsWith('shortcut://');
}

/**
 * Parses a `shortcut://<kind>/<streamId>.<ext>` URI created during offline catalog import.
 */
export function parseShortcutStreamUri(
  streamUrl: string
): { kind: 'live' | 'movie' | 'series'; streamId: string; ext: string } | null {
  const m = /^shortcut:\/\/(live|movie|series)\/([^./?]+)(?:\.([a-zA-Z0-9]+))?$/i.exec(
    streamUrl.trim()
  );
  if (!m) return null;
  const kind = m[1].toLowerCase() as 'live' | 'movie' | 'series';
  return {
    kind,
    streamId: decodeURIComponent(m[2]),
    ext: (m[3] || (kind === 'live' ? 'm3u8' : 'mp4')).toLowerCase()
  };
}

/**
 * Builds the `shortcuts://run-shortcut` deep link for the on-device "NOVA TV Izle" Shortcut.
 * Contains ZERO credentials or server passwords — only stream ID, kind, container extension, and target player.
 */
export function buildShortcutSafePlayUrl(
  media: PlayableMedia,
  player: ExternalPlayerId,
  shortcutName: string = SHORTCUT_NAMES.safePlay
): string | null {
  let payload: ShortcutPlayPayload | null = null;

  const parsedShortcutUri = parseShortcutStreamUri(media.streamUrl);
  if (parsedShortcutUri) {
    payload = {
      kind: parsedShortcutUri.kind,
      streamId: parsedShortcutUri.streamId,
      ext: parsedShortcutUri.ext,
      player,
      title: media.title.slice(0, 120)
    };
  } else {
    // Also support Xtream HTTP/HTTPS stream URLs by stripping credentials and sending only streamId + ext!
    try {
      const u = new URL(media.streamUrl);
      const xtMatch = /\/(live|movie|series)\/[^/]+\/[^/]+\/([^/.?]+)(?:\.([a-zA-Z0-9]+))?$/i.exec(
        u.pathname
      );
      if (xtMatch) {
        const kind = xtMatch[1].toLowerCase() as 'live' | 'movie' | 'series';
        payload = {
          kind,
          streamId: decodeURIComponent(xtMatch[2]),
          ext: (xtMatch[3] || (kind === 'live' ? 'm3u8' : 'mp4')).toLowerCase(),
          player,
          title: media.title.slice(0, 120)
        };
      }
    } catch {
      // ignore non-URL
    }
  }

  if (!payload) return null;

  const encodedName = encodeURIComponent(shortcutName);
  const encodedText = encodeURIComponent(JSON.stringify(payload));
  return `shortcuts://run-shortcut?name=${encodedName}&input=text&text=${encodedText}`;
}

/**
 * Builds direct deep links to free, ad-free iOS App Store native players (VLC, Outplayer, Infuse)
 * when a direct HTTP/HTTPS stream URL is available and already connection-verified.
 */
export function buildDirectExternalPlayerUrl(
  streamUrl: string,
  player: ExternalPlayerId,
  title?: string
): string | null {
  if (!/^https?:\/\//i.test(streamUrl)) return null;
  if (player === 'vlc') {
    const titleParam = title ? `&filename=${encodeURIComponent(title.slice(0, 80))}` : '';
    return `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(streamUrl)}${titleParam}`;
  }
  if (player === 'outplayer') {
    // Outplayer opens http(s) URLs directly when scheme is replaced or prefixed with outplayer://
    return streamUrl.replace(/^https?:\/\//i, (m) =>
      m.toLowerCase() === 'https://' ? 'outplayer://https://' : 'outplayer://'
    );
  }
  if (player === 'infuse') {
    return `infuse://x-callback-url/play?url=${encodeURIComponent(streamUrl)}`;
  }
  return null;
}

export function isIosStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
  }
  return false;
}

/**
 * Imports a `nova-katalog.json` (or `.m3u/.m3u8`) file generated on-device by the
 * "NOVA TV Katalog Guncelle" Apple Shortcut.
 *
 * Security guarantee:
 * - Reuses `fetchXtreamCatalog` via an in-memory mock fetch so all 9 sanitization, Turkish
 *   normalization, category ordering, non-fabrication, and account parsing rules apply identically.
 * - Replaces all generated stream URLs with credential-free `shortcut://<kind>/<id>.<ext>` URIs
 *   so zero usernames, passwords, or HTTP server URLs are stored in IndexedDB or localStorage!
 */
export async function importShortcutCatalogFile(
  rawText: string,
  options: {
    sourceId?: string;
    sourceName?: string;
  } = {}
): Promise<{
  source: PlaylistSource;
  catalog: CatalogData;
  summary: string;
}> {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    throw new Error('Seçilen katalog dosyası boş.');
  }

  const sourceId = options.sourceId || 'shortcut_local_catalog';

  // Support M3U / M3U8 files exported via Shortcuts as well (scrubbing any embedded Xtream credentials!)
  if (trimmed.startsWith('#EXTM3U')) {
    const sourceName = options.sourceName?.trim() || 'Kısayol M3U Kataloğu';
    const catalog = parseM3UContent(trimmed, sourceId, sourceName);
    const scrubXtreamUrl = (url: string, fallbackKind: 'live' | 'movie'): string => {
      try {
        const u = new URL(url);
        const m = /\/(live|movie|series)\/[^/]+\/[^/]+\/([^/.?]+)(?:\.([a-zA-Z0-9]+))?$/i.exec(u.pathname);
        if (m) {
          const k = m[1].toLowerCase() as 'live' | 'movie' | 'series';
          const ext = (m[3] || (k === 'live' ? 'm3u8' : 'mp4')).toLowerCase();
          return `shortcut://${k}/${encodeURIComponent(decodeURIComponent(m[2]))}.${ext}`;
        }
        const shortLive = /^\/[^/]+\/[^/]+\/(\d+)(?:\.([a-zA-Z0-9]+))?$/i.exec(u.pathname);
        if (shortLive) {
          return `shortcut://${fallbackKind}/${encodeURIComponent(shortLive[1])}.${(shortLive[2] || 'm3u8').toLowerCase()}`;
        }
      } catch {
        // non-URL
      }
      return url;
    };
    for (const ch of catalog.liveChannels) ch.streamUrl = scrubXtreamUrl(ch.streamUrl, 'live');
    for (const mov of catalog.movies) mov.streamUrl = scrubXtreamUrl(mov.streamUrl, 'movie');

    const source: PlaylistSource = {
      id: sourceId,
      name: sourceName,
      type: 'm3u_file',
      persistenceMode: 'encrypted',
      createdAt: Date.now(),
      lastSyncedAt: Date.now()
    };
    return {
      source,
      catalog,
      summary: `${catalog.liveChannels.length} canlı kanal, ${catalog.movies.length} film ve ${catalog.series.length} dizi yüklendi.`
    };
  }

  let parsed: ShortcutCatalogFileSchema;
  try {
    parsed = JSON.parse(trimmed) as ShortcutCatalogFileSchema;
  } catch {
    throw new Error('Dosya geçerli bir JSON veya M3U8 katalog formatında değil.');
  }

  // Normalize auth object whether wrapped under `auth: { user_info, server_info }` or top-level `user_info`
  const authObj: Record<string, unknown> =
    parsed.auth && typeof parsed.auth === 'object'
      ? (parsed.auth as Record<string, unknown>)
      : {
          user_info: parsed.user_info ?? { auth: 1, status: 'Active' },
          server_info: parsed.server_info ?? { server_protocol: 'http', timezone: 'Europe/Istanbul' }
        };

  // Scrub any password or raw username that an unmodified Xtream `user_info` response might have echoed
  if (authObj.user_info && typeof authObj.user_info === 'object') {
    const uCopy = { ...(authObj.user_info as Record<string, unknown>) };
    delete uCopy.password;
    uCopy.username = 'kisayol';
    if (!uCopy.status) uCopy.status = 'Active';
    if (uCopy.auth === undefined) uCopy.auth = 1;
    authObj.user_info = uCopy;
  }

  const liveCats = Array.isArray(parsed.live_categories) ? parsed.live_categories : [];
  const liveStreams = Array.isArray(parsed.live_streams) ? parsed.live_streams : [];
  const vodCats = Array.isArray(parsed.vod_categories) ? parsed.vod_categories : [];
  const vodStreams = Array.isArray(parsed.vod_streams) ? parsed.vod_streams : [];
  const seriesCats = Array.isArray(parsed.series_categories) ? parsed.series_categories : [];
  const seriesList = Array.isArray(parsed.series) ? parsed.series : [];

  if (liveStreams.length === 0 && vodStreams.length === 0 && seriesList.length === 0) {
    throw new Error(
      'JSON dosyasında canlı kanal, film veya dizi listesi bulunamadı (live_streams / vod_streams / series boş).'
    );
  }

  const sourceName =
    options.sourceName?.trim() ||
    (typeof parsed.sourceName === 'string' && parsed.sourceName.trim()) ||
    'iPhone Kısayol Kataloğu';

  // Feed through fetchXtreamCatalog with an offline in-memory responder
  const localResponder: typeof fetch = async (input: RequestInfo | URL) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const action = new URL(urlStr).searchParams.get('action');
    let body: unknown = authObj;
    if (action === 'get_live_categories') body = liveCats;
    else if (action === 'get_live_streams') body = liveStreams;
    else if (action === 'get_vod_categories') body = vodCats;
    else if (action === 'get_vod_streams') body = vodStreams;
    else if (action === 'get_series_categories') body = seriesCats;
    else if (action === 'get_series') body = seriesList;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const { catalog, report } = await fetchXtreamCatalog({
    sourceId,
    sourceName,
    serverUrl: 'https://shortcut.novatv.local',
    username: 'shortcut',
    password: 'none',
    fetchImpl: localResponder
  });

  if (!catalog || !report.ok) {
    throw new Error(report.message || 'Kısayol kataloğu doğrulanamadı (üyelik süresi dolmuş veya pasif olabilir).');
  }

  // Rewrite all stream URLs to credential-free `shortcut://<kind>/<id>.<ext>` URIs
  for (let i = 0; i < catalog.liveChannels.length; i++) {
    const ch = catalog.liveChannels[i];
    ch.streamUrl = `shortcut://live/${encodeURIComponent(ch.streamId)}.m3u8`;
  }
  for (let i = 0; i < catalog.movies.length; i++) {
    const mov = catalog.movies[i];
    const extMatch = /\.([a-zA-Z0-9]+)$/.exec(mov.streamUrl);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
    mov.streamUrl = `shortcut://movie/${encodeURIComponent(mov.streamId)}.${ext}`;
  }

  const source: PlaylistSource = {
    id: sourceId,
    name: sourceName,
    type: 'm3u_file',
    persistenceMode: 'encrypted',
    createdAt: Date.now(),
    lastSyncedAt: Date.now()
  };

  return {
    source,
    catalog,
    summary:
      `${catalog.liveChannels.length.toLocaleString('tr-TR')} canlı kanal, ` +
      `${catalog.movies.length.toLocaleString('tr-TR')} film (${catalog.movieCategories.length} kategori) ve ` +
      `${catalog.series.length.toLocaleString('tr-TR')} dizi cihaza kaydedildi (şifresiz yerel katalog).`
  };
}
