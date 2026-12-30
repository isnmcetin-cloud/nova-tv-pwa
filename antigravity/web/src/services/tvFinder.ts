import type {
  CatalogData,
  CategoryItem,
  LiveChannel,
  SeriesItem,
  TvFinderCategoryPlacement,
  TvFinderNeighbor,
  TvFinderResult,
  TvFinderSortMode,
  TvFinderTarget,
  TvFinderVersionEntry,
  VodMovie
} from '../types/iptv';
import {
  computeCanonicalWorkKey,
  formatVersionBadge,
  parseProviderMediaName,
  type ParsedProviderMedia
} from './searchEngine';

type UnifiedMediaEntity = LiveChannel | VodMovie | SeriesItem;

interface IndexedKindBucket {
  categories: CategoryItem[];
  catIndexMap: Map<string, { meta: CategoryItem; order: number }>;
  byId: Map<string, UnifiedMediaEntity>;
  byCategory: Map<string, UnifiedMediaEntity[]>;
  parsedById: Map<string, ParsedProviderMedia>;
  canonicalById: Map<string, string>;
  byCanonical: Map<string, UnifiedMediaEntity[]>;
}

interface PrecomputedTvFinderCatalog {
  live: IndexedKindBucket;
  movie: IndexedKindBucket;
  series: IndexedKindBucket;
}

const tvFinderCache = new WeakMap<CatalogData, PrecomputedTvFinderCatalog>();

function getDisplayTitle(item: UnifiedMediaEntity): string {
  return 'title' in item ? item.title : item.name;
}

function getOriginalTitle(item: UnifiedMediaEntity): string | undefined {
  return 'originalTitle' in item ? item.originalTitle : undefined;
}

function getYear(item: UnifiedMediaEntity): number | undefined {
  return 'year' in item ? item.year : undefined;
}

function buildKindBucket(
  kind: 'live' | 'movie' | 'series',
  list: UnifiedMediaEntity[],
  categories: CategoryItem[]
): IndexedKindBucket {
  const catIndexMap = new Map<string, { meta: CategoryItem; order: number }>();
  for (let i = 0; i < categories.length; i++) {
    const c = categories[i];
    catIndexMap.set(c.id, { meta: c, order: c.providerOrder ?? i + 1 });
  }

  const byId = new Map<string, UnifiedMediaEntity>();
  const byCategory = new Map<string, UnifiedMediaEntity[]>();
  const parsedById = new Map<string, ParsedProviderMedia>();
  const canonicalById = new Map<string, string>();
  const byCanonical = new Map<string, UnifiedMediaEntity[]>();

  const pushToCat = (catId: string, item: UnifiedMediaEntity) => {
    let arr = byCategory.get(catId);
    if (!arr) {
      arr = [item];
      byCategory.set(catId, arr);
    } else {
      arr.push(item);
    }
  };

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    byId.set(item.id, item);
    pushToCat(item.categoryId, item);
    if (item.secondaryCategories) {
      for (let s = 0; s < item.secondaryCategories.length; s++) {
        const scId = item.secondaryCategories[s].categoryId;
        if (scId !== item.categoryId) pushToCat(scId, item);
      }
    }

    const displayTitle = getDisplayTitle(item);
    const rawName = item.providerName || displayTitle;
    const parsed = parseProviderMediaName(rawName);
    parsedById.set(item.id, parsed);

    const origTitle = getOriginalTitle(item) ?? parsed.extractedOriginalTitle;
    const year = getYear(item) ?? parsed.extractedYear;
    const canonicalKey = computeCanonicalWorkKey(kind, displayTitle, origTitle, year, {
      source: rawName,
      parsed
    });
    canonicalById.set(item.id, canonicalKey);

    let siblings = byCanonical.get(canonicalKey);
    if (!siblings) {
      siblings = [item];
      byCanonical.set(canonicalKey, siblings);
    } else {
      siblings.push(item);
    }
  }

  return {
    categories,
    catIndexMap,
    byId,
    byCategory,
    parsedById,
    canonicalById,
    byCanonical
  };
}

function getOrBuildPrecomputed(catalog: CatalogData): PrecomputedTvFinderCatalog {
  let cached = tvFinderCache.get(catalog);
  if (!cached) {
    cached = {
      live: buildKindBucket('live', catalog.liveChannels, catalog.liveCategories),
      movie: buildKindBucket('movie', catalog.movies, catalog.movieCategories),
      series: buildKindBucket('series', catalog.series, catalog.seriesCategories)
    };
    tvFinderCache.set(catalog, cached);
  }
  return cached;
}

function itemBelongsToCategory(item: UnifiedMediaEntity, categoryId: string): boolean {
  if (item.categoryId === categoryId) return true;
  if (item.secondaryCategories) {
    return item.secondaryCategories.some((sc) => sc.categoryId === categoryId);
  }
  return false;
}

function sortCategoryItems<T extends UnifiedMediaEntity>(
  items: T[],
  sortMode: TvFinderSortMode
): T[] {
  const copy = [...items];
  if (sortMode === 'alpha') {
    copy.sort((a, b) =>
      (a.providerName || getDisplayTitle(a)).localeCompare(
        b.providerName || getDisplayTitle(b),
        'tr-TR',
        { sensitivity: 'base', numeric: true }
      )
    );
    return copy;
  }
  if (sortMode === 'added') {
    copy.sort((a, b) => {
      const ta = a.addedAt ?? 0;
      const tb = b.addedAt ?? 0;
      if (tb !== ta) return tb - ta;
      return (a.providerOrder ?? 0) - (b.providerOrder ?? 0);
    });
    return copy;
  }
  copy.sort((a, b) => (a.providerOrder ?? 0) - (b.providerOrder ?? 0));
  return copy;
}

function computePlacementInCategory(
  bucket: IndexedKindBucket,
  categoryId: string,
  targetItemId: string,
  sortMode: TvFinderSortMode
): TvFinderCategoryPlacement | null {
  const itemsInCat = bucket.byCategory.get(categoryId);
  if (!itemsInCat || itemsInCat.length === 0) return null;

  const sorted = sortCategoryItems(itemsInCat, sortMode);
  const targetIdx = sorted.findIndex((it) => it.id === targetItemId);
  if (targetIdx === -1) return null;

  const startIdx = Math.max(0, targetIdx - 3);
  const endIdx = Math.min(sorted.length - 1, targetIdx + 3);

  const neighbors: TvFinderNeighbor[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const it = sorted[i];
    const parsed =
      bucket.parsedById.get(it.id) ?? parseProviderMediaName(it.providerName || getDisplayTitle(it));
    neighbors.push({
      position: i + 1,
      id: it.id,
      providerName: it.providerName || getDisplayTitle(it),
      cleanTitle: getDisplayTitle(it) || parsed.cleanTitle,
      year: getYear(it) ?? parsed.extractedYear,
      isTarget: it.id === targetItemId
    });
  }

  let hasCompleteTimestamps = true;
  for (let i = 0; i < itemsInCat.length; i++) {
    const ts = itemsInCat[i].addedAt;
    if (typeof ts !== 'number' || ts <= 0) {
      hasCompleteTimestamps = false;
      break;
    }
  }

  const catInfo = bucket.catIndexMap.get(categoryId);
  const targetRef = sorted[targetIdx];
  return {
    categoryId,
    categoryName: catInfo?.meta.name ?? targetRef.categoryName ?? 'Genel',
    providerCategoryId: catInfo?.meta.providerCategoryId ?? targetRef.providerCategoryId,
    categoryOrder: catInfo?.order ?? 1,
    position: targetIdx + 1,
    totalInCategory: sorted.length,
    neighbors,
    hasCompleteTimestamps
  };
}

/**
 * Computes full "TV'de Bul" diagnostics in O(|category|) using WeakMap-indexed catalog metadata.
 */
export function buildTvFinderResult(
  catalog: CatalogData,
  target: TvFinderTarget,
  options: {
    sortMode?: TvFinderSortMode;
    overrideCategoryId?: string;
  } = {}
): TvFinderResult | null {
  const sortMode: TvFinderSortMode = options.sortMode ?? 'provider';
  const pre = getOrBuildPrecomputed(catalog);
  const bucket = pre[target.kind];

  const item = bucket.byId.get(target.id);
  if (!item) return null;

  const displayTitle = getDisplayTitle(item);
  const origTitle = getOriginalTitle(item);
  const parsed =
    bucket.parsedById.get(item.id) ?? parseProviderMediaName(item.providerName || displayTitle);
  const year = getYear(item) ?? parsed.extractedYear;
  const canonicalKey =
    bucket.canonicalById.get(item.id) ??
    computeCanonicalWorkKey(target.kind, displayTitle, origTitle ?? parsed.extractedOriginalTitle, year);

  const activeCategoryId =
    options.overrideCategoryId && itemBelongsToCategory(item, options.overrideCategoryId)
      ? options.overrideCategoryId
      : item.categoryId;

  const primaryPlacement = computePlacementInCategory(bucket, activeCategoryId, item.id, sortMode);
  if (!primaryPlacement) return null;

  const matchingWorkItems = bucket.byCanonical.get(canonicalKey) ?? [item];

  const versions: TvFinderVersionEntry[] = matchingWorkItems.map((v) => {
    const vParsed =
      bucket.parsedById.get(v.id) ?? parseProviderMediaName(v.providerName || getDisplayTitle(v));
    const mergedTag = { ...vParsed.versionTag, ...(v.versionTag ?? {}) };
    return {
      id: v.id,
      kind: target.kind,
      providerName: v.providerName || getDisplayTitle(v),
      categoryName: v.categoryName,
      providerCategoryId: v.providerCategoryId,
      versionBadge: formatVersionBadge(
        mergedTag,
        'qualityHint' in v ? v.qualityHint : undefined
      )
    };
  });

  const candidateCatIds = new Map<string, string>();
  if (item.categoryId !== activeCategoryId) {
    candidateCatIds.set(item.categoryId, item.id);
  }
  if (item.secondaryCategories) {
    for (const sc of item.secondaryCategories) {
      if (sc.categoryId !== activeCategoryId) {
        candidateCatIds.set(sc.categoryId, item.id);
      }
    }
  }
  for (const v of matchingWorkItems) {
    if (v.categoryId !== activeCategoryId && !candidateCatIds.has(v.categoryId)) {
      candidateCatIds.set(v.categoryId, v.id);
    }
    if (v.secondaryCategories) {
      for (const sc of v.secondaryCategories) {
        if (sc.categoryId !== activeCategoryId && !candidateCatIds.has(sc.categoryId)) {
          candidateCatIds.set(sc.categoryId, v.id);
        }
      }
    }
  }

  const otherCategories: TvFinderResult['otherCategories'] = [];
  for (const [catId, itemIdInCat] of candidateCatIds.entries()) {
    const placement = computePlacementInCategory(bucket, catId, itemIdInCat, sortMode);
    if (placement) {
      otherCategories.push({
        categoryId: placement.categoryId,
        categoryName: placement.categoryName,
        providerCategoryId: placement.providerCategoryId,
        position: placement.position,
        totalInCategory: placement.totalInCategory
      });
    }
  }

  const mergedTargetTag = { ...parsed.versionTag, ...(item.versionTag ?? {}) };

  return {
    targetId: item.id,
    kind: target.kind,
    cleanTitle: displayTitle,
    originalTitle: origTitle ?? parsed.extractedOriginalTitle,
    year,
    providerName: item.providerName || displayTitle,
    versionBadge: formatVersionBadge(
      mergedTargetTag,
      'qualityHint' in item ? item.qualityHint : undefined
    ),
    sortMode,
    primaryPlacement,
    otherCategories,
    versions
  };
}
