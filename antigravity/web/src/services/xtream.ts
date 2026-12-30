import type {
  CatalogData,
  CategoryItem,
  EpgProgram,
  LiveChannel,
  SeriesEpisode,
  SeriesItem,
  SeriesSeason,
  VodMovie,
  XtreamAccountDetails,
  XtreamTestReport
} from '../types/iptv';
import { parseProviderMediaName } from './searchEngine';
import {
  isMixedContentRisk,
  maskSecret,
  redactSensitiveText,
  sanitizeMediaUrl,
  sanitizeProviderText,
  sanitizeServerBaseUrl
} from './security';

export const PUBLIC_TEST_ACCOUNT = {
  name: 'Açık Test Sunucusu (m3ue / Demo)',
  serverUrl: 'https://api-tester-fcn5.onrender.com',
  username: 'demo',
  password: 'demo',
  timeoutMs: 75_000
} as const;

export const DEFAULT_XTREAM_TIMEOUT_MS = 75_000;

interface XtreamAuthResponse {
  user_info?: {
    username?: string;
    auth?: number | string | boolean;
    status?: string;
    exp_date?: string | number | null;
    is_trial?: string | number;
    active_cons?: string | number;
    created_at?: string | number;
    max_connections?: string | number;
  };
  server_info?: {
    server_protocol?: string;
    timezone?: string;
    url?: string;
    port?: string;
    https_port?: string;
  };
}

interface XtreamRawCategory {
  category_id: string | number;
  category_name: string;
}

interface XtreamRawLiveStream {
  stream_id: string | number;
  num?: number | string;
  name: string;
  stream_icon?: string;
  epg_channel_id?: string;
  added?: string | number;
  category_id?: string | number;
  category_ids?: Array<string | number>;
}

interface XtreamRawVodStream {
  stream_id: string | number;
  num?: number | string;
  name: string;
  o_name?: string;
  stream_icon?: string;
  rating?: string | number;
  rating_5based?: number | string;
  year?: string | number;
  added?: string | number;
  category_id?: string | number;
  category_ids?: Array<string | number>;
  container_extension?: string;
}

interface XtreamRawSeries {
  series_id: string | number;
  num?: number | string;
  name: string;
  o_name?: string;
  cover?: string;
  backdrop_path?: string[] | string;
  plot?: string;
  cast?: string;
  director?: string;
  genre?: string;
  releaseDate?: string;
  release_date?: string;
  last_modified?: string | number;
  rating?: string | number;
  rating_5based?: number | string;
  episode_run_time?: string | number;
  category_id?: string | number;
  category_ids?: Array<string | number>;
}

export function buildXtreamApiUrl(
  serverUrl: string,
  username: string,
  password: string,
  action?: string,
  extraParams?: Record<string, string>
): string {
  const base = sanitizeServerBaseUrl(serverUrl);
  const params = new URLSearchParams({
    username,
    password
  });
  if (action) params.set('action', action);
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      params.set(k, v);
    }
  }
  return `${base}/player_api.php?${params.toString()}`;
}

export function buildXtreamLiveStreamUrl(
  serverUrl: string,
  username: string,
  password: string,
  streamId: string | number
): string {
  const base = sanitizeServerBaseUrl(serverUrl);
  return `${base}/live/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${encodeURIComponent(String(streamId))}.m3u8`;
}

export function buildXtreamVodStreamUrl(
  serverUrl: string,
  username: string,
  password: string,
  streamId: string | number,
  extension = 'mp4'
): string {
  const base = sanitizeServerBaseUrl(serverUrl);
  const ext = (extension || 'mp4').replace(/[^a-zA-Z0-9]/g, '') || 'mp4';
  return `${base}/movie/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${encodeURIComponent(String(streamId))}.${ext}`;
}

export function buildXtreamEpisodeStreamUrl(
  serverUrl: string,
  username: string,
  password: string,
  episodeId: string | number,
  extension = 'mp4'
): string {
  const base = sanitizeServerBaseUrl(serverUrl);
  const ext = (extension || 'mp4').replace(/[^a-zA-Z0-9]/g, '') || 'mp4';
  return `${base}/series/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${encodeURIComponent(String(episodeId))}.${ext}`;
}

function classifyKidsCategory(name: string): boolean {
  const n = (name || '').toLocaleLowerCase('tr-TR');
  return /(çocuk|cocuk|kids|cartoon|animasyon|disney|nick|baby|junior)/.test(n);
}

function classifySportsCategory(name: string): boolean {
  const n = (name || '').toLocaleLowerCase('tr-TR');
  return /(spor|sport|futbol|football|basket|f1|nba|bein|s sport|eurosport|tivibu)/.test(n);
}

function parseOptionalRating(rawRating?: unknown, raw5Based?: unknown): number | undefined {
  if (rawRating !== undefined && rawRating !== null && String(rawRating).trim() !== '') {
    const num = Number(String(rawRating).replace(',', '.'));
    if (Number.isFinite(num) && num > 0 && num <= 10) {
      return Number(num.toFixed(1));
    }
  }
  if (raw5Based !== undefined && raw5Based !== null && String(raw5Based).trim() !== '') {
    const num5 = Number(String(raw5Based).replace(',', '.'));
    if (Number.isFinite(num5) && num5 > 0 && num5 <= 5) {
      return Number((num5 * 2).toFixed(1));
    }
  }
  return undefined;
}

function parseOptionalYear(rawYear?: unknown, fallbackFromTitle?: number): number | undefined {
  if (rawYear !== undefined && rawYear !== null && String(rawYear).trim() !== '') {
    const match = /\b(19[1-9]\d|20[0-3]\d)\b/.exec(String(rawYear));
    if (match) return Number(match[1]);
  }
  return fallbackFromTitle;
}

function parseOptionalEpochMs(rawEpochSec?: unknown): number | undefined {
  if (rawEpochSec === undefined || rawEpochSec === null || rawEpochSec === '' || rawEpochSec === 'null') {
    return undefined;
  }
  const n = Number(rawEpochSec);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return n > 1e12 ? Math.round(n) : Math.round(n * 1000);
}

export function parseOptionalDurationMin(
  durationSecs?: unknown,
  durationStr?: unknown
): number | undefined {
  if (durationSecs !== undefined && durationSecs !== null && String(durationSecs).trim() !== '') {
    const secs = Number(durationSecs);
    if (Number.isFinite(secs) && secs >= 60) {
      return Math.round(secs / 60);
    }
  }
  if (typeof durationStr === 'string' && durationStr.trim()) {
    const hms = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(durationStr.trim());
    if (hms) {
      const hours = Number(hms[1]);
      const mins = Number(hms[2]);
      const total = hours * 60 + mins;
      if (total > 0) return total;
    }
    const minOnly = /^(\d{1,3})\s*(?:dk|min|m)?$/i.exec(durationStr.trim());
    if (minOnly) {
      const val = Number(minOnly[1]);
      if (val > 0) return val;
    }
  }
  return undefined;
}

function parseBackdrop(raw: unknown): string | undefined {
  if (Array.isArray(raw) && raw.length > 0) {
    return sanitizeMediaUrl(String(raw[0]));
  }
  if (typeof raw === 'string') {
    return sanitizeMediaUrl(raw);
  }
  return undefined;
}

function parseAccountDetails(authData: XtreamAuthResponse, fallbackUser: string): XtreamAccountDetails {
  const u = authData.user_info ?? {};
  const s = authData.server_info ?? {};

  const rawExp = u.exp_date;
  let expDateEpochSec: number | null = null;
  let isUnlimited = false;
  let remainingDays: number | null = null;

  if (rawExp === null || rawExp === 'null' || rawExp === '' || rawExp === undefined) {
    isUnlimited = true;
  } else {
    const expNum = Number(rawExp);
    if (Number.isFinite(expNum) && expNum > 0) {
      expDateEpochSec = expNum > 1e12 ? Math.floor(expNum / 1000) : Math.floor(expNum);
      const diffMs = expDateEpochSec * 1000 - Date.now();
      remainingDays = Math.ceil(diffMs / 86_400_000);
    }
  }

  const maxConn = u.max_connections !== undefined && u.max_connections !== null && u.max_connections !== ''
    ? Number(u.max_connections)
    : null;
  const activeConn = u.active_cons !== undefined && u.active_cons !== null && u.active_cons !== ''
    ? Number(u.active_cons)
    : null;
  const createdSec = u.created_at !== undefined && u.created_at !== null && u.created_at !== ''
    ? Number(u.created_at)
    : null;

  return {
    usernameMasked: maskSecret(String(u.username || fallbackUser)),
    status: sanitizeProviderText(u.status, 40),
    auth: u.auth === undefined ? true : Boolean(Number(u.auth) === 1 || u.auth === true),
    expDateEpochSec,
    isUnlimited,
    remainingDays,
    maxConnections: Number.isFinite(maxConn) ? maxConn : null,
    activeConnections: Number.isFinite(activeConn) ? activeConn : null,
    createdAtEpochSec: Number.isFinite(createdSec) ? createdSec : null,
    serverProtocol: sanitizeProviderText(s.server_protocol, 16),
    timezone: sanitizeProviderText(s.timezone, 64)
  };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP_${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchXtreamAccountStatus(options: {
  serverUrl: string;
  username: string;
  password: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<
  | { ok: true; accountInfo: XtreamAccountDetails }
  | { ok: false; status: 'auth_failed' | 'account_inactive' | 'network_or_unknown'; message: string; accountInfo?: XtreamAccountDetails }
> {
  const timeoutMs = options.timeoutMs ?? 8_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = sanitizeServerBaseUrl(options.serverUrl);
  try {
    const authUrl = buildXtreamApiUrl(base, options.username, options.password);
    const authData = await fetchJsonWithTimeout<XtreamAuthResponse>(authUrl, timeoutMs, fetchImpl);
    if (!authData || typeof authData !== 'object' || !authData.user_info) {
      return {
        ok: false,
        status: 'network_or_unknown',
        message: 'Sunucu geçerli bir Xtream oturum/bağlantı bilgisi döndürmedi.'
      };
    }

    const rawAuthFlag = authData.user_info.auth;
    if (
      rawAuthFlag !== undefined &&
      rawAuthFlag !== true &&
      Number(rawAuthFlag) !== 1 &&
      String(rawAuthFlag).toLowerCase() !== 'true'
    ) {
      return {
        ok: false,
        status: 'auth_failed',
        message: 'Xtream kimlik doğrulaması başarısız (kullanıcı adı veya şifre hatalı).'
      };
    }

    const accountInfo = parseAccountDetails(authData, options.username);
    const rawStatus = accountInfo.status;
    if (rawStatus && rawStatus.toLowerCase() !== 'active') {
      return {
        ok: false,
        status: 'account_inactive',
        message: `Xtream hesap durumu aktif değil (Durum: ${rawStatus}).`,
        accountInfo
      };
    }

    if (
      !accountInfo.isUnlimited &&
      accountInfo.expDateEpochSec !== null &&
      accountInfo.expDateEpochSec !== undefined &&
      accountInfo.expDateEpochSec * 1000 <= Date.now()
    ) {
      return {
        ok: false,
        status: 'account_inactive',
        message: 'Xtream üyelik süresi dolmuş.',
        accountInfo
      };
    }

    return { ok: true, accountInfo };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactSensitiveText(rawMsg);
    return {
      ok: false,
      status: 'network_or_unknown',
      message: `Bağlantı durumu doğrulanamadı (${safeMsg || 'ağ hatası'}).`
    };
  }
}

export async function fetchXtreamCatalog(options: {
  sourceId: string;
  sourceName: string;
  serverUrl: string;
  username: string;
  password: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ catalog: CatalogData | null; report: XtreamTestReport }> {
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_XTREAM_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = sanitizeServerBaseUrl(options.serverUrl);

  const protocolWarning = isMixedContentRisk(base)
    ? 'HTTPS uygulama içerisinden HTTP sunucuya yapılan doğrudan tarayıcı istekleri Mixed Content politikası nedeniyle engellenebilir.'
    : undefined;

  try {
    const authUrl = buildXtreamApiUrl(base, options.username, options.password);
    const authData = await fetchJsonWithTimeout<XtreamAuthResponse>(authUrl, timeoutMs, fetchImpl);

    if (!authData || typeof authData !== 'object' || !authData.user_info) {
      return {
        catalog: null,
        report: {
          ok: false,
          status: 'invalid_response',
          elapsedMs: Date.now() - startedAt,
          message: 'Sunucu geçerli bir Xtream Codes oturum yanıtı döndürmedi.',
          liveCategoryCount: 0,
          liveStreamCount: 0,
          vodCategoryCount: 0,
          vodStreamCount: 0,
          seriesCategoryCount: 0,
          seriesCount: 0,
          protocolWarning
        }
      };
    }

    // Strict check on user_info.auth, user_info.status, and exp_date
    const rawAuthFlag = authData.user_info.auth;
    if (
      rawAuthFlag !== undefined &&
      rawAuthFlag !== true &&
      Number(rawAuthFlag) !== 1 &&
      String(rawAuthFlag).toLowerCase() !== 'true'
    ) {
      return {
        catalog: null,
        report: {
          ok: false,
          status: 'auth_failed',
          elapsedMs: Date.now() - startedAt,
          message: 'Xtream kimlik doğrulaması başarısız (kullanıcı adı veya şifre hatalı).',
          liveCategoryCount: 0,
          liveStreamCount: 0,
          vodCategoryCount: 0,
          vodStreamCount: 0,
          seriesCategoryCount: 0,
          seriesCount: 0,
          protocolWarning
        }
      };
    }

    const parsedAccount = parseAccountDetails(authData, options.username);
    const rawStatus = parsedAccount.status;
    if (rawStatus && rawStatus.toLowerCase() !== 'active') {
      return {
        catalog: null,
        report: {
          ok: false,
          status: 'account_inactive',
          elapsedMs: Date.now() - startedAt,
          message: `Xtream hesap durumu aktif değil (Durum: ${rawStatus}).`,
          liveCategoryCount: 0,
          liveStreamCount: 0,
          vodCategoryCount: 0,
          vodStreamCount: 0,
          seriesCategoryCount: 0,
          seriesCount: 0,
          protocolWarning
        }
      };
    }

    if (
      !parsedAccount.isUnlimited &&
      parsedAccount.expDateEpochSec !== null &&
      parsedAccount.expDateEpochSec !== undefined &&
      parsedAccount.expDateEpochSec * 1000 <= Date.now()
    ) {
      return {
        catalog: null,
        report: {
          ok: false,
          status: 'account_inactive',
          elapsedMs: Date.now() - startedAt,
          message: 'Xtream hesap üyelik süresi dolmuş.',
          liveCategoryCount: 0,
          liveStreamCount: 0,
          vodCategoryCount: 0,
          vodStreamCount: 0,
          seriesCategoryCount: 0,
          seriesCount: 0,
          protocolWarning
        }
      };
    }

    const [rawLiveCats, rawLiveStreams, rawVodCats, rawVodStreams, rawSeriesCats, rawSeries] =
      await Promise.all([
        fetchJsonWithTimeout<XtreamRawCategory[]>(
          buildXtreamApiUrl(base, options.username, options.password, 'get_live_categories'),
          timeoutMs,
          fetchImpl
        ).catch(() => []),
        fetchJsonWithTimeout<XtreamRawLiveStream[]>(
          buildXtreamApiUrl(base, options.username, options.password, 'get_live_streams'),
          timeoutMs,
          fetchImpl
        ).catch(() => []),
        fetchJsonWithTimeout<XtreamRawCategory[]>(
          buildXtreamApiUrl(base, options.username, options.password, 'get_vod_categories'),
          timeoutMs,
          fetchImpl
        ).catch(() => []),
        fetchJsonWithTimeout<XtreamRawVodStream[]>(
          buildXtreamApiUrl(base, options.username, options.password, 'get_vod_streams'),
          timeoutMs,
          fetchImpl
        ).catch(() => []),
        fetchJsonWithTimeout<XtreamRawCategory[]>(
          buildXtreamApiUrl(base, options.username, options.password, 'get_series_categories'),
          timeoutMs,
          fetchImpl
        ).catch(() => []),
        fetchJsonWithTimeout<XtreamRawSeries[]>(
          buildXtreamApiUrl(base, options.username, options.password, 'get_series'),
          timeoutMs,
          fetchImpl
        ).catch(() => [])
      ]);

    const liveCatMap = new Map<string, CategoryItem>();
    const liveCategories: CategoryItem[] = (Array.isArray(rawLiveCats) ? rawLiveCats : []).map(
      (c, idx) => {
        const rawId = String(c.category_id);
        const catName = sanitizeProviderText(c.category_name, 120) || 'Genel';
        const item: CategoryItem = {
          id: `live_${rawId}`,
          providerCategoryId: rawId,
          providerOrder: idx + 1,
          name: catName,
          kind: 'live',
          isKidsSafe: classifyKidsCategory(catName),
          isSports: classifySportsCategory(catName)
        };
        liveCatMap.set(rawId, item);
        return item;
      }
    );

    const liveCatOrderCounter = new Map<string, number>();
    const liveChannels: LiveChannel[] = (Array.isArray(rawLiveStreams) ? rawLiveStreams : []).map(
      (s, idx) => {
        const rawCatId = String(s.category_id ?? '0');
        const cat = liveCatMap.get(rawCatId);
        const catId = cat?.id ?? 'live_uncat';
        const orderInCat = (liveCatOrderCounter.get(catId) ?? 0) + 1;
        liveCatOrderCounter.set(catId, orderInCat);

        const providerName = sanitizeProviderText(s.name, 220) || `Kanal ${idx + 1}`;
        const parsed = parseProviderMediaName(providerName);
        const secondaryCategories = Array.isArray(s.category_ids)
          ? s.category_ids
              .map((cid) => String(cid))
              .filter((cid) => cid !== rawCatId && liveCatMap.has(cid))
              .map((cid) => {
                const sc = liveCatMap.get(cid)!;
                return { categoryId: sc.id, categoryName: sc.name, providerCategoryId: cid };
              })
          : undefined;

        return {
          id: `xt_live_${s.stream_id}`,
          streamId: String(s.stream_id),
          name: providerName,
          providerName,
          providerOrder: orderInCat,
          categoryId: catId,
          providerCategoryId: rawCatId,
          categoryName: cat?.name ?? 'Genel',
          secondaryCategories: secondaryCategories?.length ? secondaryCategories : undefined,
          logo: sanitizeMediaUrl(s.stream_icon),
          streamUrl: buildXtreamLiveStreamUrl(base, options.username, options.password, s.stream_id),
          epgChannelId: sanitizeProviderText(s.epg_channel_id, 120),
          number: s.num !== undefined ? Number(s.num) || idx + 1 : idx + 1,
          addedAt: parseOptionalEpochMs(s.added),
          versionTag: parsed.versionTag,
          qualityHint: parsed.versionTag.resolution,
          isKidsSafe: cat?.isKidsSafe || classifyKidsCategory(providerName),
          isSports: cat?.isSports || classifySportsCategory(providerName)
        };
      }
    );

    const movieCatMap = new Map<string, CategoryItem>();
    const movieCategories: CategoryItem[] = (Array.isArray(rawVodCats) ? rawVodCats : []).map(
      (c, idx) => {
        const rawId = String(c.category_id);
        const catName = sanitizeProviderText(c.category_name, 120) || 'Filmler';
        const item: CategoryItem = {
          id: `movie_${rawId}`,
          providerCategoryId: rawId,
          providerOrder: idx + 1,
          name: catName,
          kind: 'movie',
          isKidsSafe: classifyKidsCategory(catName)
        };
        movieCatMap.set(rawId, item);
        return item;
      }
    );

    const movieCatOrderCounter = new Map<string, number>();
    const movies: VodMovie[] = (Array.isArray(rawVodStreams) ? rawVodStreams : []).map((v, idx) => {
      const rawCatId = String(v.category_id ?? '0');
      const cat = movieCatMap.get(rawCatId);
      const catId = cat?.id ?? 'movie_uncat';
      const orderInCat = (movieCatOrderCounter.get(catId) ?? 0) + 1;
      movieCatOrderCounter.set(catId, orderInCat);

      const providerName = sanitizeProviderText(v.name, 260) || `Film ${idx + 1}`;
      const parsed = parseProviderMediaName(providerName);
      const explicitOrig = sanitizeProviderText(v.o_name, 200);
      const secondaryCategories = Array.isArray(v.category_ids)
        ? v.category_ids
            .map((cid) => String(cid))
            .filter((cid) => cid !== rawCatId && movieCatMap.has(cid))
            .map((cid) => {
              const sc = movieCatMap.get(cid)!;
              return { categoryId: sc.id, categoryName: sc.name, providerCategoryId: cid };
            })
        : undefined;

      // Strictly NO fabricated rating, year, duration, or description
      return {
        id: `xt_vod_${v.stream_id}`,
        streamId: String(v.stream_id),
        title: parsed.cleanTitle || providerName,
        originalTitle: explicitOrig ?? parsed.extractedOriginalTitle,
        providerName,
        providerOrder: orderInCat,
        categoryId: catId,
        providerCategoryId: rawCatId,
        categoryName: cat?.name ?? 'Genel',
        secondaryCategories: secondaryCategories?.length ? secondaryCategories : undefined,
        poster: sanitizeMediaUrl(v.stream_icon),
        year: parseOptionalYear(v.year, parsed.extractedYear),
        rating: parseOptionalRating(v.rating, v.rating_5based),
        addedAt: parseOptionalEpochMs(v.added),
        streamUrl: buildXtreamVodStreamUrl(
          base,
          options.username,
          options.password,
          v.stream_id,
          v.container_extension || 'mp4'
        ),
        containerExtension: sanitizeProviderText(v.container_extension, 12) || 'mp4',
        genres: cat?.name ? [cat.name] : undefined,
        versionTag: parsed.versionTag,
        infoLoaded: false,
        isKidsSafe: cat?.isKidsSafe || classifyKidsCategory(providerName)
      };
    });

    const seriesCatMap = new Map<string, CategoryItem>();
    const seriesCategories: CategoryItem[] = (Array.isArray(rawSeriesCats) ? rawSeriesCats : []).map(
      (c, idx) => {
        const rawId = String(c.category_id);
        const catName = sanitizeProviderText(c.category_name, 120) || 'Diziler';
        const item: CategoryItem = {
          id: `series_${rawId}`,
          providerCategoryId: rawId,
          providerOrder: idx + 1,
          name: catName,
          kind: 'series',
          isKidsSafe: classifyKidsCategory(catName)
        };
        seriesCatMap.set(rawId, item);
        return item;
      }
    );

    const seriesCatOrderCounter = new Map<string, number>();
    const series: SeriesItem[] = (Array.isArray(rawSeries) ? rawSeries : []).map((sr, idx) => {
      const rawCatId = String(sr.category_id ?? '0');
      const cat = seriesCatMap.get(rawCatId);
      const catId = cat?.id ?? 'series_uncat';
      const orderInCat = (seriesCatOrderCounter.get(catId) ?? 0) + 1;
      seriesCatOrderCounter.set(catId, orderInCat);

      const providerName = sanitizeProviderText(sr.name, 260) || `Dizi ${idx + 1}`;
      const parsed = parseProviderMediaName(providerName);
      const explicitOrig = sanitizeProviderText(sr.o_name, 200);
      const castList = sanitizeProviderText(sr.cast, 600)
        ?.split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      const genreList = sanitizeProviderText(sr.genre, 300)
        ?.split(/[,/]/)
        .map((g) => g.trim())
        .filter(Boolean);

      return {
        id: `xt_series_${sr.series_id}`,
        seriesId: String(sr.series_id),
        title: parsed.cleanTitle || providerName,
        originalTitle: explicitOrig ?? parsed.extractedOriginalTitle,
        providerName,
        providerOrder: orderInCat,
        categoryId: catId,
        providerCategoryId: rawCatId,
        categoryName: cat?.name ?? 'Genel',
        poster: sanitizeMediaUrl(sr.cover),
        backdrop: parseBackdrop(sr.backdrop_path),
        description: sanitizeProviderText(sr.plot, 2500),
        year: parseOptionalYear(sr.releaseDate || sr.release_date, parsed.extractedYear),
        rating: parseOptionalRating(sr.rating, sr.rating_5based),
        durationMin: parseOptionalDurationMin(undefined, sr.episode_run_time ? String(sr.episode_run_time) : undefined),
        director: sanitizeProviderText(sr.director, 200),
        cast: castList?.length ? castList : undefined,
        addedAt: parseOptionalEpochMs(sr.last_modified),
        genres: genreList?.length ? genreList : cat?.name ? [cat.name] : undefined,
        seasons: [],
        versionTag: parsed.versionTag,
        infoLoaded: false,
        isKidsSafe: cat?.isKidsSafe || classifyKidsCategory(providerName)
      };
    });

    const catalog: CatalogData = {
      sourceId: options.sourceId,
      sourceName: options.sourceName,
      isMockFallback: false,
      liveCategories,
      liveChannels,
      movieCategories,
      movies,
      seriesCategories,
      series,
      epg: {},
      sportMatches: [],
      accountInfo: parseAccountDetails(authData, options.username)
    };

    return {
      catalog,
      report: {
        ok: true,
        status: 'success',
        elapsedMs: Date.now() - startedAt,
        message: 'Xtream Codes API bağlantısı ve hesap doğrulaması başarılı.',
        liveCategoryCount: liveCategories.length,
        liveStreamCount: liveChannels.length,
        vodCategoryCount: movieCategories.length,
        vodStreamCount: movies.length,
        seriesCategoryCount: seriesCategories.length,
        seriesCount: series.length,
        protocolWarning
      }
    };
  } catch (err) {
    const elapsedMs = Date.now() - startedAt;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactSensitiveText(rawMsg);

    if (err instanceof Error && err.name === 'AbortError') {
      return {
        catalog: null,
        report: {
          ok: false,
          status: 'timeout',
          elapsedMs,
          message: `Sunucu ${Math.round(timeoutMs / 1000)} saniye içinde yanıt vermedi (zaman aşımı).`,
          liveCategoryCount: 0,
          liveStreamCount: 0,
          vodCategoryCount: 0,
          vodStreamCount: 0,
          seriesCategoryCount: 0,
          seriesCount: 0,
          protocolWarning
        }
      };
    }

    if (safeMsg.startsWith('HTTP_')) {
      return {
        catalog: null,
        report: {
          ok: false,
          status: 'http_error',
          elapsedMs,
          message: `Sunucu hata kodu döndürdü (${safeMsg}).`,
          liveCategoryCount: 0,
          liveStreamCount: 0,
          vodCategoryCount: 0,
          vodStreamCount: 0,
          seriesCategoryCount: 0,
          seriesCount: 0,
          protocolWarning
        }
      };
    }

    return {
      catalog: null,
      report: {
        ok: false,
        status: 'cors_or_network_blocked',
        elapsedMs,
        message:
          'Bağlantı CORS politikası, ağ kısıtlaması veya Mixed Content nedeniyle tarayıcı tarafından engellendi.',
        liveCategoryCount: 0,
        liveStreamCount: 0,
        vodCategoryCount: 0,
        vodStreamCount: 0,
        seriesCategoryCount: 0,
        seriesCount: 0,
        protocolWarning
      }
    };
  }
}

/**
 * Fetches real VOD movie metadata via Xtream `get_vod_info` without fabricating missing values.
 */
export async function fetchXtreamVodInfo(options: {
  serverUrl: string;
  username: string;
  password: string;
  vodId: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<Partial<VodMovie>> {
  const base = sanitizeServerBaseUrl(options.serverUrl);
  const url = buildXtreamApiUrl(base, options.username, options.password, 'get_vod_info', {
    vod_id: options.vodId
  });
  const data = await fetchJsonWithTimeout<{
    info?: {
      o_name?: string;
      name?: string;
      movie_image?: string;
      cover_big?: string;
      backdrop_path?: string[] | string;
      releasedate?: string;
      release_date?: string;
      year?: string | number;
      duration_secs?: number | string;
      duration?: string;
      director?: string;
      cast?: string;
      actors?: string;
      plot?: string;
      description?: string;
      genre?: string;
      rating?: string | number;
      rating_5based?: number | string;
    };
    movie_data?: {
      container_extension?: string;
      added?: string | number;
    };
  }>(url, options.timeoutMs ?? 25_000, options.fetchImpl ?? fetch);

  const info = data?.info ?? {};
  const castRaw = sanitizeProviderText(info.cast || info.actors, 800);
  const cast = castRaw
    ? castRaw.split(',').map((c) => c.trim()).filter(Boolean)
    : undefined;
  const genreRaw = sanitizeProviderText(info.genre, 300);
  const genres = genreRaw
    ? genreRaw.split(/[,/]/).map((g) => g.trim()).filter(Boolean)
    : undefined;

  const patch: Partial<VodMovie> = { infoLoaded: true };

  const orig = sanitizeProviderText(info.o_name, 200);
  if (orig) patch.originalTitle = orig;

  const poster = sanitizeMediaUrl(info.cover_big || info.movie_image);
  if (poster) patch.poster = poster;

  const backdrop = parseBackdrop(info.backdrop_path) || sanitizeMediaUrl(info.cover_big);
  if (backdrop) patch.backdrop = backdrop;

  const desc = sanitizeProviderText(info.plot || info.description, 3000);
  if (desc) patch.description = desc;

  const year = parseOptionalYear(info.year || info.releasedate || info.release_date);
  if (year) patch.year = year;

  const rating = parseOptionalRating(info.rating, info.rating_5based);
  if (rating !== undefined) patch.rating = rating;

  const durationMin = parseOptionalDurationMin(info.duration_secs, info.duration);
  if (durationMin !== undefined) patch.durationMin = durationMin;

  const director = sanitizeProviderText(info.director, 200);
  if (director) patch.director = director;

  if (cast && cast.length > 0) patch.cast = cast;
  if (genres && genres.length > 0) patch.genres = genres;

  const addedAt = parseOptionalEpochMs(data?.movie_data?.added);
  if (addedAt) patch.addedAt = addedAt;

  if (data?.movie_data?.container_extension) {
    const ext = sanitizeProviderText(data.movie_data.container_extension, 12);
    if (ext) {
      patch.containerExtension = ext;
      patch.streamUrl = buildXtreamVodStreamUrl(
        base,
        options.username,
        options.password,
        options.vodId,
        ext
      );
    }
  }

  return patch;
}

/**
 * Fetches real series details + seasons/episodes via `get_series_info` without inventing missing fields.
 */
export async function fetchXtreamSeriesInfo(options: {
  serverUrl: string;
  username: string;
  password: string;
  seriesId: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ seasons: SeriesSeason[]; metaPatch: Partial<SeriesItem> }> {
  const base = sanitizeServerBaseUrl(options.serverUrl);
  const url = buildXtreamApiUrl(base, options.username, options.password, 'get_series_info', {
    series_id: options.seriesId
  });
  const data = await fetchJsonWithTimeout<{
    info?: {
      name?: string;
      o_name?: string;
      cover?: string;
      backdrop_path?: string[] | string;
      plot?: string;
      cast?: string;
      director?: string;
      genre?: string;
      releaseDate?: string;
      rating?: string | number;
      rating_5based?: number | string;
      episode_run_time?: string | number;
    };
    episodes?: Record<
      string,
      Array<{
        id: string | number;
        episode_num: number | string;
        title?: string;
        container_extension?: string;
        info?: {
          plot?: string;
          duration_secs?: number | string;
          duration?: string;
          movie_image?: string;
        };
      }>
    >;
  }>(url, options.timeoutMs ?? DEFAULT_XTREAM_TIMEOUT_MS, options.fetchImpl ?? fetch);

  const info = data?.info ?? {};
  const metaPatch: Partial<SeriesItem> = { infoLoaded: true };

  const orig = sanitizeProviderText(info.o_name, 200);
  if (orig) metaPatch.originalTitle = orig;
  const backdrop = parseBackdrop(info.backdrop_path);
  if (backdrop) metaPatch.backdrop = backdrop;
  const plot = sanitizeProviderText(info.plot, 3000);
  if (plot) metaPatch.description = plot;
  const director = sanitizeProviderText(info.director, 200);
  if (director) metaPatch.director = director;
  const cast = sanitizeProviderText(info.cast, 800)
    ?.split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  if (cast?.length) metaPatch.cast = cast;
  const rating = parseOptionalRating(info.rating, info.rating_5based);
  if (rating !== undefined) metaPatch.rating = rating;
  const year = parseOptionalYear(info.releaseDate);
  if (year) metaPatch.year = year;

  if (!data?.episodes || typeof data.episodes !== 'object') {
    return { seasons: [], metaPatch };
  }

  const seasons: SeriesSeason[] = Object.entries(data.episodes)
    .map(([seasonKey, list]) => {
      const seasonNumber = Number(seasonKey) || 1;
      const episodes: SeriesEpisode[] = (Array.isArray(list) ? list : []).map((ep, idx) => {
        const epNum = Number(ep.episode_num) || idx + 1;
        return {
          id: `xt_ep_${ep.id}`,
          episodeNum: epNum,
          seasonNum: seasonNumber,
          title:
            sanitizeProviderText(ep.title, 200) ||
            `${seasonNumber}. Sezon ${epNum}. Bölüm`,
          description: sanitizeProviderText(ep.info?.plot, 1500),
          durationMin: parseOptionalDurationMin(ep.info?.duration_secs, ep.info?.duration),
          still: sanitizeMediaUrl(ep.info?.movie_image),
          streamUrl: buildXtreamEpisodeStreamUrl(
            base,
            options.username,
            options.password,
            ep.id,
            ep.container_extension || 'mp4'
          ),
          containerExtension: sanitizeProviderText(ep.container_extension, 12) || 'mp4'
        };
      });
      return {
        seasonNumber,
        title: `${seasonNumber}. Sezon`,
        episodes
      };
    })
    .sort((a, b) => a.seasonNumber - b.seasonNumber);

  return { seasons, metaPatch };
}

export async function fetchXtreamSeriesSeasons(options: {
  serverUrl: string;
  username: string;
  password: string;
  seriesId: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<SeriesSeason[]> {
  const res = await fetchXtreamSeriesInfo(options);
  return res.seasons;
}

export async function fetchXtreamShortEpg(options: {
  serverUrl: string;
  username: string;
  password: string;
  streamId: string;
  channelId: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<EpgProgram[]> {
  const base = sanitizeServerBaseUrl(options.serverUrl);
  const url = buildXtreamApiUrl(base, options.username, options.password, 'get_short_epg', {
    stream_id: options.streamId,
    limit: '8'
  });
  const data = await fetchJsonWithTimeout<{
    epg_listings?: Array<{
      id?: string;
      title?: string;
      description?: string;
      start_timestamp?: string | number;
      stop_timestamp?: string | number;
    }>;
  }>(url, options.timeoutMs ?? 20_000, options.fetchImpl ?? fetch);

  const decodeB64 = (val?: string): string => {
    if (!val) return '';
    try {
      const bin = atob(val);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    } catch {
      return val;
    }
  };

  return (data?.epg_listings ?? []).map((item, idx) => ({
    id: sanitizeProviderText(item.id, 60) || `${options.channelId}_epg_${idx}`,
    channelId: options.channelId,
    title: sanitizeProviderText(decodeB64(item.title), 200) || 'Yayın Bilgisi',
    description: sanitizeProviderText(decodeB64(item.description), 800),
    start: Number(item.start_timestamp || 0) * 1000,
    end: Number(item.stop_timestamp || 0) * 1000
  }));
}
