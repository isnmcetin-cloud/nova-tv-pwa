import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  FolderOpen,
  Info,
  Layers,
  MapPin,
  Play,
  Tv,
  X
} from 'lucide-react';
import type {
  CatalogData,
  TvFinderSortMode,
  TvFinderTarget
} from '../types/iptv';
import { buildTvFinderResult } from '../services/tvFinder';

interface TvFinderModalProps {
  catalog: CatalogData;
  initialTarget: TvFinderTarget;
  onClose: () => void;
  onPlayTarget: (target: TvFinderTarget) => void;
}

const KIND_ROOT_LABELS: Record<'live' | 'movie' | 'series', string> = {
  live: 'Canlı TV',
  movie: 'Filmler',
  series: 'Diziler'
};

export const TvFinderModal: React.FC<TvFinderModalProps> = ({
  catalog,
  initialTarget,
  onClose,
  onPlayTarget
}) => {
  const [activeTarget, setActiveTarget] = useState<TvFinderTarget>(initialTarget);
  const [sortMode, setSortMode] = useState<TvFinderSortMode>('provider');
  const [overrideCategoryId, setOverrideCategoryId] = useState<string | undefined>(undefined);

  const result = useMemo(
    () =>
      buildTvFinderResult(catalog, activeTarget, {
        sortMode,
        overrideCategoryId
      }),
    [catalog, activeTarget, sortMode, overrideCategoryId]
  );

  if (!result) return null;

  const { primaryPlacement } = result;
  const sortLabel =
    sortMode === 'provider'
      ? 'Sağlayıcı sırası'
      : sortMode === 'alpha'
        ? 'Alfabetik sıra (A-Z)'
        : 'Eklenme tarihi sırası';

  return (
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-label="TV'de Bul">
      <div className="sheet-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
              <span className="badge accent">
                <Tv size={12} /> TV’de Bul · MK IPTV Yardımcı
              </span>
              <span className="badge">{result.versionBadge}</span>
            </div>
            <h2 style={{ margin: '0 0 4px', fontSize: '1.3rem' }}>
              {result.cleanTitle}
              {result.year ? ` (${result.year})` : ''}
            </h2>
            {result.originalTitle && result.originalTitle !== result.cleanTitle && (
              <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
                Orijinal Ad: {result.originalTitle}
              </div>
            )}
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              Sağlayıcıdaki Orijinal Ad: <strong style={{ color: 'var(--text-primary)' }}>{result.providerName}</strong>
            </div>
          </div>

          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Kapat">
            <X size={18} />
          </button>
        </div>

        {/* Sort Mode Switcher */}
        <div style={{ marginTop: 16 }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: 7, display: 'flex', alignItems: 'center', gap: 6 }}>
            <ArrowUpDown size={14} color="var(--accent)" />
            <span>Televizyondaki Sıralama Düzenini Seçin</span>
          </div>
          <div className="pill-row" style={{ marginBottom: 10 }}>
            <button
              type="button"
              className={`pill${sortMode === 'provider' ? ' active' : ''}`}
              onClick={() => setSortMode('provider')}
            >
              Sağlayıcı Sırası
            </button>
            <button
              type="button"
              className={`pill${sortMode === 'alpha' ? ' active' : ''}`}
              onClick={() => setSortMode('alpha')}
            >
              Alfabetik (A-Z)
            </button>
            <button
              type="button"
              className={`pill${sortMode === 'added' ? ' active' : ''}`}
              onClick={() => setSortMode('added')}
            >
              Eklenme Tarihi
            </button>
          </div>
        </div>

        {/* Primary Placement Card */}
        <div
          style={{
            padding: '14px 16px',
            borderRadius: 16,
            background: 'rgba(20, 224, 210, 0.08)',
            border: '1px solid var(--border-strong)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.9rem', fontWeight: 700 }}>
            <FolderOpen size={16} color="var(--accent)" />
            <span>
              {KIND_ROOT_LABELS[result.kind]} → {primaryPlacement.categoryName}
            </span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            <span>
              Kategori No: <strong style={{ color: 'var(--text-primary)' }}>#{primaryPlacement.categoryOrder}</strong>
              {primaryPlacement.providerCategoryId ? ` (ID: ${primaryPlacement.providerCategoryId})` : ''}
            </span>
            <span>•</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <MapPin size={14} color="var(--accent)" />
              {sortLabel}:{' '}
              <strong style={{ color: 'var(--accent)', fontSize: '0.96rem' }}>
                {primaryPlacement.position} / {primaryPlacement.totalInCategory}
              </strong>
            </span>
          </div>
          {sortMode === 'added' && !primaryPlacement.hasCompleteTimestamps && (
            <div style={{ fontSize: '0.76rem', color: 'var(--warning)' }}>
              Bu kategorideki bazı içerikler için sağlayıcı eklenme tarihi göndermemiş; tarihi olmayanlar sağlayıcı sırasıyla listelenir.
            </div>
          )}
        </div>

        {/* Neighbors: 3 Previous + Target + 3 Next */}
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>
            Komşu İçerikler (Önceki 3 ve Sonraki 3)
          </div>
          <div className="tv-neighbor-list">
            {primaryPlacement.neighbors.map((nb) => (
              <div
                key={`${nb.position}_${nb.id}`}
                className={`tv-neighbor-row${nb.isTarget ? ' target' : ''}`}
              >
                <span className="tv-neighbor-pos">{nb.position}.</span>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {nb.providerName}
                </span>
                {nb.isTarget && <span className="badge accent">Hedef</span>}
              </div>
            ))}
          </div>
        </div>

        {/* Other Categories if present */}
        {result.otherCategories.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 8 }}>
              Bulunduğu Diğer Kategoriler ({result.otherCategories.length})
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {result.otherCategories.map((oc) => (
                <button
                  key={oc.categoryId}
                  type="button"
                  className="btn-ghost"
                  onClick={() => setOverrideCategoryId(oc.categoryId)}
                >
                  <FolderOpen size={14} />
                  <span>
                    {oc.categoryName} ({oc.position} / {oc.totalInCategory})
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Different Broadcast Versions if > 1 */}
        {result.versions.length > 1 && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Layers size={14} color="var(--accent)" />
              <span>Farklı Yayın Versiyonları ({result.versions.length})</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {result.versions.map((ver) => {
                const isCurrent = ver.id === result.targetId;
                return (
                  <button
                    key={ver.id}
                    type="button"
                    className={`btn-ghost${isCurrent ? ' active' : ''}`}
                    style={{ justifyContent: 'space-between', textAlign: 'left', padding: '8px 12px' }}
                    onClick={() => {
                      setActiveTarget({ kind: ver.kind, id: ver.id });
                      setOverrideCategoryId(undefined);
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ver.providerName}
                    </span>
                    <span className="badge accent" style={{ flexShrink: 0 }}>
                      {ver.versionBadge} · {ver.categoryName}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Honest MK IPTV Verification Note */}
        <div
          style={{
            marginTop: 16,
            padding: '11px 13px',
            borderRadius: 12,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            gap: 10,
            alignItems: 'flex-start',
            fontSize: '0.77rem',
            color: 'var(--text-secondary)',
            lineHeight: 1.45
          }}
        >
          <Info size={16} color="var(--accent)" style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            Sıra numarası sağlayıcının ham liste düzenine ve seçtiğiniz sıralama moduna göre hesaplanır. Samsung TV’deki MK IPTV uygulamasının aktif sıralama veya gizli kategori ayarları doğrulanmadan kesin sıra eşleşmesi garanti edilemez; doğrulamak için komşu 3 içeriği referans alın.
          </span>
        </div>

        <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              onPlayTarget(activeTarget);
              onClose();
            }}
          >
            <Play size={16} /> Bu Versiyonu Telefonda Oynat
          </button>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Kapat
          </button>
        </div>
      </div>
    </div>
  );
};
