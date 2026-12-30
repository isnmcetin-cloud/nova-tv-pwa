import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Play,
  RotateCcw,
  Star,
  Tv,
  X
} from 'lucide-react';
import type {
  SeriesEpisode,
  SeriesItem,
  TvFinderTarget,
  VodMovie,
  WatchProgress
} from '../types/iptv';
import { formatVersionBadge } from '../services/searchEngine';

interface MovieDetailSheetProps {
  movie: VodMovie;
  isFavorite: boolean;
  inWatchlist: boolean;
  progress?: WatchProgress;
  loadingInfo?: boolean;
  onClose: () => void;
  onPlay: (movie: VodMovie, startSec?: number) => void;
  onToggleFavorite: (id: string) => void;
  onToggleWatchlist: (id: string, isKidsSafe?: boolean) => void;
  onOpenTvFinder: (target: TvFinderTarget) => void;
}

export const MovieDetailSheet: React.FC<MovieDetailSheetProps> = ({
  movie,
  isFavorite,
  inWatchlist,
  progress,
  loadingInfo,
  onClose,
  onPlay,
  onToggleFavorite,
  onToggleWatchlist,
  onOpenTvFinder
}) => {
  const versionLabel = formatVersionBadge(movie.versionTag);
  const resumeSec = progress && progress.positionSec > 10 ? progress.positionSec : undefined;

  return (
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-label={movie.title}>
      <div className="sheet-card" onClick={(e) => e.stopPropagation()}>
        {movie.backdrop && (
          <div
            style={{
              height: 170,
              borderRadius: 16,
              marginBottom: 16,
              overflow: 'hidden',
              position: 'relative',
              background: '#09111b'
            }}
          >
            <img
              src={movie.backdrop}
              alt={movie.title}
              style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.85 }}
            />
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginBottom: 8 }}>
              {movie.rating !== undefined && movie.rating > 0 && (
                <span className="badge accent">IMDb {movie.rating.toFixed(1)}</span>
              )}
              {movie.year !== undefined && <span className="badge">{movie.year}</span>}
              {movie.durationMin !== undefined && movie.durationMin > 0 && (
                <span className="badge">{movie.durationMin} dk</span>
              )}
              <span className="badge">{versionLabel}</span>
            </div>
            <h2 style={{ margin: '0 0 4px' }}>{movie.title}</h2>
            {movie.originalTitle && movie.originalTitle !== movie.title && (
              <div style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                Orijinal Ad: {movie.originalTitle}
              </div>
            )}
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Kapat">
            <X size={18} />
          </button>
        </div>

        {loadingInfo && (
          <p style={{ fontSize: '0.82rem', color: 'var(--accent)', margin: '10px 0' }}>
            Sağlayıcıdan film detayları (get_vod_info) alınıyor...
          </p>
        )}

        {movie.description ? (
          <p style={{ color: 'var(--text-secondary)', lineHeight: 1.6, margin: '12px 0' }}>
            {movie.description}
          </p>
        ) : (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', margin: '12px 0' }}>
            Sağlayıcı bu içerik için Türkçe açıklama metni sunmamış.
          </p>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.83rem', color: 'var(--text-secondary)' }}>
          <div>Kategori: <strong style={{ color: 'var(--text-primary)' }}>{movie.categoryName}</strong> (Sıra #{movie.providerOrder})</div>
          {movie.genres && movie.genres.length > 0 && (
            <div>Tür: {movie.genres.join(', ')}</div>
          )}
          {movie.director && (
            <div>Yönetmen: <strong style={{ color: 'var(--text-primary)' }}>{movie.director}</strong></div>
          )}
          {movie.cast && movie.cast.length > 0 && (
            <div>Oyuncular: {movie.cast.join(', ')}</div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap', marginTop: 18 }}>
          {resumeSec ? (
            <>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  onPlay(movie, resumeSec);
                  onClose();
                }}
              >
                <Play size={17} />
                <span>
                  Devam Et ({Math.floor(resumeSec / 60)}:{String(Math.floor(resumeSec % 60)).padStart(2, '0')})
                </span>
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  onPlay(movie, 0);
                  onClose();
                }}
              >
                <RotateCcw size={15} /> Baştan İzle
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                onPlay(movie, 0);
                onClose();
              }}
            >
              <Play size={17} /> Filmi Başlat
            </button>
          )}

          <button
            type="button"
            className={`btn-ghost${inWatchlist ? ' active' : ''}`}
            onClick={() => onToggleWatchlist(movie.id, movie.isKidsSafe)}
          >
            {inWatchlist ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
            <span>{inWatchlist ? 'İzleme Listemde' : 'İzleme Listeme Ekle'}</span>
          </button>

          <button
            type="button"
            className={`btn-ghost${isFavorite ? ' active' : ''}`}
            onClick={() => onToggleFavorite(movie.id)}
          >
            <Star size={16} fill={isFavorite ? 'var(--accent)' : 'none'} />
            <span>{isFavorite ? 'Favorilerde' : 'Favori'}</span>
          </button>

          <button
            type="button"
            className="btn-ghost"
            onClick={() => onOpenTvFinder({ kind: 'movie', id: movie.id })}
          >
            <Tv size={16} color="var(--accent)" />
            <span>TV’de Bul</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface SeriesDetailSheetProps {
  series: SeriesItem;
  inWatchlist: boolean;
  continueWatching: Record<string, WatchProgress>;
  loadingSeasons: boolean;
  onClose: () => void;
  onPlayEpisode: (series: SeriesItem, episode: SeriesEpisode, startSec?: number) => void;
  onToggleWatchlist: (id: string, isKidsSafe?: boolean) => void;
  onOpenTvFinder: (target: TvFinderTarget) => void;
}

export const SeriesDetailSheet: React.FC<SeriesDetailSheetProps> = ({
  series,
  inWatchlist,
  continueWatching,
  loadingSeasons,
  onClose,
  onPlayEpisode,
  onToggleWatchlist,
  onOpenTvFinder
}) => {
  const [activeSeasonNum, setActiveSeasonNum] = useState<number>(
    series.seasons[0]?.seasonNumber ?? 1
  );

  useEffect(() => {
    if (series.seasons.length > 0 && !series.seasons.some((s) => s.seasonNumber === activeSeasonNum)) {
      setActiveSeasonNum(series.seasons[0].seasonNumber);
    }
  }, [series.seasons, activeSeasonNum]);

  const currentSeason =
    series.seasons.find((s) => s.seasonNumber === activeSeasonNum) || series.seasons[0];

  return (
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-label={series.title}>
      <div className="sheet-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginBottom: 8 }}>
              {series.rating !== undefined && series.rating > 0 && (
                <span className="badge accent">IMDb {series.rating.toFixed(1)}</span>
              )}
              {series.year !== undefined && <span className="badge">{series.year}</span>}
              {series.seasons.length > 0 && (
                <span className="badge">{series.seasons.length} Sezon</span>
              )}
            </div>
            <h2 style={{ margin: '0 0 4px' }}>{series.title}</h2>
            {series.originalTitle && series.originalTitle !== series.title && (
              <div style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                Orijinal Ad: {series.originalTitle}
              </div>
            )}
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Kapat">
            <X size={18} />
          </button>
        </div>

        {series.description ? (
          <p style={{ color: 'var(--text-secondary)', lineHeight: 1.55, margin: '10px 0' }}>
            {series.description}
          </p>
        ) : null}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: 12 }}>
          {series.director && <div>Yönetmen: <strong style={{ color: 'var(--text-primary)' }}>{series.director}</strong></div>}
          {series.cast && series.cast.length > 0 && <div>Oyuncular: {series.cast.join(', ')}</div>}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          <button
            type="button"
            className={`btn-ghost${inWatchlist ? ' active' : ''}`}
            onClick={() => onToggleWatchlist(series.id, series.isKidsSafe)}
          >
            {inWatchlist ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
            <span>{inWatchlist ? 'İzleme Listemde' : 'İzleme Listeme Ekle'}</span>
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => onOpenTvFinder({ kind: 'series', id: series.id })}
          >
            <Tv size={16} color="var(--accent)" />
            <span>TV’de Bul</span>
          </button>
        </div>

        {loadingSeasons ? (
          <div className="panel">Sezon ve bölümler sağlayıcıdan (get_series_info) yükleniyor...</div>
        ) : series.seasons.length === 0 ? (
          <div className="panel" style={{ color: 'var(--text-secondary)' }}>
            Bu dizi için sağlayıcıda henüz bölüm listesi bulunmuyor.
          </div>
        ) : (
          <>
            <div className="pill-row">
              {series.seasons.map((season) => (
                <button
                  key={season.seasonNumber}
                  type="button"
                  className={`pill${(currentSeason?.seasonNumber ?? 1) === season.seasonNumber ? ' active' : ''}`}
                  onClick={() => setActiveSeasonNum(season.seasonNumber)}
                >
                  {season.title} ({season.episodes.length})
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(currentSeason?.episodes ?? []).map((ep) => {
                const prog = continueWatching[ep.id];
                const pct =
                  prog && prog.durationSec > 0
                    ? Math.min(100, Math.round((prog.positionSec / prog.durationSec) * 100))
                    : 0;
                return (
                  <button
                    key={ep.id}
                    type="button"
                    className="channel-card"
                    onClick={() => {
                      onPlayEpisode(series, ep, prog?.positionSec);
                      onClose();
                    }}
                  >
                    <div className="channel-logo" style={{ width: 44, height: 44, fontSize: '0.82rem' }}>
                      B{ep.episodeNum}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                        {ep.episodeNum}. {ep.title}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                        {ep.description || `${ep.seasonNum}. Sezon ${ep.episodeNum}. Bölüm`}
                        {ep.durationMin ? ` • ${ep.durationMin} dk` : ''}
                      </div>
                      {pct > 0 && (
                        <div className="epg-bar">
                          <span style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </div>
                    <Play size={17} color="var(--accent)" />
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
