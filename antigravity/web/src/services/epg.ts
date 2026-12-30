import type { EpgProgram } from '../types/iptv';

export interface CurrentEpgStatus {
  current: EpgProgram | null;
  next: EpgProgram | null;
  progressPercent: number;
  remainingMin: number;
}

export function getChannelEpgStatus(
  programs: EpgProgram[] | undefined,
  nowMs: number = Date.now()
): CurrentEpgStatus {
  if (!programs || programs.length === 0) {
    return { current: null, next: null, progressPercent: 0, remainingMin: 0 };
  }

  const sorted = [...programs].sort((a, b) => a.start - b.start);
  const currentIdx = sorted.findIndex((p) => nowMs >= p.start && nowMs < p.end);

  if (currentIdx === -1) {
    const upcoming = sorted.find((p) => p.start > nowMs) ?? null;
    return { current: null, next: upcoming, progressPercent: 0, remainingMin: 0 };
  }

  const current = sorted[currentIdx];
  const next = sorted[currentIdx + 1] ?? null;
  const total = Math.max(1, current.end - current.start);
  const elapsed = Math.min(total, Math.max(0, nowMs - current.start));
  const progressPercent = Math.round((elapsed / total) * 100);
  const remainingMin = Math.max(1, Math.ceil((current.end - nowMs) / 60_000));

  return { current, next, progressPercent, remainingMin };
}

export function formatTimeHM(epochMs: number): string {
  const d = new Date(epochMs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
