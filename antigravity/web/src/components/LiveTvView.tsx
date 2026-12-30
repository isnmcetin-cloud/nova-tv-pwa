import React, { useMemo, useState } from 'react';
import { CalendarClock, Search, Star, Trophy, Tv } from 'lucide-react';
import type { CategoryItem, EpgProgram, LiveChannel, TvFinderTarget } from '../types/iptv';
import { formatTimeHM, getChannelEpgStatus } from '../services/epg';
import { normalizeTr } from '../services/searchEngine';
import { VirtualGrid } from './VirtualGrid';

interface LiveTvViewProps {
  categories: CategoryItem[];
  channels: LiveChannel[];
  epg: Record<string, EpgProgram[]>;
  favoriteChannelIds: string[];
  initialFilter?: 'all' | 'sports';
  onToggleFavorite: (channelId: string) => void;
  onPlayChannel: (channel: LiveChannel) => void;
  onOpenTvFinder: (target: TvFinderTarget) => void;
}

const LiveTvViewInner: React.FC<LiveTvViewProps> = ({
  categories,
  channels,
  epg,
  favoriteChannelIds,
  initialFilter = 'all',
  onToggleFavorite,
  onPlayChannel,
  onOpenTvFinder
}) => {
  const [selectedCat, setSelectedCat] = useState<string>(
    initialFilter === 'sports' ? 'sports' : 'all'
  );
  const [query, setQuery] = useState('');
  const [showEpgGuide, setShowEpgGuide] = useState(false);

  const favSet = useMemo(() => new Set(favoriteChannelIds), [favoriteChannelIds]);
  const favCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < channels.length; i++) {
      if (favSet.has(channels[i].id)) count++;
    }
    return count;
  }, [channels, favSet]);

  const filtered = useMemo(() => {
    const qNorm = normalizeTr(query);
    if (selectedCat === 'all' && !qNorm) return channels;
    return channels.filter((ch) => {
      if (selectedCat === 'favorites' && !favSet.has(ch.id)) return false;
      if (selectedCat === 'sports' && !ch.isSports) return false;
      if (
        selectedCat !== 'all' &&
        selectedCat !== 'favorites' &&
        selectedCat !== 'sports' &&
        ch.categoryId !== selectedCat
      ) {
        return false;
      }
      if (
        qNorm &&
        !normalizeTr(ch.name).includes(qNorm) &&
        !normalizeTr(ch.categoryName).includes(qNorm)
      ) {
        return false;
      }
      return true;
    });
  }, [channels, selectedCat, favSet, query]);

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14 }}>
        <div className="nova-search" style={{ flex: 1, marginBottom: 0 }}>
          <Search size={18} color="var(--text-muted)" />
          <input
            type="search"
            placeholder="Canlı kanal veya kategori filtrele..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <button
          type="button"
          className={`btn-ghost${showEpgGuide ? ' active' : ''}`}
          style={{ height: 48 }}
          onClick={() => setShowEpgGuide((v) => !v)}
        >
          <CalendarClock size={17} />
          <span>EPG</span>
        </button>
      </div>

      <div className="pill-row">
        <button
          type="button"
          className={`pill${selectedCat === 'all' ? ' active' : ''}`}
          onClick={() => setSelectedCat('all')}
        >
          Tümü ({channels.length})
        </button>
        <button
          type="button"
          className={`pill${selectedCat === 'favorites' ? ' active' : ''}`}
          onClick={() => setSelectedCat('favorites')}
        >
          Favoriler ({favCount})
        </button>
        <button
          type="button"
          className={`pill${selectedCat === 'sports' ? ' active' : ''}`}
          onClick={() => setSelectedCat('sports')}
        >
          <Trophy size={13} />
          <span>Spor Merkezi</span>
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

      {showEpgGuide ? (
        <VirtualGrid
          items={filtered}
          mode="epg"
          getKey={(ch) => ch.id}
          emptyMessage="Bu filtreyle eşleşen kanal bulunamadı."
          renderItem={(ch, _idx, fixedHeight) => {
            const programs = epg[ch.id] || [];
            return (
              <div className="panel" style={{ marginBottom: 0, height: fixedHeight, overflow: 'hidden' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <div className="channel-logo" style={{ width: 38, height: 38, fontSize: '0.78rem' }}>
                      {ch.logo ? <img src={ch.logo} alt={ch.name} loading="lazy" /> : ch.name.slice(0, 2).toUpperCase()}
                    </div>
                    <strong style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ch.name}</strong>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ minHeight: 34, padding: '0 10px', fontSize: '0.78rem' }}
                      onClick={() => onOpenTvFinder({ kind: 'live', id: ch.id })}
                    >
                      <Tv size={14} color="var(--accent)" /> TV’de Bul
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ minHeight: 34, padding: '0 12px', fontSize: '0.8rem' }}
                      onClick={() => onPlayChannel(ch)}
                    >
                      İzle
                    </button>
                  </div>
                </div>
                <div className="rail">
                  {programs.length === 0 ? (
                    <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                      Bu kanal için EPG yayın akışı verisi bulunmuyor.
                    </span>
                  ) : (
                    programs.map((p) => {
                      const now = Date.now();
                      const isNow = now >= p.start && now < p.end;
                      return (
                        <div
                          key={p.id}
                          style={{
                            minWidth: 210,
                            padding: '8px 12px',
                            borderRadius: 12,
                            background: isNow ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                            border: `1px solid ${isNow ? 'var(--border-strong)' : 'var(--border-subtle)'}`
                          }}
                        >
                          <div style={{ fontSize: '0.74rem', color: isNow ? 'var(--accent)' : 'var(--text-secondary)' }}>
                            {formatTimeHM(p.start)} – {formatTimeHM(p.end)} {isNow ? '• ŞİMDİ' : ''}
                          </div>
                          <div style={{ fontWeight: 700, fontSize: '0.85rem', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {p.title}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          }}
        />
      ) : (
        <VirtualGrid
          items={filtered}
          mode="channel"
          getKey={(ch) => ch.id}
          emptyMessage="Bu filtreyle eşleşen kanal bulunamadı."
          renderItem={(ch, _idx, fixedHeight) => {
            const isFav = favSet.has(ch.id);
            const epgStatus = getChannelEpgStatus(epg[ch.id]);
            return (
              <div className="channel-card" style={{ height: fixedHeight }}>
                <button
                  type="button"
                  onClick={() => onPlayChannel(ch)}
                  style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0, textAlign: 'left' }}
                >
                  <div className="channel-logo">
                    {ch.logo ? <img src={ch.logo} alt={ch.name} loading="lazy" /> : ch.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <strong style={{ fontSize: '0.93rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {ch.name}
                      </strong>
                      {ch.qualityHint && <span className="badge accent">{ch.qualityHint}</span>}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {epgStatus.current ? `${epgStatus.current.title} • ${epgStatus.remainingMin} dk kaldı` : ch.categoryName}
                    </div>
                    {epgStatus.current && (
                      <div className="epg-bar">
                        <span style={{ width: `${epgStatus.progressPercent}%` }} />
                      </div>
                    )}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenTvFinder({ kind: 'live', id: ch.id })}
                  title="TV'de Bul"
                  style={{ padding: 6, color: 'var(--text-secondary)' }}
                >
                  <Tv size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => onToggleFavorite(ch.id)}
                  aria-label={isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                  style={{ padding: 6, color: isFav ? 'var(--accent)' : 'var(--text-muted)' }}
                >
                  <Star size={18} fill={isFav ? 'var(--accent)' : 'none'} />
                </button>
              </div>
            );
          }}
        />
      )}
    </div>
  );
};

export const LiveTvView = React.memo(LiveTvViewInner);
