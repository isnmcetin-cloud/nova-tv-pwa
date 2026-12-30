export type TabId = 'home' | 'live' | 'movies' | 'series' | 'settings';

export type SourceType = 'demo' | 'xtream' | 'm3u_url' | 'm3u_file';

export type AspectRatioMode = 'auto' | '16:9' | '4:3' | '21:9' | 'zoom' | 'fill';

export type SourcePersistenceMode = 'session' | 'encrypted';

export type TvFinderSortMode = 'provider' | 'alpha' | 'added';

export interface EncryptedCredentialVault {
  version: 1;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
}

/**
 * Hardware-bound WebAuthn PRF envelope.
 * Never stores the decryption key: decryption requires Face ID / Touch ID
 * assertion to recompute the 32-byte PRF output inside the authenticator.
 */
export interface BiometricPrfVault {
  version: 1;
  alg: 'AES-256-GCM';
  kdf: 'WebAuthn-PRF-HKDF-SHA256';
  credentialIdB64: string;
  prfSaltB64: string;
  hkdfSaltB64: string;
  ivB64: string;
  ciphertextB64: string;
  createdAt: number;
}

/**
 * Volatile credentials held strictly in runtime RAM.
 * Never serialized directly into localStorage.
 */
export interface SourceCredentials {
  serverUrl?: string;
  username?: string;
  password?: string;
  m3uUrl?: string;
  m3uRaw?: string;
}

export interface PlaylistSource {
  id: string;
  name: string;
  type: SourceType;
  persistenceMode: SourcePersistenceMode;
  encryptedVault?: EncryptedCredentialVault;
  biometricVault?: BiometricPrfVault;
  createdAt: number;
  lastSyncedAt?: number;
  isPublicTestAccount?: boolean;
}

export interface CategoryItem {
  id: string;
  providerCategoryId?: string;
  providerOrder: number;
  name: string;
  kind: 'live' | 'movie' | 'series';
  isKidsSafe?: boolean;
  isSports?: boolean;
}

export interface EpgProgram {
  id: string;
  channelId: string;
  title: string;
  description?: string;
  start: number; // epoch ms
  end: number;   // epoch ms
  category?: string;
}

export interface MediaVersionTag {
  resolution?: '4K' | '1080p' | '720p' | 'SD';
  codec?: 'HEVC' | 'HDR';
  language?: 'Türkçe Dublaj' | 'Türkçe Altyazılı' | 'Dual' | 'Orijinal';
  rawLabel?: string;
}

export interface LiveChannel {
  id: string;
  streamId: string;
  name: string;
  providerName: string;
  providerOrder: number;
  categoryId: string;
  providerCategoryId?: string;
  categoryName: string;
  secondaryCategories?: Array<{ categoryId: string; categoryName: string; providerCategoryId?: string }>;
  logo?: string;
  streamUrl: string;
  epgChannelId?: string;
  number?: number;
  addedAt?: number;
  isKidsSafe?: boolean;
  isSports?: boolean;
  qualityHint?: string;
  versionTag?: MediaVersionTag;
  accentColor?: string;
}

export interface VodMovie {
  id: string;
  streamId: string;
  title: string;
  originalTitle?: string;
  providerName: string;
  providerOrder: number;
  categoryId: string;
  providerCategoryId?: string;
  categoryName: string;
  secondaryCategories?: Array<{ categoryId: string; categoryName: string; providerCategoryId?: string }>;
  poster?: string;
  backdrop?: string;
  description?: string;
  year?: number;
  rating?: number;
  durationMin?: number;
  addedAt?: number;
  streamUrl: string;
  containerExtension?: string;
  genres?: string[];
  director?: string;
  cast?: string[];
  versionTag?: MediaVersionTag;
  infoLoaded?: boolean;
  isKidsSafe?: boolean;
  accentColor?: string;
}

export interface SeriesEpisode {
  id: string;
  episodeNum: number;
  seasonNum: number;
  title: string;
  description?: string;
  durationMin?: number;
  still?: string;
  streamUrl: string;
  containerExtension?: string;
}

export interface SeriesSeason {
  seasonNumber: number;
  title: string;
  episodes: SeriesEpisode[];
}

export interface SeriesItem {
  id: string;
  seriesId: string;
  title: string;
  originalTitle?: string;
  providerName: string;
  providerOrder: number;
  categoryId: string;
  providerCategoryId?: string;
  categoryName: string;
  secondaryCategories?: Array<{ categoryId: string; categoryName: string; providerCategoryId?: string }>;
  poster?: string;
  backdrop?: string;
  description?: string;
  year?: number;
  rating?: number;
  durationMin?: number;
  director?: string;
  cast?: string[];
  addedAt?: number;
  genres?: string[];
  seasons: SeriesSeason[];
  versionTag?: MediaVersionTag;
  infoLoaded?: boolean;
  isKidsSafe?: boolean;
  accentColor?: string;
}

export interface SportMatch {
  id: string;
  league: string;
  homeTeam: string;
  awayTeam: string;
  scoreOrTime: string;
  status: 'LIVE' | 'UPCOMING';
  minute?: string;
  channelId: string;
  channelName: string;
}

export interface WatchProgress {
  mediaId: string;
  kind: 'live' | 'movie' | 'episode';
  title: string;
  subtitle?: string;
  poster?: string;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
  isKidsSafe?: boolean;
  seriesId?: string;
  seasonNum?: number;
  episodeNum?: number;
}

export interface RecentItem {
  mediaId: string;
  kind: 'live' | 'movie' | 'episode';
  title: string;
  subtitle?: string;
  poster?: string;
  watchedAt: number;
  isKidsSafe?: boolean;
  seriesId?: string;
}

export interface WatchlistEntry {
  mediaId: string;
  kind: 'live' | 'movie' | 'series';
  addedAt: number;
  isKidsSafe?: boolean;
}

export interface SearchHistoryEntry {
  query: string;
  timestamp: number;
  isKidsSafeContext?: boolean;
}

export interface PlayerVisualSettings {
  aspectRatio: AspectRatioMode;
  brightness: number; // 50 - 150
  contrast: number;   // 50 - 150
  saturation: number; // 0 - 200
}

export interface KidsProfileSettings {
  enabled: boolean;
  pinHash: string; // Local hash only (default PIN: 0000)
}

export interface AudioTrackOption {
  id: number;
  label: string;
  lang?: string;
  active: boolean;
  isRealTrack: boolean;
}

export interface SubtitleTrackOption {
  id: number; // -1 for off
  label: string;
  lang?: string;
  active: boolean;
  isRealTrack: boolean;
}

export interface PlaybackTelemetry {
  engine: 'Safari Native HLS' | 'HLS.js' | 'HTML5 Video' | 'Demo Akış Motoru' | 'Hazır';
  width: number;
  height: number;
  fps: number | null;
  qualityLabel: string;
  sessionId: number;
  reconnecting?: {
    attempt: number;
    maxAttempts: number;
  } | null;
}

export interface DeviceCapabilities {
  safariNativeHls: boolean;
  hlsJsSupported: boolean;
  pipSupported: boolean;
  airPlaySupported: boolean;
  fullscreenApiSupported: boolean;
  webCryptoSupported: boolean;
  webAuthnSupported: boolean;
  isStandalonePwa: boolean;
  isIosUserAgent: boolean;
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
}

export interface NextEpisodeCandidate {
  seriesId: string;
  seriesTitle: string;
  episode: SeriesEpisode;
}

export interface PlayableMedia {
  id: string;
  kind: 'live' | 'movie' | 'episode';
  title: string;
  subtitle?: string;
  streamUrl: string;
  poster?: string;
  accentColor?: string;
  isKidsSafe?: boolean;
  channelIndex?: number;
  seriesId?: string;
  seasonNum?: number;
  episodeNum?: number;
  startPositionSec?: number;
  nextEpisode?: NextEpisodeCandidate;
}

export interface XtreamAccountDetails {
  usernameMasked?: string;
  status?: string;
  auth?: boolean;
  expDateEpochSec?: number | null;
  isUnlimited?: boolean;
  remainingDays?: number | null;
  maxConnections?: number | null;
  activeConnections?: number | null;
  createdAtEpochSec?: number | null;
  serverProtocol?: string;
  timezone?: string;
}

export interface CatalogData {
  sourceId: string;
  sourceName: string;
  isMockFallback: boolean;
  liveCategories: CategoryItem[];
  liveChannels: LiveChannel[];
  movieCategories: CategoryItem[];
  movies: VodMovie[];
  seriesCategories: CategoryItem[];
  series: SeriesItem[];
  epg: Record<string, EpgProgram[]>;
  sportMatches: SportMatch[];
  accountInfo?: XtreamAccountDetails;
}

export interface XtreamTestReport {
  ok: boolean;
  status:
    | 'success'
    | 'auth_failed'
    | 'account_inactive'
    | 'cors_or_network_blocked'
    | 'timeout'
    | 'http_error'
    | 'invalid_response';
  elapsedMs: number;
  message: string;
  liveCategoryCount: number;
  liveStreamCount: number;
  vodCategoryCount: number;
  vodStreamCount: number;
  seriesCategoryCount: number;
  seriesCount: number;
  protocolWarning?: string;
}

export interface TvFinderTarget {
  kind: 'live' | 'movie' | 'series';
  id: string;
}

export interface TvFinderNeighbor {
  position: number; // 1-based
  id: string;
  providerName: string;
  cleanTitle: string;
  year?: number;
  isTarget: boolean;
}

export interface TvFinderCategoryPlacement {
  categoryId: string;
  categoryName: string;
  providerCategoryId?: string;
  categoryOrder: number; // 1-based category index
  position: number;      // 1-based position inside category under active sort
  totalInCategory: number;
  neighbors: TvFinderNeighbor[]; // up to 3 before + target + 3 after
  hasCompleteTimestamps: boolean;
}

export interface TvFinderVersionEntry {
  id: string;
  kind: 'live' | 'movie' | 'series';
  providerName: string;
  categoryName: string;
  providerCategoryId?: string;
  versionBadge: string;
}

export interface TvFinderResult {
  targetId: string;
  kind: 'live' | 'movie' | 'series';
  cleanTitle: string;
  originalTitle?: string;
  year?: number;
  providerName: string;
  versionBadge: string;
  sortMode: TvFinderSortMode;
  primaryPlacement: TvFinderCategoryPlacement;
  otherCategories: Array<{
    categoryId: string;
    categoryName: string;
    providerCategoryId?: string;
    position: number;
    totalInCategory: number;
  }>;
  versions: TvFinderVersionEntry[];
}

export type PlaybackBlockReason =
  | 'demo_local'
  | 'verified_available'
  | 'limit_reached'
  | 'unknown_connection_state'
  | 'account_inactive'
  | 'missing_credentials';

export interface PlaybackGuardDecision {
  allowed: boolean;
  reason: PlaybackBlockReason;
  title: string;
  message: string;
  activeConnections: number | null;
  maxConnections: number | null;
  accountInfo?: XtreamAccountDetails;
  checkedAt: number;
}

