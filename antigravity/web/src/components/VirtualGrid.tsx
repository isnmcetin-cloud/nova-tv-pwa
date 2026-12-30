import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  computeVirtualGridMetrics,
  type GridGeometry,
  type VirtualGridMode
} from '../services/virtualGridMath';

export { computeVirtualGridMetrics, type GridGeometry, type VirtualGridMode };

interface VirtualGridProps<T> {
  items: readonly T[];
  mode: VirtualGridMode;
  overscanRows?: number;
  getKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number, fixedHeightPx: number) => React.ReactNode;
  emptyMessage?: string;
}

export function VirtualGrid<T>({
  items,
  mode,
  overscanRows = 4,
  getKey,
  renderItem,
  emptyMessage = 'Eşleşen içerik bulunamadı.'
}: VirtualGridProps<T>): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const readGeometry = useCallback((): GridGeometry => {
    const el = hostRef.current;
    const scrollY = typeof window !== 'undefined' ? window.scrollY || window.pageYOffset || 0 : 0;
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight || 932 : 932;
    if (!el) {
      return { width: 398, top: 0, viewportHeight, scrollY };
    }
    const rect = el.getBoundingClientRect();
    return {
      width: rect.width || el.clientWidth || 398,
      top: rect.top + scrollY,
      viewportHeight,
      scrollY
    };
  }, []);

  const [geom, setGeom] = useState<GridGeometry>(() => ({
    width: 398,
    top: 0,
    viewportHeight: typeof window !== 'undefined' ? window.innerHeight || 932 : 932,
    scrollY: typeof window !== 'undefined' ? window.scrollY || 0 : 0
  }));

  const scheduleMeasure = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const next = readGeometry();
      setGeom((prev) => {
        if (
          Math.abs(prev.width - next.width) < 1 &&
          Math.abs(prev.top - next.top) < 2 &&
          Math.abs(prev.scrollY - next.scrollY) < 16 &&
          Math.abs(prev.viewportHeight - next.viewportHeight) < 2
        ) {
          return prev;
        }
        return next;
      });
    });
  }, [readGeometry]);

  const useIsoLayout = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

  useIsoLayout(() => {
    setGeom(readGeometry());
  }, [items.length, mode, readGeometry]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onScrollOrResize = () => scheduleMeasure();
    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && hostRef.current) {
      ro = new ResizeObserver(() => scheduleMeasure());
      ro.observe(hostRef.current);
    }

    return () => {
      window.removeEventListener('scroll', onScrollOrResize);
      window.removeEventListener('resize', onScrollOrResize);
      ro?.disconnect();
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [scheduleMeasure]);

  if (items.length === 0) {
    return (
      <div className="panel" style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '24px 16px' }}>
        {emptyMessage}
      </div>
    );
  }

  const metrics = computeVirtualGridMetrics(items.length, mode, geom, overscanRows);
  const visibleSlice = items.slice(metrics.startIndex, metrics.endIndex);

  return (
    <div
      ref={hostRef}
      data-virtual-grid={mode}
      data-total-items={items.length}
      data-rendered-items={visibleSlice.length}
      style={{
        position: 'relative',
        width: '100%',
        height: metrics.totalHeight,
        contain: 'layout style'
      }}
    >
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          transform: `translate3d(0, ${metrics.offsetY}px, 0)`,
          display: 'grid',
          gridTemplateColumns: `repeat(${metrics.columns}, minmax(0, 1fr))`,
          gap: metrics.gap
        }}
      >
        {visibleSlice.map((item, idx) => {
          const realIndex = metrics.startIndex + idx;
          return (
            <React.Fragment key={getKey(item, realIndex)}>
              {renderItem(item, realIndex, metrics.itemHeight)}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}
