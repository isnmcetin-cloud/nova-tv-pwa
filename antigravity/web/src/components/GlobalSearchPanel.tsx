import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  Clock,
  Clapperboard,
  Film,
  Layers,
  Play,
  Search,
  Trash2,
  Tv,
  X
} from 'lucide-react';
import type {
  LiveChannel,
  SearchHistoryEntry,
  SeriesItem,
  TvFinderTarget,
  VodMovie
} from '../types/iptv';
import {
  CatalogSearchIndex,
  type SearchFilterKind,
  type SearchQualityFilter,
  type SearchVariantItem
} from '../services/searchEngine';

interface GlobalSearchPanelProps {
  searchIndex: CatalogSearchIndex;
  kidsOnly: boolean;
  hiddenCategoryIds: string[];
  searchHistory: SearchHistoryEntry[];
  onRecordSearchHistory: (query: string) => void;
  onRemoveSearchHistoryItem: (query: string) => void;
  onClearSearchHistory: () => void;
  onPlayChannel: (ch: LiveChannel) => void;
  onOpenMovie: (mov: VodMovie) => void;
  onOpenSeries: (ser: SeriesItem) => void;
  onOpenTvFinder: (target: TvFinderTarget) => void;
  childrenWhenIdle: React.ReactNode;
}

const KIND_FILTERS: Array<{ id: SearchFilterKind; label: string }> = [
  { id: 'all', label: 'Tümü' },
  { id: 'movie', label: 'Filmler' },
  { id: 'series', label: 'Diziler' },
  { id: 'live', label: 'Canlı TV' }
];

const QUALITY_FILTERS: Array<{ id: SearchQualityFilter; label: string }> = [
  { id: 'all', label: 'Tüm Versiyonlar' },
  { id: '4K', label: '4K UHD' },
  { id: '1080p', label: '1080p' },
  { id: 'dublaj', label: 'Türkçe Dublaj / Dual' },
  { id: 'altyazi', label: 'Altyazılı' }
];

/**
 * Isolated Global Search Bar & Results Panel.
 * Keeps keystroke state strictly local to this component and renders `childrenWhenIdle`
 * without forcing full-app re-renders on every keystroke.
 */
export const GlobalSearchPanel: React.FC<GlobalSearchPanelProps> = ({
  searchIndex,
  kidsOnly,
  hiddenCategoryIds,
  searchHistory,
  onRecordSearchHistory,
  onRemoveSearchHistoryItem,
  onClearSearchHistory,
  onPlayChannel,
  onOpenMovie,
  onOpenSeries,
  onOpenTvFinder,
  childrenWhenIdle
}) => {
  const [rawInput, setRawInput] = useState('');
  const [ isFocused, setIsFocused ] = useState(false);
  const [filterKind, setFilterKind] = useState<SearchFilterKind>('all');
  const [qualityFilter, setQualityFilter] = useState<SearchQualityFilter>('all');

  const deferredQuery = useDeferredValue(rawInput);
  const trimmed = deferredQuery.trim();

  const searchResponse = useMemo(() => {
    if (!trimmed) return null;
    return searchIndex.search(trimmed, {
      filterKind,
      qualityFilter,
      kidsOnly,
      hiddenCategoryIds,
      limit: 60
    });
  }, [searchIndex, trimmed, filterKind, qualityFilter, kidsOnly, hiddenCategoryIds]);

  const visibleHistory = useMemo(
    () =>
      searchHistory
        .filter((h) => !kidsOnly || h.isKidsSafeContext)
        .slice(0, 10),
    [searchHistory, kidsOnly]
  );

  const activateVariant = (variant: SearchVariantItem) => {
    if (rawInput.trim().length >= 2) {
      onRecordSearchHistory(rawInput.trim());
    }
    if (variant.kind === 'live') {
      onPlayChannel(variant.rawRef as LiveChannel);
    } else if (variant.kind === 'movie') {
      onOpenMovie(variant.rawRef as VodMovie);
    } else {
      onOpenSeries(variant.rawRef as SeriesItem);
    }
  };

  return (
    <div>
      <div className="nova-search">
        <Search size={19} color="var(--accent)" />
        <input
          type="search"
          aria-label="Global içerik arama"
          placeholder="Canlı TV, film veya dizi ara (Türkçe / Orijinal ad, örn: Yıldızlararası, Interstellar)..."
          value={rawInput}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setTimeout(() => setIsFocused(false), 180)}
          onChange={(e) => setRawInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && rawInput.trim().length >= 2) {
              onRecordSearchHistory(rawInput.trim());
            }
          }}
        />
        {rawInput && (
          <button
            type="button"
            className="btn-ghost"
            style={{ minHeight: 30, padding: '0 8px' }}
            onClick={() => setRawInput('')}
            aria-label="Aramayı temizle"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {/* Recent Search History Chips */}
      {!trimmed && (isFocused || visibleHistory.length > 0) && visibleHistory.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 7 }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Clock size={13} /> Son Aramalar
            </span>
            <button
              type="button"
              onClick={onClearSearchHistory}
              style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <Trash2 size={12} /> Geçmişi Temizle
            </button>
          </div>
          <div className="pill-row" style={{ marginBottom: 4 }}>
            {visibleHistory.map((entry) => (
              <div key={entry.query} className="pill" style={{ paddingRight: 8 }}>
                <button
                  type="button"
                  onClick={() => setRawInput(entry.query)}
                  style={{ fontWeight: 600 }}
                >
                  {entry.query}
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveSearchHistoryItem(entry.query)}
                  aria-label={`${entry.query} aramasını sil`}
                  style={{ color: 'var(--text-muted)', display: 'grid', placeItems: 'center' }}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {trimmed && searchResponse ? (
        <div>
          {/* Filter Rows */}
          <div className="pill-row" style={{ marginBottom: 8 }}>
            {KIND_FILTERS.map((kf) => (
              <button
                key={kf.id}
                type="button"
                className={`pill${filterKind === kf.id ? ' active' : ''}`}
                onClick={() => setFilterKind(kf.id)}
              >
                {kf.label}
              </button>
            ))}
          </div>
          <div className="pill-row">
            {QUALITY_FILTERS.map((qf) => (
              <button
                key={qf.id}
                type="button"
                className={`pill${qualityFilter === qf.id ? ' active' : ''}`}
                onClick={() => setQualityFilter(qf.id)}
              >
                {qf.label}
              </button>
            ))}
          </div>

          <div className="section-head" style={{ marginTop: 8 }}>
            <h3>
              Arama Sonuçları ({searchResponse.totalGroups} başlık
              {searchResponse.totalVariants > searchResponse.totalGroups
                ? ` · ${searchResponse.totalVariants} yayın versiyonu`
                : ''}
              )
            </h3>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              {searchResponse.elapsedMs} ms
            </span>
          </div>

          {searchResponse.results.length === 0 ? (
            <div className="panel" style={{ color: 'var(--text-secondary)' }}>
              “{rawInput}” ile eşleşen kanal, film veya dizi bulunamadı. Yazımı veya aktif filtreleri değiştirmeyi deneyin.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {searchResponse.results.map((group) => {
                const p = group.primary;
                const KindIcon =
                  group.kind === 'live' ? Tv : group.kind === 'movie' ? Film : Clapperboard;
                const kindLabel =
                  group.kind === 'live' ? 'Canlı TV' : group.kind === 'movie' ? 'Film' : 'Dizi';

                return (
                  <div key={group.groupKey} className="search-result-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 5 }}>
                          <span className="badge accent">
                            <KindIcon size={12} /> {kindLabel}
                          </span>
                          {group.matchType === 'exact' && (
                            <span className="badge" style={{ color: 'var(--success)' }}>Tam Eşleşme</span>
                          )}
                          {p.year && <span className="badge">{p.year}</span>}
                          {p.rating !== undefined && <span className="badge">IMDb {p.rating.toFixed(1)}</span>}
                          {group.variants.length > 1 && (
                            <span className="badge accent">
                              <Layers size={11} /> {group.variants.length} Versiyon
                            </span>
                          )}
                        </div>

                        <div style={{ fontWeight: 800, fontSize: '1.02rem' }}>
                          {p.title}
                          {p.originalTitle && p.originalTitle !== p.title ? (
                            <span style={{ fontWeight: 500, color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                              {' '}
                              ({p.originalTitle})
                            </span>
                          ) : null}
                        </div>

                        <div style={{ fontSize: '0.79rem', color: 'var(--text-secondary)', marginTop: 3 }}>
                          {p.categoryName} • Sağlayıcı sırası: #{p.providerOrder}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => {
                            if (rawInput.trim().length >= 2) onRecordSearchHistory(rawInput.trim());
                            onOpenTvFinder({ kind: p.kind, id: p.id });
                          }}
                        >
                          <Tv size={15} color="var(--accent)" />
                          <span>TV’de Bul</span>
                        </button>
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ minHeight: 40, padding: '0 14px' }}
                          onClick={() => activateVariant(p)}
                        >
                          <Play size={15} />
                          <span>{group.kind === 'live' ? 'İzle' : 'Detay'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Grouped Resolution / Language Versions */}
                    {group.variants.length > 1 && (
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 7,
                          paddingTop: 8,
                          borderTop: '1px solid var(--border-subtle)'
                        }}
                      >
                        {group.variants.map((v) => (
                          <div
                            key={v.id}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              padding: '4px 6px 4px 10px',
                              borderRadius: 10,
                              background: 'var(--bg-elevated)',
                              border: '1px solid var(--border-subtle)',
                              fontSize: '0.77rem'
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => activateVariant(v)}
                              style={{ fontWeight: 600, color: 'var(--text-primary)' }}
                            >
                              {v.versionBadge} · {v.categoryName}
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenTvFinder({ kind: v.kind, id: v.id })}
                              title="Bu versiyonu TV'de Bul"
                              style={{
                                padding: '2px 6px',
                                borderRadius: 6,
                                background: 'var(--accent-soft)',
                                color: 'var(--accent)',
                                fontWeight: 700,
                                fontSize: '0.7rem'
                              }}
                            >
                              TV
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        childrenWhenIdle
      )}
    </div>
  );
};
