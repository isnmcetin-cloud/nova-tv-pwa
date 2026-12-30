import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
  UserCheck
} from 'lucide-react';
import type {
  CatalogData,
  DeviceCapabilities,
  KidsProfileSettings,
  LiveChannel,
  PlaylistSource,
  SourcePersistenceMode,
  XtreamTestReport
} from '../types/iptv';
import { PUBLIC_TEST_ACCOUNT } from '../services/xtream';
import { changeKidsPinSecure, verifyKidsPin } from '../services/storage';
import {
  isMixedContentRisk,
  MIN_VAULT_PASSPHRASE_LENGTH
} from '../services/security';

interface SettingsViewProps {
  catalog: CatalogData;
  playlists: PlaylistSource[];
  activePlaylistId: string;
  unlockedSourceIds: string[];
  favoriteChannelIds: string[];
  allChannels: LiveChannel[];
  hiddenCategoryIds: string[];
  kidsProfile: KidsProfileSettings;
  capabilities: DeviceCapabilities;
  xtreamReport: XtreamTestReport | null;
  sourceFeedback: { ok: boolean; text: string } | null;
  storageError: string | null;
  connecting: boolean;
  onConnectPublicTestAccount: () => Promise<void>;
  onAddXtreamSource: (
    name: string,
    serverUrl: string,
    username: string,
    password: string,
    persistenceMode: SourcePersistenceMode,
    vaultPassphrase?: string
  ) => Promise<boolean>;
  onAddM3uUrl: (
    name: string,
    url: string,
    persistenceMode: SourcePersistenceMode,
    vaultPassphrase?: string
  ) => Promise<boolean>;
  onImportM3uFile: (
    name: string,
    content: string,
    persistenceMode: SourcePersistenceMode,
    vaultPassphrase?: string
  ) => Promise<boolean>;
  onImportShortcutCatalog: (rawContent: string, fileName: string) => Promise<boolean>;
  onSelectPlaylist: (id: string) => void;
  onUnlockPlaylist: (id: string, vaultPassphrase: string) => Promise<boolean>;
  onEnrollBiometricUnlock: (id: string) => Promise<boolean>;
  onBiometricUnlockPlaylist: (id: string) => Promise<boolean>;
  onDeletePlaylist: (id: string) => void;
  onToggleCategoryHidden: (catId: string) => void;
  onMoveFavorite: (index: number, direction: 'up' | 'down') => void;
  onUpdateKidsProfile: (next: KidsProfileSettings) => boolean;
  onClearAllData: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  catalog,
  playlists,
  activePlaylistId,
  unlockedSourceIds,
  favoriteChannelIds,
  allChannels,
  hiddenCategoryIds,
  kidsProfile,
  capabilities,
  xtreamReport,
  sourceFeedback,
  storageError,
  connecting,
  onConnectPublicTestAccount,
  onAddXtreamSource,
  onAddM3uUrl,
  onImportM3uFile,
  onImportShortcutCatalog,
  onSelectPlaylist,
  onUnlockPlaylist,
  onEnrollBiometricUnlock,
  onBiometricUnlockPlaylist,
  onDeletePlaylist,
  onToggleCategoryHidden,
  onMoveFavorite,
  onUpdateKidsProfile,
  onClearAllData
}) => {
  const [sourceTab, setSourceTab] = useState<'xtream' | 'm3u'>('xtream');
  const [sourceName, setSourceName] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [m3uUrl, setM3uUrl] = useState('');

  const [persistenceMode, setPersistenceMode] = useState<SourcePersistenceMode>('session');
  const [vaultPassphrase, setVaultPassphrase] = useState('');

  const [unlockTargetId, setUnlockTargetId] = useState<string | null>(null);
  const [unlockPassphrase, setUnlockPassphrase] = useState('');

  const [pinInput, setPinInput] = useState('');
  const [currentPinForChange, setCurrentPinForChange] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pinMessage, setPinMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const allCategories = [
    ...catalog.liveCategories,
    ...catalog.movieCategories,
    ...catalog.seriesCategories
  ];

  const favoriteChannels = favoriteChannelIds
    .map((id) => allChannels.find((c) => c.id === id))
    .filter((c): c is LiveChannel => Boolean(c));

  const handleXtreamSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverUrl.trim() || !username.trim()) return;
    const ok = await onAddXtreamSource(
      sourceName.trim() || 'Xtream Kaynağı',
      serverUrl.trim(),
      username.trim(),
      password,
      persistenceMode,
      vaultPassphrase
    );
    if (ok) {
      setSourceName('');
      setServerUrl('');
      setUsername('');
      setPassword('');
      setVaultPassphrase('');
    }
  };

  const handleM3uUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!m3uUrl.trim()) return;
    const ok = await onAddM3uUrl(
      sourceName.trim() || 'M3U Listesi',
      m3uUrl.trim(),
      persistenceMode,
      vaultPassphrase
    );
    if (ok) {
      setSourceName('');
      setM3uUrl('');
      setVaultPassphrase('');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const ok = await onImportM3uFile(
          file.name.replace(/\.(m3u8?)$/i, ''),
          reader.result,
          persistenceMode,
          vaultPassphrase
        );
        if (ok) setVaultPassphrase('');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleUnlockSubmit = async (e: React.FormEvent, sourceId: string) => {
    e.preventDefault();
    if (!unlockPassphrase) return;
    const ok = await onUnlockPlaylist(sourceId, unlockPassphrase);
    if (ok) {
      setUnlockTargetId(null);
      setUnlockPassphrase('');
    }
  };

  const handleToggleKidsMode = () => {
    if (!kidsProfile.enabled) {
      const saved = onUpdateKidsProfile({ ...kidsProfile, enabled: true });
      if (saved) {
        setPinMessage({
          ok: true,
          text: 'Çocuk profili etkinleştirildi. Geçmiş ve devam et bölümleri filtrelendi.'
        });
      }
      return;
    }
    if (verifyKidsPin(pinInput, kidsProfile)) {
      const saved = onUpdateKidsProfile({ ...kidsProfile, enabled: false });
      setPinInput('');
      if (saved) setPinMessage({ ok: true, text: 'Çocuk profili kapatıldı.' });
    } else {
      setPinMessage({
        ok: false,
        text: 'Hatalı PIN. Çocuk profilini kapatmak için geçerli PIN girin.'
      });
    }
  };

  const handleChangePin = () => {
    const res = changeKidsPinSecure(currentPinForChange, newPin, kidsProfile);
    if (!res.ok) {
      setPinMessage({ ok: false, text: res.error });
      return;
    }
    const saved = onUpdateKidsProfile(res.next);
    if (!saved) {
      setPinMessage({ ok: false, text: 'Yeni PIN tarayıcı depolamasına kaydedilemedi.' });
      return;
    }
    setCurrentPinForChange('');
    setNewPin('');
    setPinMessage({ ok: true, text: 'Çocuk profili PIN kodu doğrulandı ve güncellendi.' });
  };

  const mixedWarning = serverUrl ? isMixedContentRisk(serverUrl) : false;
  const acct = catalog.accountInfo;

  return (
    <div>
      {storageError && (
        <div
          role="alert"
          className="panel"
          style={{
            borderColor: 'rgba(244, 63, 94, 0.5)',
            background: 'rgba(244, 63, 94, 0.14)',
            fontSize: '0.84rem'
          }}
        >
          <strong>Depolama Hatası:</strong> {storageError}
        </div>
      )}

      {/* iPhone 15 Plus Hybrid PWA + Apple Shortcuts + VLC/Outplayer Card */}
      <section
        className="panel"
        style={{
          borderColor: 'var(--border-strong)',
          background:
            'radial-gradient(circle at 95% 10%, rgba(20, 224, 210, 0.13), transparent 55%), var(--bg-surface)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
            <ShieldCheck size={17} color="var(--accent)" />
            <span>iPhone Hibrit Mod (Ana Ekran PWA + Kısayollar + VLC / Outplayer)</span>
          </h4>
          <span className={`badge ${capabilities.standalonePwa ? 'accent' : ''}`}>
            {capabilities.standalonePwa
              ? 'Tam Ekran Uygulama Modu Aktif'
              : 'Safari Sekmesi (Paylaş → Ana Ekrana Ekle)'}
          </span>
        </div>
        <p style={{ margin: '0 0 12px', fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          Haftalık imza, SideStore veya VPN olmadan HTTP IPTV sağlayıcınızı kullanmak için:
          <strong> 1)</strong> Kısayol ile kataloğu iPhone <em>Dosyalar</em> uygulamasına indirin,{' '}
          <strong>2)</strong> <code>nova-katalog.json</code> dosyasını aşağıdan yükleyin (IndexedDB’de kalıcı saklanır, şifre içermez),{' '}
          <strong>3)</strong> Kanal veya filme dokunup <strong>VLC / Outplayer</strong> ile tam ekran (932 pt) açın.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <label className="btn-primary" style={{ display: 'inline-flex', cursor: 'pointer' }}>
            <Upload size={16} />
            <span>{connecting ? 'Yükleniyor...' : 'Kısayol Kataloğu Yükle (nova-katalog.json)'}</span>
            <input
              type="file"
              accept=".json,.m3u,.m3u8,application/json,text/plain"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                  const content = typeof reader.result === 'string' ? reader.result : '';
                  void onImportShortcutCatalog(content, file.name);
                };
                reader.readAsText(file);
                e.target.value = '';
              }}
            />
          </label>
          <a
            href="shortcuts://run-shortcut?name=NOVA%20TV%20Katalog%20Guncelle"
            className="btn-ghost"
            style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 7 }}
          >
            <RefreshCw size={15} />
            <span>iPhone Kısayolunu Çalıştır</span>
          </a>
        </div>
      </section>

      {/* Real Xtream Account Info Panel (Shown when connected to an Xtream source) */}
      {acct && (
        <section className="panel">
          <h4 style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <UserCheck size={16} color="var(--accent)" /> Xtream Hesap Bilgileri ({catalog.sourceName})
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10, fontSize: '0.83rem' }}>
            {acct.status && (
              <div>
                Hesap Durumu: <strong style={{ color: 'var(--success)' }}>{acct.status}</strong>
              </div>
            )}
            <div>
              Üyelik Bitiş Tarihi:{' '}
              <strong>
                {acct.isUnlimited
                  ? 'Sınırsız / Belirtilmemiş'
                  : acct.expDateEpochSec
                    ? new Date(acct.expDateEpochSec * 1000).toLocaleDateString('tr-TR')
                    : 'Sağlayıcı belirtmedi'}
              </strong>
            </div>
            {acct.remainingDays !== null && acct.remainingDays !== undefined && (
              <div>
                Kalan Gün:{' '}
                <strong style={{ color: acct.remainingDays <= 7 ? 'var(--warning)' : 'var(--accent)' }}>
                  {acct.remainingDays >= 0 ? `${acct.remainingDays} gün` : 'Süresi Dolmuş'}
                </strong>
              </div>
            )}
            {acct.maxConnections !== null && acct.maxConnections !== undefined && (
              <div>
                Maksimum Bağlantı: <strong>{acct.maxConnections}</strong>
              </div>
            )}
            {acct.activeConnections !== null && acct.activeConnections !== undefined && (
              <div>
                Aktif Bağlantı: <strong>{acct.activeConnections}</strong>
              </div>
            )}
            {acct.serverProtocol && (
              <div>
                Sunucu Protokolü: <strong>{acct.serverProtocol.toUpperCase()}</strong>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Public Test Server Card */}
      <section className="panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <h4 style={{ marginBottom: 4 }}>Açık Xtream Test Sunucusu (75 sn Zaman Aşımı)</h4>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
              {PUBLIC_TEST_ACCOUNT.serverUrl} • Kullanıcı: demo (doğrulama sonrası yalnızca oturum belleğine alınır)
            </p>
          </div>
          <button
            type="button"
            className="btn-primary"
            disabled={connecting}
            onClick={onConnectPublicTestAccount}
          >
            <RefreshCw size={16} />
            <span>{connecting ? 'Bağlanıyor (en fazla 75 sn)...' : 'Test Sunucusuna Bağlan'}</span>
          </button>
        </div>

        {xtreamReport && (
          <div
            style={{
              marginTop: 12,
              padding: 12,
              borderRadius: 12,
              background: xtreamReport.ok ? 'rgba(16, 185, 129, 0.12)' : 'rgba(245, 158, 11, 0.12)',
              border: `1px solid ${xtreamReport.ok ? 'rgba(16,185,129,0.35)' : 'rgba(245,158,11,0.35)'}`,
              fontSize: '0.82rem'
            }}
          >
            <strong>{xtreamReport.message}</strong> ({Math.round(xtreamReport.elapsedMs)} ms)
            {xtreamReport.ok ? (
              <div style={{ marginTop: 4, color: 'var(--text-secondary)' }}>
                Canlı: {xtreamReport.liveCategoryCount} kat. / {xtreamReport.liveStreamCount} kanal • Film:{' '}
                {xtreamReport.vodCategoryCount} kat. / {xtreamReport.vodStreamCount} yapım • Dizi:{' '}
                {xtreamReport.seriesCategoryCount} kat. / {xtreamReport.seriesCount} dizi
              </div>
            ) : (
              <div style={{ marginTop: 4, color: 'var(--text-secondary)' }}>
                Durum kodu: <code>{xtreamReport.status}</code>. Doğrulanmayan kaynak kaydedilmedi.
              </div>
            )}
          </div>
        )}
      </section>

      {/* Source Manager */}
      <section className="panel">
        <h4>Yayın Kaynakları (12+ Karakter Şifreli Kasa & Biyometrik PRF)</h4>
        <p style={{ margin: '0 0 12px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
          Kimlik bilgileri bağlantı ve hesap durumu (`user_info.auth` / `status`) doğrulanmadan işlenmez; hiçbir zaman açık anahtar veya düz metin olarak saklanmaz.
        </p>

        <div className="pill-row">
          <button type="button" className={`pill${sourceTab === 'xtream' ? ' active' : ''}`} onClick={() => setSourceTab('xtream')}>
            Xtream Codes API
          </button>
          <button type="button" className={`pill${sourceTab === 'm3u' ? ' active' : ''}`} onClick={() => setSourceTab('m3u')}>
            M3U / M3U8 URL veya Dosya
          </button>
        </div>

        <div
          style={{
            padding: '12px',
            borderRadius: 12,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            marginBottom: 12
          }}
        >
          <div style={{ fontSize: '0.8rem', fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
            <KeyRound size={15} color="var(--accent)" />
            <span>Kimlik Bilgisi Saklama Modu</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn-ghost${persistenceMode === 'session' ? ' active' : ''}`}
              onClick={() => setPersistenceMode('session')}
            >
              Yalnızca Bu Oturum (RAM — Tarayıcıya Kaydetme)
            </button>
            <button
              type="button"
              className={`btn-ghost${persistenceMode === 'encrypted' ? ' active' : ''}`}
              disabled={!capabilities.webCryptoSupported}
              onClick={() => setPersistenceMode('encrypted')}
            >
              <Lock size={14} /> AES-256-GCM Şifreli Kasa
            </button>
          </div>

          {persistenceMode === 'encrypted' && (
            <div className="field" style={{ marginTop: 10, marginBottom: 0 }}>
              <label>
                Kasa Parolası (PBKDF2-SHA256 + AES-256-GCM için en az {MIN_VAULT_PASSPHRASE_LENGTH} karakter — kaydedilmez)
              </label>
              <input
                type="password"
                minLength={MIN_VAULT_PASSPHRASE_LENGTH}
                value={vaultPassphrase}
                onChange={(e) => setVaultPassphrase(e.target.value)}
                placeholder={`En az ${MIN_VAULT_PASSPHRASE_LENGTH} karakterli kasa parolası...`}
                autoComplete="new-password"
              />
            </div>
          )}
        </div>

        {sourceFeedback && (
          <div
            role="status"
            style={{
              marginBottom: 12,
              padding: '10px 12px',
              borderRadius: 11,
              fontSize: '0.82rem',
              background: sourceFeedback.ok ? 'rgba(16, 185, 129, 0.14)' : 'rgba(244, 63, 94, 0.14)',
              border: `1px solid ${sourceFeedback.ok ? 'rgba(16,185,129,0.4)' : 'rgba(244,63,94,0.4)'}`
            }}
          >
            {sourceFeedback.text}
          </div>
        )}

        {sourceTab === 'xtream' ? (
          <form onSubmit={handleXtreamSubmit}>
            <div className="field">
              <label>Kaynak Adı</label>
              <input value={sourceName} onChange={(e) => setSourceName(e.target.value)} placeholder="Örn: Kişisel Listem" />
            </div>
            <div className="field">
              <label>Sunucu URL (HTTPS önerilir)</label>
              <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="https://..." />
            </div>
            {mixedWarning && (
              <p style={{ fontSize: '0.78rem', color: 'var(--warning)', marginTop: 0 }}>
                Uyarı: HTTPS uygulama içinden HTTP sunucuya yapılan doğrudan tarayıcı istekleri Mixed Content politikası nedeniyle engellenir.
              </p>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Kullanıcı Adı</label>
                <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
              </div>
              <div className="field">
                <label>Şifre</label>
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              </div>
            </div>
            <button type="submit" className="btn-primary" disabled={connecting}>
              <Plus size={16} />
              <span>{connecting ? 'Doğrulanıyor...' : 'Bağlantıyı Doğrula ve Ekle'}</span>
            </button>
          </form>
        ) : (
          <div>
            <form onSubmit={handleM3uUrlSubmit} style={{ marginBottom: 12 }}>
              <div className="field">
                <label>Liste Adı</label>
                <input value={sourceName} onChange={(e) => setSourceName(e.target.value)} placeholder="Örn: Açık M3U8" />
              </div>
              <div className="field">
                <label>M3U / M3U8 URL</label>
                <input value={m3uUrl} onChange={(e) => setM3uUrl(e.target.value)} placeholder="https://.../playlist.m3u8" autoComplete="off" />
              </div>
              <button type="submit" className="btn-primary" disabled={connecting}>
                <Plus size={16} />
                <span>{connecting ? 'Doğrulanıyor...' : 'URL Doğrula ve Yükle'}</span>
              </button>
            </form>
            <label className="btn-ghost" style={{ display: 'inline-flex' }}>
              <Upload size={16} />
              <span>Cihazdan .m3u / .m3u8 Dosyası Seç</span>
              <input type="file" accept=".m3u,.m3u8,text/plain" onChange={handleFileUpload} hidden />
            </label>
          </div>
        )}

        <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {playlists.map((pl) => {
            const active = pl.id === activePlaylistId;
            const isUnlocked = unlockedSourceIds.includes(pl.id);
            const isLocked =
              pl.type !== 'demo' &&
              !pl.isPublicTestAccount &&
              Boolean(pl.encryptedVault) &&
              !isUnlocked;
            const canEnrollBio =
              pl.type !== 'demo' &&
              pl.persistenceMode === 'encrypted' &&
              isUnlocked &&
              !pl.biometricVault;

            return (
              <div
                key={pl.id}
                style={{
                  padding: '10px 12px',
                  borderRadius: 12,
                  background: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  border: `1px solid ${active ? 'var(--border-strong)' : 'var(--border-subtle)'}`
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (isLocked) {
                        setUnlockTargetId((curr) => (curr === pl.id ? null : pl.id));
                      } else {
                        onSelectPlaylist(pl.id);
                      }
                    }}
                    style={{ textAlign: 'left', flex: 1, minWidth: 160 }}
                  >
                    <strong style={{ fontSize: '0.88rem' }}>{pl.name}</strong>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                      Tip: {pl.type} •{' '}
                      {pl.type === 'demo'
                        ? 'Yerel Demo'
                        : pl.persistenceMode === 'session'
                          ? 'Oturum Belleği (RAM — Kaydedilmedi)'
                          : isLocked
                            ? 'Kilitli (AES-256-GCM)'
                            : 'Açık (AES-256-GCM)'}
                      {pl.biometricVault ? ' • Face ID / PRF Etkin' : ''}
                      {active ? ' • Aktif' : ''}
                    </div>
                  </button>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {isLocked && pl.biometricVault && (
                      <button
                        type="button"
                        className="btn-primary"
                        style={{ minHeight: 36, padding: '0 12px', fontSize: '0.8rem' }}
                        disabled={!capabilities.webAuthnSupported || connecting}
                        title={
                          capabilities.webAuthnSupported
                            ? 'Face ID / Touch ID (WebAuthn PRF) ile kilidi aç'
                            : 'WebAuthn bu çerçevede desteklenmiyor — Kasa parolası kullanın'
                        }
                        onClick={() => onBiometricUnlockPlaylist(pl.id)}
                      >
                        <Fingerprint size={15} /> Face ID ile Aç
                      </button>
                    )}

                    {isLocked && (
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => setUnlockTargetId((curr) => (curr === pl.id ? null : pl.id))}
                      >
                        <Unlock size={14} /> Parola ile Aç
                      </button>
                    )}

                    {canEnrollBio && (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={!capabilities.webAuthnSupported}
                        title={
                          capabilities.webAuthnSupported
                            ? 'iPhone Face ID / Touch ID WebAuthn PRF biyometrik kilit açmayı etkinleştir'
                            : 'Bu tarayıcı/çerçeve WebAuthn PRF desteklemiyor (Pasif — Kasa Parolası kullanılır)'
                        }
                        onClick={() => onEnrollBiometricUnlock(pl.id)}
                      >
                        <Fingerprint size={14} />
                        <span>{capabilities.webAuthnSupported ? 'Face ID / PRF Tanımla' : 'Face ID (Pasif)'}</span>
                      </button>
                    )}

                    {pl.type !== 'demo' && (
                      <button type="button" className="btn-ghost" onClick={() => onDeletePlaylist(pl.id)} aria-label="Sil">
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </div>

                {isLocked && unlockTargetId === pl.id && (
                  <form
                    onSubmit={(e) => handleUnlockSubmit(e, pl.id)}
                    style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <input
                      type="password"
                      value={unlockPassphrase}
                      onChange={(e) => setUnlockPassphrase(e.target.value)}
                      placeholder="12+ karakterli kasa parolası..."
                      autoComplete="current-password"
                      style={{
                        height: 38,
                        flex: 1,
                        minWidth: 160,
                        padding: '0 11px',
                        borderRadius: 10,
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)'
                      }}
                    />
                    <button type="submit" className="btn-primary" style={{ minHeight: 38 }} disabled={connecting}>
                      Çöz ve Bağlan
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Favorite Channel Ordering */}
      <section className="panel">
        <h4>Favori Kanalları Sırala</h4>
        {favoriteChannels.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            Henüz favori kanal eklenmedi. Canlı TV sekmesinden yıldız simgesine dokunun.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {favoriteChannels.map((ch, idx) => (
              <div
                key={ch.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 12px',
                  borderRadius: 11,
                  background: 'var(--bg-elevated)'
                }}
              >
                <span style={{ fontSize: '0.88rem', fontWeight: 600 }}>
                  {idx + 1}. {ch.name}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ minHeight: 32, padding: '0 10px' }}
                    disabled={idx === 0}
                    onClick={() => onMoveFavorite(idx, 'up')}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ minHeight: 32, padding: '0 10px' }}
                    disabled={idx === favoriteChannels.length - 1}
                    onClick={() => onMoveFavorite(idx, 'down')}
                  >
                    <ArrowDown size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Hide Unwanted Categories */}
      <section className="panel">
        <h4>Kategori Yönetimi (Gizle / Göster)</h4>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {allCategories.map((cat) => {
            const hidden = hiddenCategoryIds.includes(cat.id);
            return (
              <button
                key={cat.id}
                type="button"
                className={`btn-ghost${hidden ? '' : ' active'}`}
                onClick={() => onToggleCategoryHidden(cat.id)}
              >
                {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
                <span>{cat.name}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Kids Profile & Current-PIN Verified PIN Change */}
      <section className="panel">
        <h4 style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <Lock size={16} color="var(--accent)" /> Çocuk Profili ve Güvenli PIN Yönetimi
        </h4>
        <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: 0 }}>
          Etkinleştirildiğinde katalog, arama, izleme listesi, son izlenenler ve kaldığın yerden devam et bölümleri yalnızca çocuk içerikleriyle sınırlandırılır. Varsayılan PIN: <code>0000</code>.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          {kidsProfile.enabled && (
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              placeholder="PIN (4 rakam)"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              style={{ height: 42, width: 135, padding: '0 12px', borderRadius: 11, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)' }}
            />
          )}
          <button type="button" className="btn-primary" onClick={handleToggleKidsMode}>
            {kidsProfile.enabled ? 'PIN ile Çocuk Profilinden Çık' : 'Çocuk Profilini Etkinleştir'}
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder="Mevcut PIN"
            value={currentPinForChange}
            onChange={(e) => setCurrentPinForChange(e.target.value)}
            style={{ height: 40, width: 130, padding: '0 12px', borderRadius: 11, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)' }}
          />
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder="Yeni 4 haneli PIN"
            value={newPin}
            onChange={(e) => setNewPin(e.target.value)}
            style={{ height: 40, width: 150, padding: '0 12px', borderRadius: 11, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)' }}
          />
          <button type="button" className="btn-ghost" onClick={handleChangePin}>
            Doğrula ve PIN Değiştir
          </button>
        </div>
        {pinMessage && (
          <p
            style={{
              fontSize: '0.8rem',
              color: pinMessage.ok ? 'var(--accent)' : 'var(--danger)',
              marginBottom: 0
            }}
          >
            {pinMessage.text}
          </p>
        )}
      </section>

      {/* Device Capabilities & Privacy */}
      <section className="panel">
        <h4 style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <ShieldCheck size={16} color="var(--accent)" /> Cihaz Yetenekleri ve Güvenlik Mimarisi
        </h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))', gap: 8, fontSize: '0.8rem' }}>
          <div>Safari Native HLS: <strong>{capabilities.safariNativeHls ? 'Destekleniyor' : 'Pasif'}</strong></div>
          <div>HLS.js Motoru: <strong>{capabilities.hlsJsSupported ? 'Destekleniyor' : 'Pasif'}</strong></div>
          <div>PiP API: <strong>{capabilities.pipSupported ? 'Mevcut' : 'Pasif'}</strong></div>
          <div>AirPlay API: <strong>{capabilities.airPlaySupported ? 'Mevcut' : 'Pasif'}</strong></div>
          <div>WebAuthn PRF (Face ID): <strong>{capabilities.webAuthnSupported ? 'Aday Ortam Uygun' : 'Pasif (Parolaya Geri Döner)'}</strong></div>
          <div>PWA Standalone: <strong>{capabilities.isStandalonePwa ? 'Aktif' : 'Tarayıcı Sekmesi'}</strong></div>
          <div>Ekran: <strong>{capabilities.viewportWidth}×{capabilities.viewportHeight} (@{capabilities.dpr}x)</strong></div>
        </div>
        <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 10 }}>
          Not: Kasa şifreleme anahtarı hiçbir zaman açık saklanmaz (PBKDF2-SHA256 12+ karakter veya iPhone Secure Enclave WebAuthn PRF + HKDF-SHA256 üzerinden anlık türetilir). Yalnızca HTTP destekleyen sağlayıcılar HTTPS PWA içinden Mixed Content politikası nedeniyle doğrudan açılamaz.
        </p>
        <button type="button" className="btn-ghost" onClick={onClearAllData} style={{ color: 'var(--danger)' }}>
          <Trash2 size={15} /> Yerel Verileri Sıfırla
        </button>
      </section>
    </div>
  );
};
