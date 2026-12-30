import React, { useMemo } from 'react';
import {
  Bookmark,
  Clock,
  Film,
  Clapperboard,
  Play,
  Star,
  Trophy,
  Tv
} from 'lucide-react';
import type {
  CatalogData,
  LiveChannel,
  RecentItem,
  SeriesItem,
  TvFinderTarget,
  VodMovie,
  WatchlistEntry,
  WatchProgress
} from '../types/iptv';
import { getChannelEpgStatus } from '../services/epg';
import { formatVersionBadge } from '../services/searchEngine';

interface HomeViewProps {
  catalog: CatalogData;
  visibleChannels: LiveChannel[];
  visibleMovies: VodMovie[];
  visibleSeries: SeriesItem[];
  favoriteChannelIds: string[];
  watchlist: WatchlistEntry[];
  recentlyWatched: RecentItem[];
  continueWatching: WatchProgress[];
  kidsOnly: boolean;
  onPlayChannel: (channel: LiveChannel) => void;
  onOpenMovie: (movie: VodMovie) => void;
  onOpenSeries: (series: SeriesItem) => void;
  onResumeItem: (progress: WatchProgress) => void;
  onToggleWatchlist: (mediaId: string, kind: 'live' | 'movie' | 'series', isKidsSafe?: boolean) => void;
  onOpenTvFinder: (target: TvFinderTarget) => void;
  onOpenSports: () => void;
}

const HomeViewInner: React.FC<HomeViewProps> = ({
  catalog,
  visibleChannels,
  visibleMovies,
  visibleSeries,
  favoriteChannelIds,
  watchlist,
  recentlyWatched,
  continueWatching,
  kidsOnly,
  onPlayChannel,
  onOpenMovie,
  onOpenSeries,
  onResumeItem,
  onToggleWatchlist,
  onOpenTvFinder,
  onOpenSports
}) => {
  const featuredMovie = visibleMovies[0];
  const featuredChannel = visibleChannels[0];

  const orderedFavorites = useMemo(
    () =>
      favoriteChannelIds
        .map((id) => visibleChannels.find((c) => c.id === id))
        .filter((c): c is LiveChannel => Boolean(c)),
    [favoriteChannelIds, visibleChannels]
  );

  const recentMovies = useMemo(
    () =>
      [...visibleMovies]
        .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))
        .slice(0, 14),
    [visibleMovies]
  );

  const recentSeries = useMemo(
    () =>
      [...visibleSeries]
        .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))
        .slice(0, 14),
    [visibleSeries]
  );

  const resolvedWatchlist = useMemo(() => {
    return watchlist
      .filter((w) => !kidsOnly || w.isKidsSafe)
      .map((entry) => {
        if (entry.kind === 'movie') {
          const mov = visibleMovies.find((m) => m.id === entry.mediaId);
          return mov ? { kind: 'movie' as const, id: mov.id, title: mov.title, sub: mov.categoryName, rating: mov.rating, year: mov.year, accent: mov.accentColor, poster: mov.poster, ref: mov } : null;
        }
        if (entry.kind === 'series') {
          const ser = visibleSeries.find((s) => s.id === entry.mediaId);
          return ser ? { kind: 'series' as const, id: ser.id, title: ser.title, sub: ser.categoryName, rating: ser.rating, year: ser.year, accent: ser.accentColor, poster: ser.poster, ref: ser } : null;
        }
        const ch = visibleChannels.find((c) => c.id === entry.mediaId);
        return ch ? { kind: 'live' as const, id: ch.id, title: ch.name, sub: ch.categoryName, rating: undefined, year: undefined, accent: ch.accentColor, poster: ch.logo, ref: ch } : null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [watchlist, kidsOnly, visibleMovies, visibleSeries, visibleChannels]);

  const inFeaturedWatchlist = featuredMovie
    ? watchlist.some((w) => w.mediaId === featuredMovie.id)
    : false;

  return (
    <div>
      {/* Cinematic Hero Spotlight */}
      <section className="hero-card">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <span className="badge accent">SİNEMATİK VİTRİN</span>
          <span className="badge">{catalog.sourceName}</span>
          {featuredMovie?.rating !== undefined && (
            <span className="badge accent">IMDb {featuredMovie.rating.toFixed(1)}</span>
          )}
          {featuredMovie?.year !== undefined && <span className="badge">{featuredMovie.year}</span>}
          {featuredMovie && (
            <span className="badge">{formatVersionBadge(featuredMovie.versionTag)}</span>
          )}
        </div>

        <h2>{featuredMovie ? featuredMovie.title : featuredChannel?.name || 'NOVA TV 2.0'}</h2>

        {featuredMovie?.originalTitle && featuredMovie.originalTitle !== featuredMovie.title && (
          <div style={{ fontSize: '0.88rem', color: 'var(--accent)', fontWeight: 600 }}>
            {featuredMovie.originalTitle}
          </div>
        )}

        <p>
          {featuredMovie?.description ||
            'Özel tam ekran video kontrolleri, TV’de Bul asistanı, canlı EPG rehberi ve reklamsız kişisel IPTV deneyimi.'}
        </p>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
          {featuredMovie && (
            <>
              <button type="button" className="btn-primary" onClick={() => onOpenMovie(featuredMovie)}>
                <Play size={17} /> Şimdi İzle
              </button>
              <button
                type="button"
                className={`btn-ghost${inFeaturedWatchlist ? ' active' : ''}`}
                onClick={() => onToggleWatchlist(featuredMovie.id, 'movie', featuredMovie.isKidsSafe)}
              >
                <Bookmark size={16} />
                <span>{inFeaturedWatchlist ? 'İzleme Listemde' : 'İzleme Listem'}</span>
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => onOpenTvFinder({ kind: 'movie', id: featuredMovie.id })}
              >
                <Tv size={16} color="var(--accent)" />
                <span>TV’de Bul</span>
              </button>
            </>
          )}
          {featuredChannel && (
            <button type="button" className="btn-ghost" onClick={() => onPlayChannel(featuredChannel)}>
              Canlı Yayına Geç
            </button>
          )}
        </div>
      </section>

      {/* Continue Watching (Kids-filtered by parent) */}
      {continueWatching.length > 0 && (
        <>
          <div className="section-head">
            <h3>
              <Clock size={17} color="var(--accent)" /> Kaldığın Yerden Devam Et
            </h3>
          </div>
          <div className="rail">
            {continueWatching.map((item) => {
              const pct =
                item.durationSec > 0
                  ? Math.min(100, Math.round((item.positionSec / item.durationSec) * 100))
                  : 20;
              return (
                <button
                  key={item.mediaId}
                  type="button"
                  className="sport-card"
                  style={{ textAlign: 'left' }}
                  onClick={() => onResumeItem(item)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="badge accent">DEVAM ET · %{pct}</span>
                    <Clock size={14} color="var(--text-muted)" />
                  </div>
                  <strong>{item.title}</strong>
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                    {item.subtitle || `${Math.floor(item.positionSec / 60)}. dakikada kaldı`}
                  </span>
                  <div className="epg-bar">
                    <span style={{ width: `${pct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* My Watchlist */}
      {resolvedWatchlist.length > 0 && (
        <>
          <div className="section-head">
            <h3>
              <Bookmark size={17} color="var(--accent)" /> İzleme Listem
            </h3>
          </div>
          <div className="rail">
            {resolvedWatchlist.map((item) => (
              <button
                key={`${item.kind}_${item.id}`}
                type="button"
                className="poster-card rail-poster"
                onClick={() => {
                  if (item.kind === 'movie') onOpenMovie(item.ref);
                  else if (item.kind === 'series') onOpenSeries(item.ref);
                  else onPlayChannel(item.ref);
                }}
              >
                <div
                  className="poster-art"
                  style={{
                    background: `radial-gradient(circle at 80% 18%, ${item.accent || '#14E0D2'}44, transparent 56%), linear-gradient(165deg, #14283b 0%, #070d15 100%)`
                  }}
                >
                  {item.poster && <img src={item.poster} alt={item.title} loading="lazy" />}
                  <div style={{ position: 'relative', zIndex: 2, display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                    {item.rating !== undefined ? (
                      <span className="badge accent">IMDb {item.rating.toFixed(1)}</span>
                    ) : (
                      <span className="badge accent">{item.kind === 'series' ? 'Dizi' : 'Film'}</span>
                    )}
                    {item.year && <span className="badge">{item.year}</span>}
                  </div>
                  {!item.poster && <div className="poster-art-title">{item.title}</div>}
                </div>
                <div className="poster-meta">
                  <div className="poster-title">{item.title}</div>
                  <div className="poster-sub">{item.sub}</div>
                </div>
              </button>
            ))}
          </div>
        </>
      )}

      {/* Favorite Channels */}
      {orderedFavorites.length > 0 && (
        <>
          <div className="section-head">
            <h3>
              <Star size={17} color="var(--accent)" /> Favori Kanallar
            </h3>
          </div>
          <div className="channel-list">
            {orderedFavorites.map((ch) => {
              const epgStatus = getChannelEpgStatus(catalog.epg[ch.id]);
              return (
                <button key={ch.id} type="button" className="channel-card" onClick={() => onPlayChannel(ch)}>
                  <div className="channel-logo">
                    {ch.logo ? <img src={ch.logo} alt={ch.name} loading="lazy" /> : ch.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.93rem' }}>{ch.name}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {epgStatus.current?.title || ch.categoryName}
                    </div>
                    {epgStatus.current && (
                      <div className="epg-bar">
                        <span style={{ width: `${epgStatus.progressPercent}%` }} />
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Recently Added Movies */}
      {recentMovies.length > 0 && (
        <>
          <div className="section-head">
            <h3>
              <Film size={17} color="var(--accent)" /> Son Eklenen Filmler
            </h3>
          </div>
          <div className="rail">
            {recentMovies.map((mov) => (
              <button
                key={mov.id}
                type="button"
                className="poster-card rail-poster"
                onClick={() => onOpenMovie(mov)}
              >
                <div
                  className="poster-art"
                  style={{
                    background: `radial-gradient(circle at 80% 18%, ${mov.accentColor || '#14E0D2'}44, transparent 56%), linear-gradient(165deg, #14283b 0%, #070d15 100%)`
                  }}
                >
                  {mov.poster && <img src={mov.poster} alt={mov.title} loading="lazy" />}
                  <div style={{ position: 'relative', zIndex: 2, display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                    {mov.rating !== undefined ? (
                      <span className="badge accent">IMDb {mov.rating.toFixed(1)}</span>
                    ) : (
                      <span />
                    )}
                    {mov.year !== undefined && <span className="badge">{mov.year}</span>}
                  </div>
                  {!mov.poster && <div className="poster-art-title">{mov.title}</div>}
                </div>
                <div className="poster-meta">
                  <div className="poster-title">{mov.title}</div>
                  <div className="poster-sub">{formatVersionBadge(mov.versionTag)}</div>
                </div>
              </button>
            ))}
          </div>
        </>
      )}

      {/* Recently Added Series */}
      {recentSeries.length > 0 && (
        <>
          <div className="section-head">
            <h3>
              <Clapperboard size={17} color="var(--accent)" /> Son Eklenen Diziler
            </h3>
          </div>
          <div className="rail">
            {recentSeries.map((ser) => (
              <button
                key={ser.id}
                type="button"
                className="poster-card rail-poster"
                onClick={() => onOpenSeries(ser)}
              >
                <div
                  className="poster-art"
                  style={{
                    background: `radial-gradient(circle at 80% 18%, ${ser.accentColor || '#14E0D2'}44, transparent 56%), linear-gradient(165deg, #162b40 0%, #070d15 100%)`
                  }}
                >
                  {ser.poster && <img src={ser.poster} alt={ser.title} loading="lazy" />}
                  <div style={{ position: 'relative', zIndex: 2, display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                    {ser.rating !== undefined ? (
                      <span className="badge accent">IMDb {ser.rating.toFixed(1)}</span>
                    ) : (
                      <span />
                    )}
                    {ser.seasons.length > 0 && (
                      <span className="badge">{ser.seasons.length} Sezon</span>
                    )}
                  </div>
                  {!ser.poster && <div className="poster-art-title">{ser.title}</div>}
                </div>
                <div className="poster-meta">
                  <div className="poster-title">{ser.title}</div>
                  <div className="poster-sub">{ser.categoryName}</div>
                </div>
              </button>
            ))}
          </div>
        </>
      )}

      {/* Sports Center */}
      {!kidsOnly && catalog.sportMatches.length > 0 && (
        <>
          <div className="section-head">
            <h3>
              <Trophy size={17} color="var(--accent)" /> Spor Merkezi
            </h3>
            <button type="button" className="btn-ghost" style={{ minHeight: 32 }} onClick={onOpenSports}>
              Tüm Spor Kanalları
            </button>
          </div>
          <div className="rail">
            {catalog.sportMatches.map((match) => {
              const ch = visibleChannels.find((c) => c.id === match.channelId);
              return (
                <button
                  key={match.id}
                  type="button"
                  className="sport-card"
                  style={{ textAlign: 'left' }}
                  onClick={() => ch && onPlayChannel(ch)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{match.league}</span>
                    <span className={`badge ${match.status === 'LIVE' ? 'live' : ''}`}>
                      {match.status === 'LIVE' ? `CANLI ${match.minute || ''}` : match.scoreOrTime}
                    </span>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>
                    {match.homeTeam} — {match.awayTeam}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem' }}>
                    <span style={{ color: 'var(--accent)', fontWeight: 700 }}>{match.scoreOrTime}</span>
                    <span style={{ color: 'var(--text-secondary)' }}>{match.channelName}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Recently Watched */}
      {recentlyWatched.length > 0 && (
        <>
          <div className="section-head">
            <h3>Son İzlenenler</h3>
          </div>
          <div className="rail">
            {recentlyWatched.slice(0, 10).map((item) => (
              <div key={`${item.mediaId}_${item.watchedAt}`} className="sport-card" style={{ minWidth: 205 }}>
                <span className="badge">
                  {item.kind === 'live' ? 'Canlı TV' : item.kind === 'movie' ? 'Film' : 'Dizi'}
                </span>
                <strong>{item.title}</strong>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>{item.subtitle}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export const HomeView = React.memo(HomeViewInner);
