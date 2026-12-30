import type {
  PlaybackGuardDecision,
  PlaylistSource,
  SourceCredentials,
  XtreamAccountDetails
} from '../types/iptv';
import { fetchXtreamAccountStatus } from './xtream';

/**
 * NOVA TV 2.0 — Fail-Closed Active Connection & Unknown-State Stream Blocker
 *
 * Rules:
 * 1. Local synthetic demo streams (`demo://...` or `source.type === 'demo'`) are always allowed
 *    because they open zero external IPTV connections.
 * 2. Before opening any real network stream, existing local playback MUST be torn down first,
 *    and the provider's live `active_cons` / `max_connections` MUST be verified.
 * 3. If `activeConnections >= maxConnections` (e.g., `1 / 1` while Samsung TV is playing),
 *    playback is STRICTLY BLOCKED (`limit_reached`).
 * 4. If connection state cannot be determined — network timeout, CORS/HTTP failure, missing
 *    `active_cons` or `max_connections`, or an M3U stream whose server connection count is unknown —
 *    playback is STRICTLY BLOCKED (`unknown_connection_state`). Never fail-open.
 * 5. Never logs credentials or stream URLs.
 */

export function extractXtreamEndpointFromStreamUrl(
  streamUrl: string
): { serverUrl: string; username: string; password: string } | null {
  try {
    const u = new URL(streamUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;

    // Pattern 1: /live/<user>/<pass>/<id>.ext or /movie/<user>/<pass>/<id>.ext or /series/<user>/<pass>/<id>.ext
    const pathMatch = /^(.*?)\/(?:live|movie|series)\/([^/]+)\/([^/]+)\/[^/]+$/i.exec(u.pathname);
    if (pathMatch) {
      const prefix = pathMatch[1] || '';
      return {
        serverUrl: `${u.origin}${prefix}`,
        username: decodeURIComponent(pathMatch[2]),
        password: decodeURIComponent(pathMatch[3])
      };
    }

    // Pattern 2: /<user>/<pass>/<id> (legacy Xtream short live URL)
    const shortMatch = /^\/([^/]+)\/([^/]+)\/\d+(?:\.[a-z0-9]+)?$/i.exec(u.pathname);
    if (shortMatch) {
      return {
        serverUrl: u.origin,
        username: decodeURIComponent(shortMatch[1]),
        password: decodeURIComponent(shortMatch[2])
      };
    }
  } catch {
    // ignore malformed URLs
  }
  return null;
}

export function evaluateAccountInfoEligibility(
  accountInfo: XtreamAccountDetails | undefined | null,
  checkedAt = Date.now()
): PlaybackGuardDecision {
  if (!accountInfo) {
    return {
      allowed: false,
      reason: 'unknown_connection_state',
      title: 'Bağlantı Durumu Doğrulanamadı',
      message:
        'Sağlayıcıdan aktif bağlantı bilgisi alınamadı (bilinmeyen bağlantı durumu). Televizyondaki yayının kesilmemesi ve hesap güvenliği için yayın başlatma engellendi.',
      activeConnections: null,
      maxConnections: null,
      checkedAt
    };
  }

  if (accountInfo.auth === false) {
    return {
      allowed: false,
      reason: 'account_inactive',
      title: 'Kimlik Doğrulaması Başarısız',
      message: 'Xtream hesap doğrulaması başarısız olduğu için yayın başlatma engellendi.',
      activeConnections: accountInfo.activeConnections ?? null,
      maxConnections: accountInfo.maxConnections ?? null,
      accountInfo,
      checkedAt
    };
  }

  if (accountInfo.status && accountInfo.status.toLowerCase() !== 'active') {
    return {
      allowed: false,
      reason: 'account_inactive',
      title: 'Hesap Aktif Değil',
      message: `Hesap durumu aktif değil (${accountInfo.status}). Yayın başlatma engellendi.`,
      activeConnections: accountInfo.activeConnections ?? null,
      maxConnections: accountInfo.maxConnections ?? null,
      accountInfo,
      checkedAt
    };
  }

  if (
    !accountInfo.isUnlimited &&
    accountInfo.expDateEpochSec !== null &&
    accountInfo.expDateEpochSec !== undefined &&
    accountInfo.expDateEpochSec * 1000 <= checkedAt
  ) {
    return {
      allowed: false,
      reason: 'account_inactive',
      title: 'Üyelik Süresi Dolmuş',
      message: 'IPTV üyelik süresi dolduğu için yayın başlatma engellendi.',
      activeConnections: accountInfo.activeConnections ?? null,
      maxConnections: accountInfo.maxConnections ?? null,
      accountInfo,
      checkedAt
    };
  }

  const maxConn = accountInfo.maxConnections;
  const activeConn = accountInfo.activeConnections;

  if (
    maxConn === null ||
    maxConn === undefined ||
    !Number.isFinite(maxConn) ||
    maxConn <= 0 ||
    activeConn === null ||
    activeConn === undefined ||
    !Number.isFinite(activeConn) ||
    activeConn < 0
  ) {
    return {
      allowed: false,
      reason: 'unknown_connection_state',
      title: 'Bilinmeyen Bağlantı Durumu — Yayın Engellendi',
      message:
        'Sağlayıcı aktif veya maksimum bağlantı sayısını bildirmedi. Bilinmeyen bağlantı durumunda güvenlik kilidi gereği yayın başlatma engellendi.',
      activeConnections: activeConn ?? null,
      maxConnections: maxConn ?? null,
      accountInfo,
      checkedAt
    };
  }

  if (activeConn >= maxConn) {
    return {
      allowed: false,
      reason: 'limit_reached',
      title: `Aktif Bağlantı Sınırı Dolu (${activeConn} / ${maxConn})`,
      message:
        `Hesabınızda şu anda ${activeConn} / ${maxConn} aktif yayın görünüyor (ör. televizyondaki MK IPTV açık olabilir). ` +
        'Mevcut yayının düşmemesi ve sağlayıcı engeli oluşmaması için yayın başlatma engellendi.',
      activeConnections: activeConn,
      maxConnections: maxConn,
      accountInfo,
      checkedAt
    };
  }

  return {
    allowed: true,
    reason: 'verified_available',
    title: 'Bağlantı Uygun',
    message: `Aktif bağlantı kontrolü başarılı (${activeConn} / ${maxConn}).`,
    activeConnections: activeConn,
    maxConnections: maxConn,
    accountInfo,
    checkedAt
  };
}

export async function verifyPlaybackConnectionGuard(options: {
  streamUrl: string;
  source?: PlaylistSource;
  credentials?: SourceCredentials;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<PlaybackGuardDecision> {
  const checkedAt = Date.now();

  if (options.streamUrl.startsWith('demo://') || options.source?.type === 'demo') {
    return {
      allowed: true,
      reason: 'demo_local',
      title: 'Yerel Demo Akışı',
      message: 'Yerel demo akışı harici bağlantı kullanmaz.',
      activeConnections: 0,
      maxConnections: 1,
      checkedAt
    };
  }

  // Determine Xtream credentials from unlocked session or Xtream-formatted M3U stream URL
  let serverUrl = options.credentials?.serverUrl;
  let username = options.credentials?.username;
  let password = options.credentials?.password ?? '';

  if ((!serverUrl || username === undefined) && options.source?.type !== 'xtream') {
    const extracted = extractXtreamEndpointFromStreamUrl(options.streamUrl);
    if (extracted) {
      serverUrl = extracted.serverUrl;
      username = extracted.username;
      password = extracted.password;
    }
  }

  if (options.source?.type === 'xtream' && (!serverUrl || username === undefined)) {
    return {
      allowed: false,
      reason: 'missing_credentials',
      title: 'Kaynak Kilitli',
      message: 'Aktif bağlantı kontrolü için önce şifreli kasayı açmanız gerekiyor.',
      activeConnections: null,
      maxConnections: null,
      checkedAt
    };
  }

  if (!serverUrl || username === undefined) {
    return {
      allowed: false,
      reason: 'unknown_connection_state',
      title: 'Bilinmeyen Bağlantı Durumu — Yayın Engellendi',
      message:
        'Bu M3U kaynağında sağlayıcının aktif bağlantı sayısı doğrulanamıyor. Bilinmeyen bağlantı durumunda televizyondaki yayını korumak için yayın başlatma engellendi.',
      activeConnections: null,
      maxConnections: null,
      checkedAt
    };
  }

  const liveCheck = await fetchXtreamAccountStatus({
    serverUrl,
    username,
    password,
    timeoutMs: options.timeoutMs ?? 8_000,
    fetchImpl: options.fetchImpl
  });

  if (!liveCheck.ok) {
    if (liveCheck.status === 'auth_failed' || liveCheck.status === 'account_inactive') {
      return {
        allowed: false,
        reason: 'account_inactive',
        title: 'Hesap Doğrulanamadı — Yayın Engellendi',
        message: liveCheck.message,
        activeConnections: liveCheck.accountInfo?.activeConnections ?? null,
        maxConnections: liveCheck.accountInfo?.maxConnections ?? null,
        accountInfo: liveCheck.accountInfo,
        checkedAt
      };
    }

    return {
      allowed: false,
      reason: 'unknown_connection_state',
      title: 'Bağlantı Durumu Doğrulanamadı — Yayın Engellendi',
      message:
        'Sunucudan anlık aktif bağlantı bilgisi alınamadı (ağ kesintisi, zaman aşımı veya bilinmeyen durum). Güvenlik kilidi nedeniyle yayın başlatma engellendi.',
      activeConnections: null,
      maxConnections: null,
      checkedAt
    };
  }

  return evaluateAccountInfoEligibility(liveCheck.accountInfo, checkedAt);
}
