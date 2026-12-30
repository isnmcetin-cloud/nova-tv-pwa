import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { CategoryItem, VodMovie, WatchlistEntry, WatchProgress } from '../types/iptv';
import { formatVersionBadge, normalizeTr } from '../services/searchEngine';
import { VirtualGrid } from './VirtualGrid';

interface MoviesViewProps {
  categories: CategoryItem[];
  movies: VodMovie[];
  favoriteVodIds: string[];
  watchlist: WatchlistEntry[];
  continueWatching: Record<string, WatchProgress>;
  onSelectMovie: (movie: VodMovie) => void;
}

const MoviesViewInner: React.FC<MoviesViewProps> = ({
  categories,
  movies,
  favoriteVodIds,
  watchlist,
  continueWatching,
  onSelectMovie
}) => {
  const [selectedCat, setSelectedCat] = useState('all');
  const [query, setQuery] = useState('');

  const favSet = useMemo(() => new Set(favoriteVodIds), [favoriteVodIds]);
  const wlSet = useMemo(() => new Set(watchlist.map((w) => w.mediaId)), [watchlist]);

  const filtered = useMemo(() => {
    const qNorm = normalizeTr(query);
    if (selectedCat === 'all' && !qNorm) return movies;
    return movies.filter((m) => {
      if (selectedCat === 'favorites' && !favSet.has(m.id)) return false;
      if (selectedCat === 'watchlist' && !wlSet.has(m.id)) return false;
      if (
        selectedCat !== 'all' &&
        selectedCat !== 'favorites' &&
        selectedCat !== 'watchlist' &&
        m.categoryId !== selectedCat
      ) {
        return false;
      }
      if (
        qNorm &&
        !normalizeTr(m.title).includes(qNorm) &&
        !normalizeTr(m.originalTitle).includes(qNorm) &&
        !normalizeTr(m.providerName).includes(qNorm)
      ) {
        return false;
      }
      return true;
    });
  }, [movies, selectedCat, favSet, wlSet, query]);

  return (
    <div>
      <div className="nova-search">
        <Search size={18} color="var(--text-muted)" />
        <input
          type="search"
          placeholder="Bu kategoride film filtrele (Türkçe veya Orijinal ad)..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="pill-row">
        <button type="button" className={`pill${selectedCat === 'all' ? ' active' : ''}`} onClick={() => setSelectedCat('all')}>
          Tümü ({movies.length})
        </button>
        <button type="button" className={`pill${selectedCat === 'watchlist' ? ' active' : ''}`} onClick={() => setSelectedCat('watchlist')}>
          İzleme Listem
        </button>
        <button type="button" className={`pill${selectedCat === 'favorites' ? ' active' : ''}`} onClick={() => setSelectedCat('favorites')}>
          Favoriler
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
        getKey={(mov) => mov.id}
        emptyMessage="Bu filtreyle eşleşen film bulunamadı."
        renderItem={(mov, _idx, fixedHeight) => {
          const prog = continueWatching[mov.id];
          return (
            <button
              type="button"
              className="poster-card"
              style={{ height: fixedHeight }}
              onClick={() => onSelectMovie(mov)}
            >
              <div
                className="poster-art"
                style={{
                  flex: 1,
                  aspectRatio: 'auto',
                  minHeight: 0,
                  background: `radial-gradient(circle at 80% 18%, ${mov.accentColor || '#14E0D2'}44, transparent 55%), linear-gradient(160deg, #132537 0%, #070C14 100%)`
                }}
              >
                {mov.poster && <img src={mov.poster} alt={mov.title} loading="lazy" />}
                <div style={{ position: 'relative', zIndex: 2, display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                  {mov.rating !== undefined && mov.rating > 0 ? (
                    <span className="badge accent">IMDb {mov.rating.toFixed(1)}</span>
                  ) : (
                    <span />
                  )}
                  {mov.year !== undefined && <span className="badge">{mov.year}</span>}
                </div>
                {!mov.poster && <div className="poster-art-title">{mov.title}</div>}
              </div>
              <div className="poster-meta" style={{ height: 66, flexShrink: 0 }}>
                <div className="poster-title">{mov.title}</div>
                <div className="poster-sub">
                  {formatVersionBadge(mov.versionTag)}
                  {mov.durationMin ? ` • ${mov.durationMin} dk` : ''}
                </div>
                {prog && prog.durationSec > 0 && (
                  <div className="epg-bar">
                    <span style={{ width: `${Math.min(100, Math.round((prog.positionSec / prog.durationSec) * 100))}%` }} />
                  </div>
                )}
              </div>
            </button>
          );
        }}
      />
    </div>
  );
};

export const MoviesView = React.memo(MoviesViewInner);
