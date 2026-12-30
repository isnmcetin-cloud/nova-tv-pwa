import type {
  BiometricPrfVault,
  CatalogData,
  PlaylistSource,
  SourceCredentials,
  SourcePersistenceMode,
  XtreamTestReport
} from '../types/iptv';
import { fetchM3UFromUrl, parseM3UContent } from './m3u';
import {
  decryptCredentialsVault,
  encryptCredentialsVault,
  enrollBiometricPrfVault,
  redactSensitiveText,
  sanitizeServerBaseUrl,
  unlockWithBiometricPrfVault,
  validateVaultPassphrase
} from './security';
import { DEFAULT_XTREAM_TIMEOUT_MS, fetchXtreamCatalog, PUBLIC_TEST_ACCOUNT } from './xtream';

export type VerifiedXtreamResult =
  | {
      ok: true;
      source: PlaylistSource;
      credentials: SourceCredentials;
      catalog: CatalogData;
      report: XtreamTestReport;
    }
  | {
      ok: false;
      report?: XtreamTestReport;
      error: string;
    };

export type VerifiedM3uResult =
  | {
      ok: true;
      source: PlaylistSource;
      credentials: SourceCredentials;
      catalog: CatalogData;
    }
  | {
      ok: false;
      error: string;
    };

function validateVaultPassphraseIfNeeded(
  mode: SourcePersistenceMode,
  passphrase?: string
): string | null {
  if (mode === 'encrypted') {
    return validateVaultPassphrase(passphrase);
  }
  return null;
}

/**
 * Verifies Xtream Codes connection & account status FIRST.
 * Enforces >= 12-character vault passphrase when encrypted persistence is selected.
 */
export async function verifyAndPrepareXtreamSource(options: {
  id?: string;
  name: string;
  serverUrl: string;
  username: string;
  password: string;
  persistenceMode: SourcePersistenceMode;
  vaultPassphrase?: string;
  isPublicTestAccount?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<VerifiedXtreamResult> {
  const passError = validateVaultPassphraseIfNeeded(
    options.persistenceMode,
    options.vaultPassphrase
  );
  if (passError && !options.isPublicTestAccount) {
    return { ok: false, error: passError };
  }

  const id = options.id || `xt_${Date.now()}`;
  const cleanServerUrl = sanitizeServerBaseUrl(options.serverUrl);
  const cleanName = options.name.trim() || 'Xtream Kaynağı';

  const { catalog, report } = await fetchXtreamCatalog({
    sourceId: id,
    sourceName: cleanName,
    serverUrl: cleanServerUrl,
    username: options.username.trim(),
    password: options.password,
    timeoutMs: options.timeoutMs ?? DEFAULT_XTREAM_TIMEOUT_MS,
    fetchImpl: options.fetchImpl
  });

  if (!report.ok || !catalog) {
    return {
      ok: false,
      report,
      error: `${report.message} Bağlantı doğrulanamadığı için kimlik bilgileri tarayıcıya kaydedilmedi.`
    };
  }

  const credentials: SourceCredentials = {
    serverUrl: cleanServerUrl,
    username: options.username.trim(),
    password: options.password
  };

  let encryptedVault: PlaylistSource['encryptedVault'] | undefined;
  if (options.persistenceMode === 'encrypted' && !options.isPublicTestAccount) {
    try {
      encryptedVault = await encryptCredentialsVault(credentials, options.vaultPassphrase!);
    } catch (err) {
      return {
        ok: false,
        report,
        error: err instanceof Error ? err.message : 'Kimlik bilgileri şifrelenemedi.'
      };
    }
  }

  const source: PlaylistSource = {
    id,
    name: cleanName,
    type: 'xtream',
    persistenceMode: options.isPublicTestAccount ? 'session' : options.persistenceMode,
    encryptedVault,
    createdAt: Date.now(),
    lastSyncedAt: Date.now(),
    isPublicTestAccount: options.isPublicTestAccount
  };

  return {
    ok: true,
    source,
    credentials,
    catalog,
    report
  };
}

export async function verifyAndPrepareM3uUrlSource(options: {
  id?: string;
  name: string;
  m3uUrl: string;
  persistenceMode: SourcePersistenceMode;
  vaultPassphrase?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<VerifiedM3uResult> {
  const passError = validateVaultPassphraseIfNeeded(
    options.persistenceMode,
    options.vaultPassphrase
  );
  if (passError) {
    return { ok: false, error: passError };
  }

  const id = options.id || `m3u_url_${Date.now()}`;
  const cleanName = options.name.trim() || 'M3U Listesi';
  const trimmedUrl = options.m3uUrl.trim();

  try {
    const catalog = await fetchM3UFromUrl(
      trimmedUrl,
      id,
      cleanName,
      options.timeoutMs ?? 30_000,
      options.fetchImpl
    );

    if (catalog.liveChannels.length === 0 && catalog.movies.length === 0) {
      return {
        ok: false,
        error: 'M3U bağlantısında geçerli kanal veya medya bulunamadı; kaynak kaydedilmedi.'
      };
    }

    const credentials: SourceCredentials = { m3uUrl: trimmedUrl };
    const encryptedVault =
      options.persistenceMode === 'encrypted'
        ? await encryptCredentialsVault(credentials, options.vaultPassphrase!)
        : undefined;

    const source: PlaylistSource = {
      id,
      name: cleanName,
      type: 'm3u_url',
      persistenceMode: options.persistenceMode,
      encryptedVault,
      createdAt: Date.now(),
      lastSyncedAt: Date.now()
    };

    return { ok: true, source, credentials, catalog };
  } catch (err) {
    const safeMsg = redactSensitiveText(err instanceof Error ? err.message : String(err));
    return {
      ok: false,
      error: `M3U bağlantısı doğrulanamadı (${safeMsg}). Kaynak tarayıcıya kaydedilmedi.`
    };
  }
}

export async function prepareM3uFileSource(options: {
  id?: string;
  name: string;
  m3uRaw: string;
  persistenceMode: SourcePersistenceMode;
  vaultPassphrase?: string;
}): Promise<VerifiedM3uResult> {
  const passError = validateVaultPassphraseIfNeeded(
    options.persistenceMode,
    options.vaultPassphrase
  );
  if (passError) {
    return { ok: false, error: passError };
  }

  const id = options.id || `m3u_file_${Date.now()}`;
  const cleanName = options.name.trim() || 'Yerel M3U Dosyası';
  const catalog = parseM3UContent(options.m3uRaw, id, cleanName);

  if (catalog.liveChannels.length === 0 && catalog.movies.length === 0) {
    return {
      ok: false,
      error: 'Seçilen dosyada geçerli bir M3U/M3U8 yayın satırı bulunamadı; kaynak kaydedilmedi.'
    };
  }

  const credentials: SourceCredentials = { m3uRaw: options.m3uRaw };
  const encryptedVault =
    options.persistenceMode === 'encrypted'
      ? await encryptCredentialsVault(credentials, options.vaultPassphrase!)
      : undefined;

  const source: PlaylistSource = {
    id,
    name: cleanName,
    type: 'm3u_file',
    persistenceMode: options.persistenceMode,
    encryptedVault,
    createdAt: Date.now(),
    lastSyncedAt: Date.now()
  };

  return { ok: true, source, credentials, catalog };
}

export async function unlockEncryptedSourceCredentials(
  source: PlaylistSource,
  passphrase: string
): Promise<SourceCredentials> {
  if (source.isPublicTestAccount) {
    return {
      serverUrl: PUBLIC_TEST_ACCOUNT.serverUrl,
      username: PUBLIC_TEST_ACCOUNT.username,
      password: PUBLIC_TEST_ACCOUNT.password
    };
  }
  if (!source.encryptedVault) {
    throw new Error('Bu kaynak yalnızca önceki oturum belleğindeydi; lütfen yeniden ekleyin.');
  }
  return decryptCredentialsVault(source.encryptedVault, passphrase);
}

export async function enrollSourceBiometricUnlock(
  source: PlaylistSource,
  credentials: SourceCredentials
): Promise<BiometricPrfVault> {
  return enrollBiometricPrfVault(source.id, source.name, credentials);
}

export async function unlockSourceWithBiometrics(
  source: PlaylistSource
): Promise<SourceCredentials> {
  if (!source.biometricVault) {
    throw new Error('Bu kaynak için etkinleştirilmiş biyometrik anahtar (WebAuthn PRF) bulunmuyor.');
  }
  return unlockWithBiometricPrfVault(source.biometricVault);
}
