import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { CategoryItem, SeriesItem, WatchlistEntry } from '../types/iptv';
import { normalizeTr } from '../services/searchEngine';
import { VirtualGrid } from './VirtualGrid';

interface SeriesViewProps {
  categories: CategoryItem[];
  series: SeriesItem[];
  watchlist: WatchlistEntry[];
  onSelectSeries: (item: SeriesItem) => void;
}

const SeriesViewInner: React.FC<SeriesViewProps> = ({
  categories,
  series,
  watchlist,
  onSelectSeries
}) => {
  const [selectedCat, setSelectedCat] = useState('all');
  const [query, setQuery] = useState('');

  const wlSet = useMemo(() => new Set(watchlist.map((w) => w.mediaId)), [watchlist]);

  const filtered = useMemo(() => {
    const qNorm = normalizeTr(query);
    if (selectedCat === 'all' && !qNorm) return series;
    return series.filter((s) => {
      if (selectedCat === 'watchlist' && !wlSet.has(s.id)) return false;
      if (selectedCat !== 'all' && selectedCat !== 'watchlist' && s.categoryId !== selectedCat) return false;
      if (
        qNorm &&
        !normalizeTr(s.title).includes(qNorm) &&
        !normalizeTr(s.originalTitle).includes(qNorm)
      ) {
        return false;
      }
      return true;
    });
  }, [series, selectedCat, wlSet, query]);

  return (
    <div>
      <div className="nova-search">
        <Search size={18} color="var(--text-muted)" />
        <input
          type="search"
          placeholder="Dizi filtrele (Türkçe veya Orijinal ad)..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="pill-row">
        <button type="button" className={`pill${selectedCat === 'all' ? ' active' : ''}`} onClick={() => setSelectedCat('all')}>
          Tümü ({series.length})
        </button>
        <button type="button" className={`pill${selectedCat === 'watchlist' ? ' active' : ''}`} onClick={() => setSelectedCat('watchlist')}>
          İzleme Listem
        </button>
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            className={`pill${selectedCat === cat.id ? ' active' : ''}`}
            onClick={() => setSelectedCat(cat.id)}
          >
            {cat.name}
          </button>
        ))}
      </div>

      <VirtualGrid
        items={filtered}
        mode="poster"
        getKey={(item) => item.id}
        emptyMessage="Bu filtreyle eşleşen dizi bulunamadı."
        renderItem={(item, _idx, fixedHeight) => (
          <button
            type="button"
            className="poster-card"
            style={{ height: fixedHeight }}
            onClick={() => onSelectSeries(item)}
          >
            <div
              className="poster-art"
              style={{
                flex: 1,
                aspectRatio: 'auto',
                minHeight: 0,
                background: `radial-gradient(circle at 80% 18%, ${item.accentColor || '#14E0D2'}44, transparent 55%), linear-gradient(160deg, #162839 0%, #070C14 100%)`
              }}
            >
              {item.poster && <img src={item.poster} alt={item.title} loading="lazy" />}
              <div style={{ position: 'relative', zIndex: 2, display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                {item.rating !== undefined && item.rating > 0 ? (
                  <span className="badge accent">IMDb {item.rating.toFixed(1)}</span>
                ) : (
                  <span />
                )}
                {item.seasons.length > 0 && <span className="badge">{item.seasons.length} Sezon</span>}
              </div>
              {!item.poster && <div className="poster-art-title">{item.title}</div>}
            </div>
            <div className="poster-meta" style={{ height: 66, flexShrink: 0 }}>
              <div className="poster-title">{item.title}</div>
              <div className="poster-sub">
                {item.categoryName}
                {item.year ? ` • ${item.year}` : ''}
              </div>
            </div>
          </button>
        )}
      />
    </div>
  );
};

export const SeriesView = React.memo(SeriesViewInner);
