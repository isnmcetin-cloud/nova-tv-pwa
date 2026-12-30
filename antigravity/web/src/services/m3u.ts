import type { CatalogData, CategoryItem, LiveChannel, VodMovie } from '../types/iptv';
import { parseProviderMediaName } from './searchEngine';
import { sanitizeMediaUrl, sanitizeProviderText } from './security';

function parseAttributes(extinfLine: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(extinfLine)) !== null) {
    attrs[match[1].toLowerCase()] = match[2];
  }
  return attrs;
}

function classifyKids(name: string): boolean {
  const n = (name || '').toLocaleLowerCase('tr-TR');
  return /(çocuk|cocuk|kids|cartoon|animasyon|disney|nick|junior)/.test(n);
}

function classifySports(name: string): boolean {
  const n = (name || '').toLocaleLowerCase('tr-TR');
  return /(spor|sport|futbol|football|nba|f1|eurosport|bein)/.test(n);
}

export function parseM3UContent(
  rawText: string,
  sourceId: string,
  sourceName: string
): CatalogData {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const liveCatMap = new Map<string, CategoryItem>();
  const movieCatMap = new Map<string, CategoryItem>();
  const liveCatOrder = new Map<string, number>();
  const movieCatOrder = new Map<string, number>();
  const liveChannels: LiveChannel[] = [];
  const movies: VodMovie[] = [];

  let pendingMeta: {
    name: string;
    group: string;
    logo?: string;
    tvgId?: string;
    chno?: number;
  } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('#EXTM3U')) continue;

    if (line.startsWith('#EXTINF')) {
      const attrs = parseAttributes(line);
      const commaIdx = line.lastIndexOf(',');
      const displayName =
        sanitizeProviderText(commaIdx >= 0 ? line.slice(commaIdx + 1) : '', 240) ||
        sanitizeProviderText(attrs['tvg-name'], 240) ||
        `Kanal ${liveChannels.length + 1}`;
      pendingMeta = {
        name: displayName,
        group: sanitizeProviderText(attrs['group-title'], 120) || 'Genel',
        logo: sanitizeMediaUrl(attrs['tvg-logo']),
        tvgId: sanitizeProviderText(attrs['tvg-id'], 120),
        chno: attrs['tvg-chno'] ? Number(attrs['tvg-chno']) : undefined
      };
      continue;
    }

    if (line.startsWith('#')) continue;

    const safeStreamUrl = sanitizeMediaUrl(line);
    if (safeStreamUrl) {
      const meta = pendingMeta ?? {
        name: `Akış ${liveChannels.length + 1}`,
        group: 'Genel'
      };
      pendingMeta = null;

      const parsed = parseProviderMediaName(meta.name);
      const isVodFile = /\.(mp4|mkv|avi|mov)(\?.*)?$/i.test(safeStreamUrl) && !/\/live\//i.test(safeStreamUrl);

      if (isVodFile) {
        const catId = `m3u_movie_${meta.group.toLowerCase().replace(/\s+/g, '_')}`;
        if (!movieCatMap.has(catId)) {
          movieCatMap.set(catId, {
            id: catId,
            providerOrder: movieCatMap.size + 1,
            name: meta.group,
            kind: 'movie',
            isKidsSafe: classifyKids(meta.group)
          });
        }
        const orderInCat = (movieCatOrder.get(catId) ?? 0) + 1;
        movieCatOrder.set(catId, orderInCat);

        // Strictly NO fabricated year, rating, or duration
        movies.push({
          id: `${sourceId}_vod_${movies.length + 1}`,
          streamId: String(movies.length + 1),
          title: parsed.cleanTitle || meta.name,
          originalTitle: parsed.extractedOriginalTitle,
          providerName: meta.name,
          providerOrder: orderInCat,
          categoryId: catId,
          categoryName: meta.group,
          poster: meta.logo,
          year: parsed.extractedYear,
          streamUrl: safeStreamUrl,
          genres: [meta.group],
          versionTag: parsed.versionTag,
          isKidsSafe: classifyKids(meta.group) || classifyKids(meta.name)
        });
      } else {
        const catId = `m3u_live_${meta.group.toLowerCase().replace(/\s+/g, '_')}`;
        if (!liveCatMap.has(catId)) {
          liveCatMap.set(catId, {
            id: catId,
            providerOrder: liveCatMap.size + 1,
            name: meta.group,
            kind: 'live',
            isKidsSafe: classifyKids(meta.group),
            isSports: classifySports(meta.group)
          });
        }
        const orderInCat = (liveCatOrder.get(catId) ?? 0) + 1;
        liveCatOrder.set(catId, orderInCat);

        liveChannels.push({
          id: `${sourceId}_ch_${liveChannels.length + 1}`,
          streamId: String(liveChannels.length + 1),
          name: meta.name,
          providerName: meta.name,
          providerOrder: orderInCat,
          categoryId: catId,
          categoryName: meta.group,
          logo: meta.logo,
          streamUrl: safeStreamUrl,
          epgChannelId: meta.tvgId,
          number: meta.chno ?? liveChannels.length + 1,
          qualityHint: parsed.versionTag.resolution,
          versionTag: parsed.versionTag,
          isKidsSafe: classifyKids(meta.group) || classifyKids(meta.name),
          isSports: classifySports(meta.group) || classifySports(meta.name)
        });
      }
    }
  }

  return {
    sourceId,
    sourceName,
    isMockFallback: false,
    liveCategories: Array.from(liveCatMap.values()),
    liveChannels,
    movieCategories: Array.from(movieCatMap.values()),
    movies,
    seriesCategories: [],
    series: [],
    epg: {},
    sportMatches: []
  };
}

export async function fetchM3UFromUrl(
  url: string,
  sourceId: string,
  sourceName: string,
  timeoutMs = 30_000,
  fetchImpl: typeof fetch = fetch
): Promise<CatalogData> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`M3U sunucusu HTTP ${res.status} hatası döndürdü.`);
    }
    const text = await res.text();
    return parseM3UContent(text, sourceId, sourceName);
  } finally {
    clearTimeout(timer);
  }
}
