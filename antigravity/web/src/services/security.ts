import type {
  BiometricPrfVault,
  EncryptedCredentialVault,
  SourceCredentials
} from '../types/iptv';

/**
 * Security & Cryptography utilities for NOVA TV 2.0.
 * - Redacts credentials and stream URLs so passwords or stream endpoints are never logged or shown in errors.
 * - Sanitizes untrusted provider URLs (blocks javascript:, data:, vbscript:).
 * - Enforces >= 12 character Vault Passphrase for PBKDF2-SHA256 + AES-256-GCM encryption.
 * - Supports hardware-bound biometric unlock on iPhone / Safari via WebAuthn PRF extension + HKDF-SHA256 + AES-256-GCM
 *   with automatic fallback to Vault Passphrase when WebAuthn PRF is unsupported.
 */

export const MIN_VAULT_PASSPHRASE_LENGTH = 12;
const PBKDF2_ITERATIONS = 120_000;

export function sanitizeServerBaseUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

/**
 * Ensures provider-supplied image/stream URLs cannot execute javascript: or data: payloads.
 */
export function sanitizeMediaUrl(rawUrl: string | undefined | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  if (/^(https?:\/\/|demo:\/\/)/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

export function sanitizeProviderText(raw: unknown, maxLen = 2000): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  const str = String(raw).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (!str) return undefined;
  return str.length > maxLen ? `${str.slice(0, maxLen)}…` : str;
}

export function redactSensitiveText(input: string): string {
  if (!input) return '';
  return input
    .replace(/([?&](?:username|user|password|pass|token|key)=)([^&\s]+)/gi, '$1[GIZLI]')
    .replace(/(\/(?:live|movie|series|timeshift)\/)([^/\s]+)\/([^/\s]+)(\/[^\s"']+)/gi, '$1[GIZLI]/[GIZLI]$4')
    .replace(/(https?:\/\/)([^:@\s]+):([^@\s]+)@/gi, '$1[GIZLI]:[GIZLI]@');
}

export function isMixedContentRisk(targetUrl: string, currentOriginProtocol?: string): boolean {
  const pageProto =
    currentOriginProtocol ??
    (typeof window !== 'undefined' && window.location ? window.location.protocol : 'https:');
  return pageProto === 'https:' && /^http:\/\//i.test((targetUrl || '').trim());
}

export function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 2) return '**';
  return `${value[0]}${'*'.repeat(Math.min(8, value.length - 2))}${value[value.length - 1]}`;
}

export function hashPinLocal(pin: string): string {
  const salted = `nova_tv_pin_v1::${pin}`;
  let hash = 2166136261;
  for (let i = 0; i < salted.length; i++) {
    hash ^= salted.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function isWebCryptoAvailable(): boolean {
  return Boolean(
    typeof globalThis !== 'undefined' &&
      globalThis.crypto &&
      globalThis.crypto.subtle &&
      typeof globalThis.crypto.getRandomValues === 'function'
  );
}

export function isWebAuthnCandidateAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  // WebAuthn requires a secure context and top-level or explicitly delegated frame
  return Boolean(
    window.isSecureContext &&
      typeof window.PublicKeyCredential !== 'undefined' &&
      navigator.credentials &&
      typeof navigator.credentials.create === 'function' &&
      typeof navigator.credentials.get === 'function'
  );
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveVaultKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

export function validateVaultPassphrase(passphrase: string | undefined): string | null {
  if (!passphrase || passphrase.trim().length < MIN_VAULT_PASSPHRASE_LENGTH) {
    return `Kasa parolası güvenlik için en az ${MIN_VAULT_PASSPHRASE_LENGTH} karakter olmalıdır.`;
  }
  return null;
}

export async function encryptCredentialsVault(
  credentials: SourceCredentials,
  passphrase: string
): Promise<EncryptedCredentialVault> {
  const validationError = validateVaultPassphrase(passphrase);
  if (validationError) {
    throw new Error(validationError);
  }
  if (!isWebCryptoAvailable()) {
    throw new Error('Bu ortamda Web Crypto (AES-256-GCM) kullanılamıyor; yalnızca oturum belleği kullanılabilir.');
  }

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveVaultKey(passphrase, salt, PBKDF2_ITERATIONS, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(credentials));

  const encryptedBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plaintext
  );

  return {
    version: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(encryptedBuf))
  };
}

export async function decryptCredentialsVault(
  vault: EncryptedCredentialVault,
  passphrase: string
): Promise<SourceCredentials> {
  if (!passphrase) {
    throw new Error('Kilidi açmak için kasa parolası gereklidir.');
  }
  if (!isWebCryptoAvailable()) {
    throw new Error('Bu ortamda Web Crypto (AES-256-GCM) kullanılamıyor.');
  }

  const salt = base64ToBytes(vault.saltB64);
  const iv = base64ToBytes(vault.ivB64);
  const ciphertext = base64ToBytes(vault.ciphertextB64);
  const iterations = vault.iterations >= 10_000 ? vault.iterations : PBKDF2_ITERATIONS;

  try {
    const key = await deriveVaultKey(passphrase, salt, iterations, ['decrypt']);
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
    const decoded = new TextDecoder().decode(plainBuf);
    const parsed = JSON.parse(decoded) as SourceCredentials;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('INVALID_VAULT');
    }
    return parsed;
  } catch {
    throw new Error('Kasa parolası hatalı veya şifreli veri doğrulanamadı.');
  }
}

/**
 * Derives an AES-256-GCM CryptoKey from a 32-byte WebAuthn PRF hardware output via HKDF-SHA256.
 * Exported so deterministic cryptographic unit tests can verify key derivation & encryption without storing raw keys.
 */
export async function deriveAesKeyFromPrfSecret(
  prfSecretBytes: Uint8Array,
  hkdfSalt: Uint8Array,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  if (prfSecretBytes.byteLength < 32) {
    throw new Error('PRF donanım çıktısı en az 32 bayt olmalıdır.');
  }
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    prfSecretBytes as BufferSource,
    'HKDF',
    false,
    ['deriveKey']
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: hkdfSalt as BufferSource,
      info: new TextEncoder().encode('nova-tv-v2-biometric-vault')
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

export async function sealCredentialsWithPrfSecret(
  credentials: SourceCredentials,
  prfSecretBytes: Uint8Array,
  credentialIdBytes: Uint8Array,
  prfSaltBytes: Uint8Array
): Promise<BiometricPrfVault> {
  const hkdfSalt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKeyFromPrfSecret(prfSecretBytes, hkdfSalt, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(credentials));
  const ct = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plaintext
  );
  return {
    version: 1,
    alg: 'AES-256-GCM',
    kdf: 'WebAuthn-PRF-HKDF-SHA256',
    credentialIdB64: bytesToBase64(credentialIdBytes),
    prfSaltB64: bytesToBase64(prfSaltBytes),
    hkdfSaltB64: bytesToBase64(hkdfSalt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(ct)),
    createdAt: Date.now()
  };
}

export async function unsealCredentialsWithPrfSecret(
  biometricVault: BiometricPrfVault,
  prfSecretBytes: Uint8Array
): Promise<SourceCredentials> {
  const hkdfSalt = base64ToBytes(biometricVault.hkdfSaltB64);
  const iv = base64ToBytes(biometricVault.ivB64);
  const ciphertext = base64ToBytes(biometricVault.ciphertextB64);
  const key = await deriveAesKeyFromPrfSecret(prfSecretBytes, hkdfSalt, ['decrypt']);
  const plainBuf = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource
  );
  return JSON.parse(new TextDecoder().decode(plainBuf)) as SourceCredentials;
}

interface PrfExtensionOutput {
  prf?: {
    enabled?: boolean;
    results?: {
      first?: ArrayBuffer;
    };
  };
}

/**
 * Enrolls Face ID / Touch ID Passkey with WebAuthn PRF extension for an already-unlocked source.
 * Never stores the derived key — only the AES-256-GCM ciphertext wrapped under the hardware PRF output.
 */
export async function enrollBiometricPrfVault(
  sourceId: string,
  sourceName: string,
  credentials: SourceCredentials
): Promise<BiometricPrfVault> {
  if (!isWebAuthnCandidateAvailable() || !isWebCryptoAvailable()) {
    throw new Error('Bu tarayıcı veya çerçeve ortamı WebAuthn biyometrik doğrulamayı desteklemiyor.');
  }

  const prfSalt = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const challenge = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const userId = new TextEncoder().encode(`nova-tv-${sourceId}`).slice(0, 64);

  const created = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: 'NOVA TV Kasa' },
      user: {
        id: userId,
        name: sourceName || 'NOVA TV Kaynağı',
        displayName: sourceName || 'NOVA TV Kaynağı'
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },  // ES256 (Apple Secure Enclave)
        { type: 'public-key', alg: -257 } // RS256
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'preferred',
        userVerification: 'required'
      },
      timeout: 60_000,
      extensions: {
        prf: {
          eval: {
            first: prfSalt
          }
        }
      } as AuthenticationExtensionsClientInputs
    }
  })) as PublicKeyCredential | null;

  if (!created) {
    throw new Error('Biyometrik anahtar oluşturma iptal edildi.');
  }

  const ext = created.getClientExtensionResults() as PrfExtensionOutput;
  let prfFirst = ext.prf?.results?.first;

  // On iOS Safari / WebKit, create() often reports prf.enabled = true without evaluating results.first until get()
  if (!prfFirst) {
    if (ext.prf?.enabled === false) {
      throw new Error('Cihaz doğrulayıcısı WebAuthn PRF uzantısını desteklemiyor; lütfen Kasa Parolası kullanın.');
    }
    const assertionChallenge = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const asserted = (await navigator.credentials.get({
      publicKey: {
        challenge: assertionChallenge,
        allowCredentials: [{ type: 'public-key', id: created.rawId }],
        userVerification: 'required',
        timeout: 60_000,
        extensions: {
          prf: {
            eval: {
              first: prfSalt
            }
          }
        } as AuthenticationExtensionsClientInputs
      }
    })) as PublicKeyCredential | null;

    const assertExt = asserted?.getClientExtensionResults() as PrfExtensionOutput | undefined;
    prfFirst = assertExt?.prf?.results?.first;
  }

  if (!prfFirst || prfFirst.byteLength < 32) {
    throw new Error('Bu cihazda WebAuthn PRF anahtar türetme desteklenmiyor; Kasa Parolası ile devam edebilirsiniz.');
  }

  const prfBytes = new Uint8Array(prfFirst);
  try {
    return await sealCredentialsWithPrfSecret(
      credentials,
      prfBytes,
      new Uint8Array(created.rawId),
      prfSalt
    );
  } finally {
    prfBytes.fill(0);
  }
}

/**
 * Unlocks a BiometricPrfVault via Face ID / Touch ID WebAuthn PRF assertion.
 */
export async function unlockWithBiometricPrfVault(
  biometricVault: BiometricPrfVault
): Promise<SourceCredentials> {
  if (!isWebAuthnCandidateAvailable() || !isWebCryptoAvailable()) {
    throw new Error('WebAuthn PRF bu ortamda kullanılamıyor; Kasa Parolası ile kilidi açın.');
  }

  const credId = base64ToBytes(biometricVault.credentialIdB64);
  const prfSalt = base64ToBytes(biometricVault.prfSaltB64);
  const challenge = globalThis.crypto.getRandomValues(new Uint8Array(32));

  const asserted = (await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [{ type: 'public-key', id: credId as BufferSource }],
      userVerification: 'required',
      timeout: 60_000,
      extensions: {
        prf: {
          eval: {
            first: prfSalt as BufferSource
          }
        }
      } as AuthenticationExtensionsClientInputs
    }
  })) as PublicKeyCredential | null;

  if (!asserted) {
    throw new Error('Biyometrik doğrulama iptal edildi.');
  }

  const ext = asserted.getClientExtensionResults() as PrfExtensionOutput;
  const prfFirst = ext.prf?.results?.first;
  if (!prfFirst || prfFirst.byteLength < 32) {
    throw new Error('Biyometrik PRF çıktısı alınamadı; Kasa Parolası ile kilidi açın.');
  }

  const prfBytes = new Uint8Array(prfFirst);
  try {
    return await unsealCredentialsWithPrfSecret(biometricVault, prfBytes);
  } finally {
    prfBytes.fill(0);
  }
}
