export type VirtualGridMode = 'poster' | 'channel' | 'epg';

export interface GridGeometry {
  width: number;
  top: number;
  viewportHeight: number;
  scrollY: number;
}

export interface VirtualGridMetrics {
  columns: number;
  gap: number;
  itemHeight: number;
  totalRows: number;
  totalHeight: number;
  startIndex: number;
  endIndex: number;
  offsetY: number;
}

export function computeVirtualGridMetrics(
  itemCount: number,
  mode: VirtualGridMode,
  geom: GridGeometry,
  overscanRows = 4
): VirtualGridMetrics {
  const safeWidth = Math.max(260, geom.width || 398);
  let columns = 1;
  let gap = 12;
  let itemHeight = 76;

  if (mode === 'poster') {
    const isNarrow = safeWidth <= 430;
    gap = isNarrow ? 12 : 15;
    columns = isNarrow ? 2 : Math.max(2, Math.floor((safeWidth + gap) / (158 + gap)));
    const cardWidth = (safeWidth - gap * (columns - 1)) / columns;
    const artHeight = Math.round(cardWidth * 1.42);
    itemHeight = artHeight + 66;
  } else if (mode === 'channel') {
    gap = 10;
    columns = Math.max(1, Math.floor((safeWidth + gap) / (292 + gap)));
    itemHeight = 78;
  } else {
    gap = 10;
    columns = 1;
    itemHeight = 148;
  }

  const totalRows = Math.ceil(itemCount / columns);
  const rowStride = itemHeight + gap;
  const totalHeight = totalRows > 0 ? totalRows * rowStride - gap : 0;

  const relScrollTop = Math.max(0, geom.scrollY - geom.top);
  const viewH = Math.max(400, geom.viewportHeight || 932);

  const firstVisibleRow = Math.floor(relScrollTop / rowStride);
  const lastVisibleRow = Math.ceil((relScrollTop + viewH) / rowStride);

  const startRow = Math.max(0, Math.min(totalRows, firstVisibleRow - overscanRows));
  const endRow = Math.max(startRow, Math.min(totalRows, lastVisibleRow + overscanRows));

  const startIndex = startRow * columns;
  const endIndex = Math.min(itemCount, endRow * columns);
  const offsetY = startRow * rowStride;

  return {
    columns,
    gap,
    itemHeight,
    totalRows,
    totalHeight,
    startIndex,
    endIndex,
    offsetY
  };
}
