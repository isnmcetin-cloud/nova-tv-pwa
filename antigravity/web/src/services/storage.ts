import type {
  KidsProfileSettings,
  PlayerVisualSettings,
  PlaylistSource,
  RecentItem,
  SearchHistoryEntry,
  WatchlistEntry,
  WatchProgress
} from '../types/iptv';
import { hashPinLocal } from './security';

/**
 * 100% Local-only persistence (localStorage / memory fallback).
 * - Strictly NO Firebase writes, NO analytics, NO external telemetry.
 * - Strictly NO plain-text credentials (username, password, serverUrl, m3uUrl, m3uRaw) in localStorage.
 * - Returns explicit SaveResult { ok, error } so callers NEVER show a false success message when storage fails.
 * - Requires current PIN verification before changing Kids Profile PIN.
 */

export interface NovaLocalState {
  playlists: PlaylistSource[];
  activePlaylistId: string;
  favoriteChannelIds: string[];
  favoriteVodIds: string[];
  watchlist: WatchlistEntry[];
  searchHistory: SearchHistoryEntry[];
  hiddenCategoryIds: string[];
  recentlyWatched: RecentItem[];
  continueWatching: Record<string, WatchProgress>;
  visualSettings: PlayerVisualSettings;
  kidsProfile: KidsProfileSettings;
}

export interface SaveResult {
  ok: boolean;
  error?: string;
}

const STORAGE_KEY = 'nova_tv_local_state_v2';
const LEGACY_STORAGE_KEY = 'nova_tv_local_state_v1';

export const DEFAULT_VISUAL_SETTINGS: PlayerVisualSettings = {
  aspectRatio: 'auto',
  brightness: 100,
  contrast: 100,
  saturation: 100
};

export function createDefaultLocalState(): NovaLocalState {
  return {
    playlists: [
      {
        id: 'source_demo_builtin',
        name: 'NOVA TV 2.0 Demo Kataloğu (Yerel)',
        type: 'demo',
        persistenceMode: 'encrypted',
        createdAt: Date.now()
      }
    ],
    activePlaylistId: 'source_demo_builtin',
    favoriteChannelIds: ['ch_ulusal_1', 'ch_spor_1', 'ch_belgesel_1', 'ch_sinema_1'],
    favoriteVodIds: ['mov_interstellar_4k', 'mov_dune2_4k'],
    watchlist: [
      { mediaId: 'mov_interstellar_4k', kind: 'movie', addedAt: Date.now() - 86_400_000, isKidsSafe: false },
      { mediaId: 'ser_1', kind: 'series', addedAt: Date.now() - 43_200_000, isKidsSafe: false },
      { mediaId: 'mov_kids_1', kind: 'movie', addedAt: Date.now() - 21_600_000, isKidsSafe: true }
    ],
    searchHistory: [],
    hiddenCategoryIds: [],
    recentlyWatched: [],
    continueWatching: {},
    visualSettings: { ...DEFAULT_VISUAL_SETTINGS },
    kidsProfile: {
      enabled: false,
      pinHash: hashPinLocal('0000')
    }
  };
}

export interface StorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageBackend | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function isValidBiometricVault(bio: unknown): bio is PlaylistSource['biometricVault'] {
  if (!bio || typeof bio !== 'object') return false;
  const b = bio as Record<string, unknown>;
  return (
    b.alg === 'AES-256-GCM' &&
    b.kdf === 'WebAuthn-PRF-HKDF-SHA256' &&
    typeof b.credentialIdB64 === 'string' &&
    typeof b.prfSaltB64 === 'string' &&
    typeof b.hkdfSaltB64 === 'string' &&
    typeof b.ivB64 === 'string' &&
    typeof b.ciphertextB64 === 'string' &&
    b.ciphertextB64.length > 0
  );
}

/**
 * Strips any plain-text credential fields (including legacy entries) and drops
 * session-only playlists so unencrypted secrets never reach or remain in storage.
 */
export function sanitizePlaylistsForStorage(rawPlaylists: unknown): PlaylistSource[] {
  if (!Array.isArray(rawPlaylists)) {
    return createDefaultLocalState().playlists;
  }

  const sanitized: PlaylistSource[] = [];
  for (const item of rawPlaylists) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const type = rec.type;
    if (type !== 'demo' && type !== 'xtream' && type !== 'm3u_url' && type !== 'm3u_file') {
      continue;
    }

    if (type === 'demo') {
      sanitized.push({
        id: typeof rec.id === 'string' ? rec.id : 'source_demo_builtin',
        name: typeof rec.name === 'string' ? rec.name : 'NOVA TV 2.0 Demo Kataloğu (Yerel)',
        type: 'demo',
        persistenceMode: 'encrypted',
        createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : Date.now()
      });
      continue;
    }

    // Credential-free on-device Shortcut catalog pointer (actual 100K catalog lives in IndexedDB with `shortcut://` URIs and zero secrets)
    if (rec.id === 'shortcut_local_catalog') {
      sanitized.push({
        id: 'shortcut_local_catalog',
        name: typeof rec.name === 'string' && rec.name.trim() ? rec.name : 'iPhone Kısayol Kataloğu',
        type: 'm3u_file',
        persistenceMode: 'encrypted',
        createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : Date.now(),
        lastSyncedAt: typeof rec.lastSyncedAt === 'number' ? rec.lastSyncedAt : Date.now()
      });
      continue;
    }

    const isPublicTest = rec.isPublicTestAccount === true;
    const vault = rec.encryptedVault as PlaylistSource['encryptedVault'] | undefined;
    const hasValidVault = Boolean(
      vault &&
        typeof vault === 'object' &&
        vault.alg === 'AES-256-GCM' &&
        typeof vault.ciphertextB64 === 'string' &&
        vault.ciphertextB64.length > 0 &&
        typeof vault.ivB64 === 'string' &&
        typeof vault.saltB64 === 'string'
    );

    if (rec.persistenceMode === 'session' || (!hasValidVault && !isPublicTest)) {
      continue;
    }

    sanitized.push({
      id: String(rec.id || `src_${Date.now()}`),
      name: String(rec.name || 'Şifreli Kaynak'),
      type,
      persistenceMode: 'encrypted',
      encryptedVault: hasValidVault ? vault : undefined,
      biometricVault: isValidBiometricVault(rec.biometricVault) ? rec.biometricVault : undefined,
      createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : Date.now(),
      lastSyncedAt: typeof rec.lastSyncedAt === 'number' ? rec.lastSyncedAt : undefined,
      isPublicTestAccount: isPublicTest || undefined
    });
  }

  if (!sanitized.some((p) => p.type === 'demo')) {
    sanitized.unshift(createDefaultLocalState().playlists[0]);
  }

  return sanitized;
}

export function loadLocalState(storage: StorageBackend | null = getDefaultStorage()): NovaLocalState {
  const defaults = createDefaultLocalState();
  if (!storage) return defaults;
  try {
    const rawV2 = storage.getItem(STORAGE_KEY);
    const rawLegacy = !rawV2 ? storage.getItem(LEGACY_STORAGE_KEY) : null;
    const raw = rawV2 ?? rawLegacy;
    if (!raw) return defaults;

    const parsed = JSON.parse(raw) as Partial<NovaLocalState> & { playlists?: unknown };
    const playlists = sanitizePlaylistsForStorage(parsed.playlists);
    const activeExists = playlists.some((p) => p.id === parsed.activePlaylistId);

    const cleanState: NovaLocalState = {
      ...defaults,
      ...parsed,
      playlists,
      activePlaylistId: activeExists && parsed.activePlaylistId ? parsed.activePlaylistId : playlists[0].id,
      watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist : defaults.watchlist,
      searchHistory: Array.isArray(parsed.searchHistory) ? parsed.searchHistory : [],
      visualSettings: {
        ...DEFAULT_VISUAL_SETTINGS,
        ...(parsed.visualSettings ?? {})
      },
      kidsProfile: {
        ...defaults.kidsProfile,
        ...(parsed.kidsProfile ?? {})
      }
    };

    if (rawLegacy) {
      try {
        storage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // ignore
      }
      saveLocalState(cleanState, storage);
    } else if (/"(?:username|password|m3uRaw|m3uUrl|serverUrl)"\s*:/.test(raw)) {
      saveLocalState(cleanState, storage);
    }

    return cleanState;
  } catch {
    return defaults;
  }
}

export function saveLocalState(
  state: NovaLocalState,
  storage: StorageBackend | null = getDefaultStorage()
): SaveResult {
  if (!storage) {
    return {
      ok: false,
      error: 'Tarayıcı yerel depolama alanı (localStorage) kullanılamıyor.'
    };
  }
  try {
    const persistedPlaylists = sanitizePlaylistsForStorage(state.playlists);
    const activeStillPersisted = persistedPlaylists.some((p) => p.id === state.activePlaylistId);
    const safePayload: NovaLocalState = {
      ...state,
      playlists: persistedPlaylists,
      activePlaylistId: activeStillPersisted
        ? state.activePlaylistId
        : persistedPlaylists[0]?.id || 'source_demo_builtin'
    };
    storage.setItem(STORAGE_KEY, JSON.stringify(safePayload));
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Veriler tarayıcıya kaydedilemedi (depolama kotası dolu veya gizli sekme kısıtı).'
    };
  }
}

export function clearLocalState(storage: StorageBackend | null = getDefaultStorage()): NovaLocalState {
  if (storage) {
    try {
      storage.removeItem(STORAGE_KEY);
      storage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return createDefaultLocalState();
}

export function reorderList<T>(items: T[], index: number, direction: 'up' | 'down'): T[] {
  const target = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}

export function verifyKidsPin(pin: string, settings: KidsProfileSettings): boolean {
  return hashPinLocal(pin) === settings.pinHash;
}

/**
 * Requires current PIN verification before allowing a Kids Profile PIN change.
 */
export function changeKidsPinSecure(
  currentPin: string,
  newPin: string,
  currentSettings: KidsProfileSettings
): { ok: true; next: KidsProfileSettings } | { ok: false; error: string } {
  if (!verifyKidsPin(currentPin, currentSettings)) {
    return { ok: false, error: 'Mevcut PIN hatalı. PIN değişikliği reddedildi.' };
  }
  if (!/^\d{4}$/.test(newPin)) {
    return { ok: false, error: 'Yeni PIN tam olarak 4 rakamdan oluşmalıdır.' };
  }
  return {
    ok: true,
    next: {
      ...currentSettings,
      pinHash: hashPinLocal(newPin)
    }
  };
}
