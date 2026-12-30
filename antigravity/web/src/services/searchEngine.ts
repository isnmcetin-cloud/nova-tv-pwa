import type {
  CatalogData,
  LiveChannel,
  MediaVersionTag,
  SeriesItem,
  VodMovie
} from '../types/iptv';

/**
 * NOVA TV 2.0 High-Performance Global Search Engine
 * - Single unified index over Live TV, Movies, and Series (tested up to 100,000+ items).
 * - Full Turkish character folding (ç/ğ/ı/İ/ö/ş/ü/â/î/û).
 * - Missing letter, typo (Damerau-Levenshtein), prefix, and arbitrary word-order matching.
 * - Searches both Turkish and Original titles plus category/director/cast metadata.
 * - Groups resolution & language variants of the same work into a single grouped result.
 * - Strictly prioritizes exact matches above prefix, multi-word, and fuzzy matches.
 */

const TR_CHAR_MAP: Record<string, string> = {
  ç: 'c',
  Ç: 'c',
  ğ: 'g',
  Ğ: 'g',
  ı: 'i',
  I: 'i',
  İ: 'i',
  i: 'i',
  ö: 'o',
  Ö: 'o',
  ş: 's',
  Ş: 's',
  ü: 'u',
  Ü: 'u',
  â: 'a',
  Â: 'a',
  î: 'i',
  Î: 'i',
  û: 'u',
  Û: 'u',
  é: 'e',
  É: 'e'
};

const FOLD_CACHE = new Map<number, string>();

function foldCode(code: number, ch: string): string {
  let cached = FOLD_CACHE.get(code);
  if (cached !== undefined) return cached;
  const mapped = TR_CHAR_MAP[ch];
  if (mapped !== undefined) {
    cached = mapped;
  } else {
    const folded = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    cached = /^[a-z0-9]+$/.test(folded) ? folded : ' ';
  }
  FOLD_CACHE.set(code, cached);
  return cached;
}

export function normalizeTr(input: string | undefined | null): string {
  if (!input) return '';
  let out = '';
  let pendingSpace = false;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    let piece: string;
    if ((code >= 48 && code <= 57) || (code >= 97 && code <= 122)) {
      piece = input[i];
    } else if (code >= 65 && code <= 90) {
      // 'I' (73) has a Turkish-specific mapping in TR_CHAR_MAP when present
      piece = code === 73 && TR_CHAR_MAP['I'] !== undefined ? TR_CHAR_MAP['I'] : String.fromCharCode(code + 32);
    } else if (code > 127) {
      piece = foldCode(code, input[i]);
    } else {
      piece = ' ';
    }
    if (piece === ' ') {
      if (out.length > 0) pendingSpace = true;
      continue;
    }
    if (pendingSpace) {
      out += ' ';
      pendingSpace = false;
    }
    out += piece;
  }
  return out;
}

export function tokenizeNormalized(normText: string): string[] {
  if (!normText) return [];
  return normText.split(' ').filter((w) => w.length > 0);
}

export interface ParsedProviderMedia {
  cleanTitle: string;
  extractedOriginalTitle?: string;
  extractedYear?: number;
  versionTag: MediaVersionTag;
}

/**
 * Parses raw IPTV stream names without inventing missing metadata.
 * Example: "TR | Yıldızlararası - Interstellar (2014) [4K UHD] [Türkçe Dublaj]"
 */
const RE_PREFIX = /^\s*(?:\[[A-Z0-9_-]{2,8}\]|[A-Z]{2,5}\s*[|:-])\s*/i;
const RE_BRACKET_TAG =
  /\[(?:4K|UHD|2160p|1080p|FHD|720p|HD|SD|HEVC|H\.?265|HDR|DUAL|TR\s*DUBLAJ|DUBLAJ|ALTYAZILI|ALTYAZI|SUB)[^\]]*\]/gi;
const RE_PAREN_TAG =
  /\((?:4K|UHD|2160p|1080p|FHD|720p|HD|SD|HEVC|HDR|DUAL|DUBLAJ|ALTYAZILI|TR)[^)]*\)/gi;
const RE_YEAR_GROUP = /[([](19[2-9]\d|20[0-2]\d)[)\]]/;
const RE_YEAR_GROUP_G = /[([](19[2-9]\d|20[0-2]\d)[)\]]/g;
const RE_ASCII_QUAL =
  /\b(?:4K|UHD|2160p|1080p|FHD|720p|HEVC|x265|H\.?265|HDR10\+?|DUAL|TR\s*Dublaj|Dublaj|TR\s*Alt)\b/gi;
const RE_TR_LANG = /(?:T[üu]rk[çc]e\s+)?(?:Dublaj\b|Altyaz[ıi](?:l[ıi])?)/gi;
const RE_TRAIL_PUNCT = /\s+[|•·-]\s*$/g;
const RE_MULTI_SPACE = /\s{2,}/g;
const RE_SLASH_SPLIT = /\s+(?:\/|\|)\s+/;
const RE_DASH_SPLIT = /\s+[-–—]\s+/;
const RE_SEQUEL_SUFFIX = /^(?:bolum|part|kisim|sezon|season|vol|volume|chapter|episode)\b/;

export function parseProviderMediaName(rawName: string): ParsedProviderMedia {
  const raw = (rawName || '').trim();
  const lower = normalizeTr(raw);

  const versionTag: MediaVersionTag = {};
  if (/\b(4k|uhd|2160p)\b/.test(lower)) versionTag.resolution = '4K';
  else if (/\b(1080p|fhd|full\s*hd)\b/.test(lower)) versionTag.resolution = '1080p';
  else if (/\b(720p|hd)\b/.test(lower)) versionTag.resolution = '720p';
  else if (/\b(480p|576p|sd)\b/.test(lower)) versionTag.resolution = 'SD';

  if (/\bhdr10\+?\b|\bhdr\b|\bdolby\s*vision\b/.test(lower)) versionTag.codec = 'HDR';
  else if (/\b(hevc|h265|x265)\b/.test(lower)) versionTag.codec = 'HEVC';

  if (/\b(dual|tr\s*en|multi)\b/.test(lower)) {
    versionTag.language = 'Dual';
  } else if (/\b(dublaj|tr\s*dub|turkce\s*dublaj)\b/.test(lower)) {
    versionTag.language = 'Türkçe Dublaj';
  } else if (/\b(altyazi|altyazili|tr\s*alt|sub|subtitle)\b/.test(lower)) {
    versionTag.language = 'Türkçe Altyazılı';
  } else if (/\b(orijinal|original|eng|en)\b/.test(lower) && /^(en|eng)\b/.test(lower)) {
    versionTag.language = 'Orijinal';
  }

  const labelParts: string[] = [];
  if (versionTag.language) labelParts.push(versionTag.language);
  if (versionTag.resolution) labelParts.push(versionTag.resolution);
  if (versionTag.codec) labelParts.push(versionTag.codec);
  if (labelParts.length > 0) {
    versionTag.rawLabel = labelParts.join(' · ');
  }

  // Extract genuine 4-digit year ONLY if present in parentheses or brackets (never invent a year)
  let extractedYear: number | undefined;
  if (raw.includes('(') || raw.includes('[')) {
    const yearMatch = RE_YEAR_GROUP.exec(raw);
    if (yearMatch) {
      extractedYear = Number(yearMatch[1]);
    }
  }

  // Strip common provider prefixes like "TR | ", "TR - ", "VIP: ", "[TR] "
  let cleaned = raw.replace(RE_PREFIX, '');
  if (cleaned.includes('[')) cleaned = cleaned.replace(RE_BRACKET_TAG, ' ');
  if (cleaned.includes('(')) cleaned = cleaned.replace(RE_PAREN_TAG, ' ');
  if (extractedYear !== undefined) cleaned = cleaned.replace(RE_YEAR_GROUP_G, ' ');
  cleaned = cleaned
    .replace(RE_TR_LANG, ' ')
    .replace(RE_ASCII_QUAL, ' ')
    .replace(RE_TRAIL_PUNCT, '')
    .replace(RE_MULTI_SPACE, ' ')
    .trim();

  if (!cleaned) cleaned = raw;

  // Detect "Türkçe İsim / Original Name" or "Türkçe İsim - Original Name" dual naming if present
  // (excluding sequel/part suffixes such as "Part Two", "Bölüm 2", "Season 1", "Vol 2")
  let extractedOriginalTitle: string | undefined;
  if (cleaned.includes('/') || cleaned.includes('|')) {
    const slashParts = cleaned.split(RE_SLASH_SPLIT);
    if (slashParts.length === 2 && slashParts[0].length >= 2 && slashParts[1].length >= 2) {
      cleaned = slashParts[0].trim();
      extractedOriginalTitle = slashParts[1].trim();
    }
  }
  if (
    extractedOriginalTitle === undefined &&
    (cleaned.includes(' - ') || cleaned.includes(' – ') || cleaned.includes(' — '))
  ) {
    const dashParts = cleaned.split(RE_DASH_SPLIT);
    if (
      dashParts.length === 2 &&
      dashParts[0].length >= 2 &&
      dashParts[1].length >= 2 &&
      !RE_SEQUEL_SUFFIX.test(normalizeTr(dashParts[1])) &&
      !/^\d+$/.test(dashParts[1].trim())
    ) {
      cleaned = dashParts[0].trim();
      extractedOriginalTitle = dashParts[1].trim();
    }
  }

  return {
    cleanTitle: cleaned,
    extractedOriginalTitle,
    extractedYear,
    versionTag
  };
}

export function formatVersionBadge(tag?: MediaVersionTag, qualityHint?: string): string {
  if (tag?.rawLabel) return tag.rawLabel;
  const parts: string[] = [];
  if (tag?.language) parts.push(tag.language);
  if (tag?.resolution) parts.push(tag.resolution);
  else if (qualityHint) parts.push(qualityHint);
  if (tag?.codec) parts.push(tag.codec);
  return parts.length > 0 ? parts.join(' · ') : 'Standart Yayın';
}

export function computeCanonicalWorkKey(
  kind: 'live' | 'movie' | 'series',
  title: string,
  originalTitle?: string,
  year?: number,
  preParsed?: { source: string; parsed: ParsedProviderMedia }
): string {
  // Prefer originalTitle when available so "Yıldızlararası (2014)" and "Interstellar (2014)" group together
  const baseSource = originalTitle && originalTitle.trim().length > 0 ? originalTitle : title;
  let baseNorm: string;
  let resolvedYear = year;

  if (preParsed && preParsed.source === baseSource) {
    baseNorm = normalizeTr(preParsed.parsed.cleanTitle || baseSource);
    resolvedYear = resolvedYear || preParsed.parsed.extractedYear;
  } else if (
    resolvedYear !== undefined &&
    !/[|[\]()]/.test(baseSource) &&
    !/\b(?:4k|uhd|2160p|1080p|fhd|720p|hevc|dublaj|altyaz)/i.test(baseSource)
  ) {
    baseNorm = normalizeTr(baseSource);
  } else {
    const parsed = parseProviderMediaName(baseSource);
    baseNorm = normalizeTr(parsed.cleanTitle || baseSource);
    resolvedYear = resolvedYear || parsed.extractedYear;
  }

  if (kind === 'live') {
    // Group live channel resolutions like "NOVA Spor 1 HD", "NOVA Spor 1 4K", "NOVA Spor 1 FHD"
    const liveBase = baseNorm
      .replace(/\b(4k|uhd|fhd|hd|sd|1080p|720p|50fps|hevc)\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return `live::${liveBase || baseNorm}`;
  }
  return `${kind}::${baseNorm}::${resolvedYear || ''}`;
}

function computeCharBitmask(word: string): number {
  let mask = 0;
  for (let i = 0; i < word.length; i++) {
    const code = word.charCodeAt(i);
    if (code >= 97 && code <= 122) {
      mask |= 1 << (code - 97);
    } else if (code >= 48 && code <= 53) {
      mask |= 1 << (26 + (code - 48));
    }
  }
  return mask >>> 0;
}

function popcount32(x: number): number {
  let n = x >>> 0;
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * Checks if `sub` is an ordered subsequence of `target` (missing 1-2 letters, e.g. "yldzlar" in "yildizlar").
 */
function isOrderedSubsequence(sub: string, target: string): boolean {
  if (sub.length < 4 || sub.length >= target.length || target.length - sub.length > 3) {
    return false;
  }
  if (sub[0] !== target[0]) return false;
  let si = 0;
  for (let ti = 0; ti < target.length && si < sub.length; ti++) {
    if (sub[si] === target[ti]) si++;
  }
  return si === sub.length;
}

/**
 * Bounded Optimal String Alignment (Damerau-Levenshtein) distance with early exit.
 * Handles missing letters, extra letters, wrong letters, and adjacent transpositions.
 */
const dpRow0 = new Int16Array(64);
const dpRow1 = new Int16Array(64);
const dpRow2 = new Int16Array(64);

export function boundedDamerauLevenshtein(a: string, b: string, maxDist: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la > 60 || lb > 60) return a === b ? 0 : maxDist + 1;
  if (a === b) return 0;

  let prev2 = dpRow0;
  let prev1 = dpRow1;
  let curr = dpRow2;

  for (let j = 0; j <= lb; j++) prev1[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);

    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let val = Math.min(
        prev1[j] + 1,      // deletion
        curr[j - 1] + 1,   // insertion
        prev1[j - 1] + cost // substitution
      );
      if (
        i > 1 &&
        j > 1 &&
        ca === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === cb
      ) {
        val = Math.min(val, prev2[j - 2] + 1); // transposition
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }

    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev2;
    prev2 = prev1;
    prev1 = curr;
    curr = tmp;
  }

  return prev1[lb];
}

export type SearchFilterKind = 'all' | 'live' | 'movie' | 'series';
export type SearchQualityFilter = 'all' | '4K' | '1080p' | 'dublaj' | 'altyazi';

export interface SearchVariantItem {
  id: string;
  kind: 'live' | 'movie' | 'series';
  title: string;
  originalTitle?: string;
  providerName: string;
  categoryId: string;
  categoryName: string;
  providerOrder: number;
  year?: number;
  rating?: number;
  poster?: string;
  versionBadge: string;
  versionTag?: MediaVersionTag;
  rawRef: LiveChannel | VodMovie | SeriesItem;
}

export interface GroupedSearchResult {
  groupKey: string;
  kind: 'live' | 'movie' | 'series';
  score: number;
  matchType: 'exact' | 'prefix' | 'all_words' | 'fuzzy';
  primary: SearchVariantItem;
  variants: SearchVariantItem[];
}

export interface SearchQueryOptions {
  filterKind?: SearchFilterKind;
  qualityFilter?: SearchQualityFilter;
  kidsOnly?: boolean;
  hiddenCategoryIds?: Set<string> | string[];
  limit?: number;
}

export interface SearchExecutionResponse {
  query: string;
  normalizedQuery: string;
  elapsedMs: number;
  totalGroups: number;
  totalVariants: number;
  results: GroupedSearchResult[];
}

interface IndexedDoc {
  docId: number;
  id: string;
  kind: 'live' | 'movie' | 'series';
  canonicalKey: string;
  normTitle: string;
  normOriginal: string;
  normProvider: string;
  titleTokens: string[];
  isKidsSafe: boolean;
  categoryId: string;
  resolutionRank: number;
  variant: SearchVariantItem;
}

export class CatalogSearchIndex {
  public readonly docCount: number;
  public readonly vocabSize: number;
  private readonly docs: IndexedDoc[];
  private readonly vocabWords: string[];
  private readonly vocabMasks: Uint32Array;
  private readonly vocabByLen: number[][];
  private readonly wordToId: Map<string, number>;
  private readonly titlePostings: number[][];
  private readonly metaPostings: number[][];
  private readonly canonicalToDocs: Map<string, number[]>;

  // Reusable query scratch buffers (zero per-keystroke array allocation for 100k docs)
  private readonly hitMask: Uint16Array;
  private readonly docScoreBuf: Float32Array;
  private readonly docTitleHits: Uint8Array;
  private readonly touchedDocs: Int32Array;

  constructor(catalog: CatalogData) {
    const docs: IndexedDoc[] = [];
    const vocabWords: string[] = [];
    const wordToId = new Map<string, number>();
    const titlePostings: number[][] = [];
    const metaPostings: number[][] = [];
    const canonicalToDocs = new Map<string, number[]>();

    const titleLastDoc: number[] = [];
    const metaLastDoc: number[] = [];

    const getOrAddWord = (w: string): number => {
      let wid = wordToId.get(w);
      if (wid === undefined) {
        wid = vocabWords.length;
        vocabWords.push(w);
        wordToId.set(w, wid);
        titlePostings.push([]);
        metaPostings.push([]);
        titleLastDoc.push(-1);
        metaLastDoc.push(-1);
      }
      return wid;
    };

    const addDocTokens = (
      docId: number,
      tokens: string[],
      targetPostings: number[][],
      lastDocStamp: number[]
    ) => {
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (!tok) continue;
        const wid = getOrAddWord(tok);
        if (lastDocStamp[wid] !== docId) {
          lastDocStamp[wid] = docId;
          targetPostings[wid].push(docId);
        }
      }
    };

    const calcResolutionRank = (tag?: MediaVersionTag): number => {
      let r = 0;
      if (tag?.resolution === '4K') r += 40;
      else if (tag?.resolution === '1080p') r += 30;
      else if (tag?.resolution === '720p') r += 20;
      else if (tag?.resolution === 'SD') r += 10;
      if (tag?.language === 'Dual' || tag?.language === 'Türkçe Dublaj') r += 5;
      else if (tag?.language === 'Türkçe Altyazılı') r += 3;
      return r;
    };

    const indexEntity = (
      kind: 'live' | 'movie' | 'series',
      entity: LiveChannel | VodMovie | SeriesItem
    ) => {
      const docId = docs.length;
      const rawProviderName = entity.providerName || ('title' in entity ? entity.title : entity.name);
      const parsed = parseProviderMediaName(rawProviderName);
      const displayTitle = ('title' in entity ? entity.title : entity.name) || parsed.cleanTitle;
      const origTitle =
        ('originalTitle' in entity && entity.originalTitle) || parsed.extractedOriginalTitle;
      const year = ('year' in entity ? entity.year : undefined) ?? parsed.extractedYear;
      const mergedTag: MediaVersionTag = {
        ...parsed.versionTag,
        ...(entity.versionTag ?? {})
      };
      const badge = formatVersionBadge(
        mergedTag,
        'qualityHint' in entity ? entity.qualityHint : undefined
      );

      const normTitle = normalizeTr(displayTitle);
      const normClean = normalizeTr(parsed.cleanTitle);
      const normOriginal = normalizeTr(origTitle);
      const normProvider = normalizeTr(rawProviderName);

      const titleTokenList = tokenizeNormalized(
        `${normTitle} ${normClean} ${normOriginal} ${year || ''}`
      );
      const metaParts: string[] = [entity.categoryName || ''];
      if ('genres' in entity && entity.genres) metaParts.push(entity.genres.join(' '));
      if ('director' in entity && entity.director) metaParts.push(entity.director);
      if ('cast' in entity && entity.cast) metaParts.push(entity.cast.slice(0, 5).join(' '));
      const metaTokenList = tokenizeNormalized(normalizeTr(metaParts.join(' ')));

      const canonicalKey = computeCanonicalWorkKey(kind, displayTitle, origTitle, year, {
        source: rawProviderName,
        parsed
      });

      const variant: SearchVariantItem = {
        id: entity.id,
        kind,
        title: displayTitle,
        originalTitle: origTitle,
        providerName: rawProviderName,
        categoryId: entity.categoryId,
        categoryName: entity.categoryName,
        providerOrder: entity.providerOrder ?? docId + 1,
        year,
        rating: 'rating' in entity ? entity.rating : undefined,
        poster: 'poster' in entity ? entity.poster : entity.logo,
        versionBadge: badge,
        versionTag: mergedTag,
        rawRef: entity
      };

      docs.push({
        docId,
        id: entity.id,
        kind,
        canonicalKey,
        normTitle: normClean || normTitle,
        normOriginal,
        normProvider,
        titleTokens: titleTokenList,
        isKidsSafe: Boolean(entity.isKidsSafe),
        categoryId: entity.categoryId,
        resolutionRank: calcResolutionRank(mergedTag),
        variant
      });

      let siblings = canonicalToDocs.get(canonicalKey);
      if (!siblings) {
        siblings = [docId];
        canonicalToDocs.set(canonicalKey, siblings);
      } else {
        siblings.push(docId);
      }

      addDocTokens(docId, titleTokenList, titlePostings, titleLastDoc);
      addDocTokens(docId, metaTokenList, metaPostings, metaLastDoc);
    };

    for (let i = 0; i < catalog.liveChannels.length; i++) {
      indexEntity('live', catalog.liveChannels[i]);
    }
    for (let i = 0; i < catalog.movies.length; i++) {
      indexEntity('movie', catalog.movies[i]);
    }
    for (let i = 0; i < catalog.series.length; i++) {
      indexEntity('series', catalog.series[i]);
    }

    const vocabSize = vocabWords.length;
    const vocabMasks = new Uint32Array(vocabSize);
    const vocabByLen: number[][] = Array.from({ length: 65 }, () => []);

    for (let wid = 0; wid < vocabSize; wid++) {
      const w = vocabWords[wid];
      vocabMasks[wid] = computeCharBitmask(w);
      const lenBucket = Math.min(64, w.length);
      vocabByLen[lenBucket].push(wid);
    }

    this.docs = docs;
    this.docCount = docs.length;
    this.vocabSize = vocabSize;
    this.vocabWords = vocabWords;
    this.vocabMasks = vocabMasks;
    this.vocabByLen = vocabByLen;
    this.wordToId = wordToId;
    this.titlePostings = titlePostings;
    this.metaPostings = metaPostings;
    this.canonicalToDocs = canonicalToDocs;

    this.hitMask = new Uint16Array(docs.length);
    this.docScoreBuf = new Float32Array(docs.length);
    this.docTitleHits = new Uint8Array(docs.length);
    this.touchedDocs = new Int32Array(docs.length);
  }

  private findMatchingVocabWords(qToken: string): Array<{ wid: number; weight: number }> {
    const matches: Array<{ wid: number; weight: number }> = [];
    const exactId = this.wordToId.get(qToken);
    if (exactId !== undefined) {
      matches.push({ wid: exactId, weight: 100 });
    }

    const qLen = qToken.length;
    if (qLen <= 1) return matches;

    const qMask = computeCharBitmask(qToken);
    const qBitCount = popcount32(qMask);
    const maxEdits = qLen >= 7 ? 2 : qLen >= 4 ? 1 : 0;

    // 1. Prefix matches (handles missing trailing letters & live typing)
    const maxPrefixLen = Math.min(64, qLen + 14);
    for (let len = qLen + 1; len <= maxPrefixLen; len++) {
      const bucket = this.vocabByLen[len];
      for (let i = 0; i < bucket.length; i++) {
        const wid = bucket[i];
        if ((this.vocabMasks[wid] & qMask) === qMask && this.vocabWords[wid].startsWith(qToken)) {
          matches.push({ wid, weight: 82 });
        }
      }
    }

    // 2. Fuzzy matches: typo, transposition, or missing internal letters
    if (maxEdits > 0) {
      const minLen = Math.max(2, qLen - maxEdits);
      const maxLen = Math.min(64, qLen + maxEdits + 1);
      const minSharedBits = Math.max(1, qBitCount - maxEdits);

      for (let len = minLen; len <= maxLen; len++) {
        const bucket = this.vocabByLen[len];
        for (let i = 0; i < bucket.length; i++) {
          const wid = bucket[i];
          if (wid === exactId) continue;
          const wMask = this.vocabMasks[wid];
          if (popcount32(qMask & wMask) < minSharedBits) continue;

          const word = this.vocabWords[wid];
          if (len > qLen && word.startsWith(qToken)) continue; // already added as prefix

          const dist = boundedDamerauLevenshtein(qToken, word, maxEdits);
          if (dist <= maxEdits) {
            matches.push({ wid, weight: dist === 1 ? 64 : 50 });
          } else if (qLen >= 5 && len > qLen && isOrderedSubsequence(qToken, word)) {
            matches.push({ wid, weight: 56 });
          }
        }
      }
    }

    return matches;
  }

  public search(rawQuery: string, options: SearchQueryOptions = {}): SearchExecutionResponse {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const normQuery = normalizeTr(rawQuery);
    const qTokens = tokenizeNormalized(normQuery).slice(0, 12);

    if (qTokens.length === 0) {
      return {
        query: rawQuery,
        normalizedQuery: normQuery,
        elapsedMs: 0,
        totalGroups: 0,
        totalVariants: 0,
        results: []
      };
    }

    const filterKind = options.filterKind ?? 'all';
    const qualityFilter = options.qualityFilter ?? 'all';
    const kidsOnly = Boolean(options.kidsOnly);
    const hiddenSet =
      options.hiddenCategoryIds instanceof Set
        ? options.hiddenCategoryIds
        : new Set(options.hiddenCategoryIds ?? []);
    const limit = options.limit ?? 60;

    let touchedCount = 0;
    const hitMask = this.hitMask;
    const docScoreBuf = this.docScoreBuf;
    const docTitleHits = this.docTitleHits;
    const touchedDocs = this.touchedDocs;

    for (let ti = 0; ti < qTokens.length; ti++) {
      const tokenBit = 1 << ti;
      const wordMatches = this.findMatchingVocabWords(qTokens[ti]);

      for (let m = 0; m < wordMatches.length; m++) {
        const { wid, weight } = wordMatches[m];

        // Title / OriginalTitle postings
        const tList = this.titlePostings[wid];
        for (let p = 0; p < tList.length; p++) {
          const docId = tList[p];
          if (hitMask[docId] === 0 && docScoreBuf[docId] === 0) {
            touchedDocs[touchedCount++] = docId;
          }
          if ((hitMask[docId] & tokenBit) === 0) {
            hitMask[docId] |= tokenBit;
            docTitleHits[docId] += 1;
            docScoreBuf[docId] += weight;
          } else if (weight > 80) {
            // Upgrade fuzzy score if exact/prefix word also hit same doc
            docScoreBuf[docId] = Math.max(docScoreBuf[docId], weight * docTitleHits[docId]);
          }
        }

        // Metadata postings (only for high-confidence word matches to keep precision sharp)
        if (weight >= 80) {
          const mList = this.metaPostings[wid];
          const metaWeight = weight * 0.48;
          for (let p = 0; p < mList.length; p++) {
            const docId = mList[p];
            if (hitMask[docId] === 0 && docScoreBuf[docId] === 0) {
              touchedDocs[touchedCount++] = docId;
            }
            if ((hitMask[docId] & tokenBit) === 0) {
              hitMask[docId] |= tokenBit;
              docScoreBuf[docId] += metaWeight;
            }
          }
        }
      }
    }

    const requiredTokenHits = qTokens.length <= 2 ? qTokens.length : qTokens.length - 1;
    const groupMap = new Map<string, GroupedSearchResult>();
    let totalVariants = 0;

    for (let i = 0; i < touchedCount; i++) {
      const docId = touchedDocs[i];
      const mask = hitMask[docId];
      const baseScore = docScoreBuf[docId];
      const titleHitCount = docTitleHits[docId];

      // Reset scratch buffers immediately for next search
      hitMask[docId] = 0;
      docScoreBuf[docId] = 0;
      docTitleHits[docId] = 0;

      const matchedTokens = popcount32(mask);
      if (matchedTokens < requiredTokenHits) continue;

      const doc = this.docs[docId];
      if (filterKind !== 'all' && doc.kind !== filterKind) continue;
      if (kidsOnly && !doc.isKidsSafe) continue;
      if (hiddenSet.size > 0 && hiddenSet.has(doc.categoryId)) continue;

      if (qualityFilter !== 'all') {
        const tag = doc.variant.versionTag;
        if (qualityFilter === '4K' && tag?.resolution !== '4K') continue;
        if (qualityFilter === '1080p' && tag?.resolution !== '1080p') continue;
        if (
          qualityFilter === 'dublaj' &&
          tag?.language !== 'Türkçe Dublaj' &&
          tag?.language !== 'Dual'
        ) {
          continue;
        }
        if (
          qualityFilter === 'altyazi' &&
          tag?.language !== 'Türkçe Altyazılı' &&
          tag?.language !== 'Dual'
        ) {
          continue;
        }
      }

      // Compute precision ranking tier so exact matches ALWAYS come first
      let finalScore = baseScore + doc.resolutionRank * 0.25;
      let matchType: GroupedSearchResult['matchType'] = 'fuzzy';

      if (
        doc.normTitle === normQuery ||
        (doc.normOriginal.length > 0 && doc.normOriginal === normQuery) ||
        doc.normProvider === normQuery
      ) {
        finalScore += 2000;
        matchType = 'exact';
      } else if (
        doc.normTitle.startsWith(normQuery) ||
        (doc.normOriginal.length > 0 && doc.normOriginal.startsWith(normQuery))
      ) {
        finalScore += 1100 - Math.min(200, (doc.normTitle.length - normQuery.length) * 3);
        matchType = 'prefix';
      } else if (matchedTokens === qTokens.length && titleHitCount === qTokens.length) {
        // Check if every query token matched an exact token in doc.titleTokens (word-order independent!)
        let allExactWords = true;
        for (let qt = 0; qt < qTokens.length; qt++) {
          if (!doc.titleTokens.includes(qTokens[qt])) {
            allExactWords = false;
            break;
          }
        }
        if (allExactWords) {
          finalScore += 800 - Math.min(120, Math.max(0, doc.titleTokens.length - qTokens.length) * 15);
          matchType = 'all_words';
        } else {
          finalScore += 420;
        }
      }

      totalVariants += 1;
      const existingGroup = groupMap.get(doc.canonicalKey);
      if (!existingGroup) {
        groupMap.set(doc.canonicalKey, {
          groupKey: doc.canonicalKey,
          kind: doc.kind,
          score: finalScore,
          matchType,
          primary: doc.variant,
          variants: [doc.variant]
        });
      } else {
        existingGroup.variants.push(doc.variant);
        if (finalScore > existingGroup.score) {
          existingGroup.score = finalScore;
          existingGroup.matchType = matchType;
          existingGroup.primary = doc.variant;
        }
      }
    }

    const allGroups = Array.from(groupMap.values());
    allGroups.sort((a, b) => b.score - a.score);

    const topGroups = allGroups.slice(0, limit);
    // Attach canonical sibling variants (e.g. English-titled copy when searched by Turkish title) & sort by quality
    for (let i = 0; i < topGroups.length; i++) {
      const grp = topGroups[i];
      const sibDocIds = this.canonicalToDocs.get(grp.groupKey);
      if (sibDocIds && sibDocIds.length > grp.variants.length) {
        const existingIds = new Set(grp.variants.map((v) => v.id));
        for (let s = 0; s < sibDocIds.length; s++) {
          const sibDoc = this.docs[sibDocIds[s]];
          if (existingIds.has(sibDoc.id)) continue;
          if (filterKind !== 'all' && sibDoc.kind !== filterKind) continue;
          if (kidsOnly && !sibDoc.isKidsSafe) continue;
          if (hiddenSet.size > 0 && hiddenSet.has(sibDoc.categoryId)) continue;
          if (qualityFilter !== 'all') {
            const tag = sibDoc.variant.versionTag;
            if (qualityFilter === '4K' && tag?.resolution !== '4K') continue;
            if (qualityFilter === '1080p' && tag?.resolution !== '1080p') continue;
            if (
              qualityFilter === 'dublaj' &&
              tag?.language !== 'Türkçe Dublaj' &&
              tag?.language !== 'Dual'
            ) {
              continue;
            }
            if (
              qualityFilter === 'altyazi' &&
              tag?.language !== 'Türkçe Altyazılı' &&
              tag?.language !== 'Dual'
            ) {
              continue;
            }
          }
          grp.variants.push(sibDoc.variant);
          existingIds.add(sibDoc.id);
          totalVariants += 1;
        }
      }
      if (grp.variants.length > 1) {
        grp.variants.sort((a, b) => {
          const ra = a.versionTag?.resolution === '4K' ? 4 : a.versionTag?.resolution === '1080p' ? 3 : 1;
          const rb = b.versionTag?.resolution === '4K' ? 4 : b.versionTag?.resolution === '1080p' ? 3 : 1;
          return rb - ra || a.providerOrder - b.providerOrder;
        });
      }
    }

    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      query: rawQuery,
      normalizedQuery: normQuery,
      elapsedMs: Number((t1 - t0).toFixed(2)),
      totalGroups: allGroups.length,
      totalVariants,
      results: topGroups
    };
  }
}
