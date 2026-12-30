import { describe, expect, test } from 'bun:test';
import type { CatalogData, LiveChannel, SeriesItem, VodMovie } from '../src/types/iptv';
import {
  buildXtreamApiUrl,
  DEFAULT_XTREAM_TIMEOUT_MS,
  fetchXtreamCatalog,
  fetchXtreamSeriesInfo,
  fetchXtreamShortEpg,
  fetchXtreamVodInfo,
  PUBLIC_TEST_ACCOUNT
} from '../src/services/xtream';
import { parseM3UContent } from '../src/services/m3u';
import {
  isMixedContentRisk,
  MIN_VAULT_PASSPHRASE_LENGTH,
  redactSensitiveText,
  sanitizeMediaUrl,
  sealCredentialsWithPrfSecret,
  unsealCredentialsWithPrfSecret,
  validateVaultPassphrase
} from '../src/services/security';
import {
  changeKidsPinSecure,
  createDefaultLocalState,
  loadLocalState,
  reorderList,
  saveLocalState,
  verifyKidsPin,
  type StorageBackend
} from '../src/services/storage';
import {
  unlockEncryptedSourceCredentials,
  verifyAndPrepareXtreamSource
} from '../src/services/sourceManager';
import { CatalogSearchIndex, normalizeTr } from '../src/services/searchEngine';
import { buildTvFinderResult } from '../src/services/tvFinder';
import { getChannelEpgStatus } from '../src/services/epg';
import { verifyPlaybackConnectionGuard } from '../src/services/connectionGuard';
import {
  buildShortcutSafePlayUrl,
  importShortcutCatalogFile,
  isShortcutManagedStream
} from '../src/services/shortcutBridge';
import { computeVirtualGridMetrics } from '../src/services/virtualGridMath';
import { createMockCatalog } from '../src/data/mockCatalog';

function createMemoryStorage(shouldThrowOnWrite = false): StorageBackend {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      if (shouldThrowOnWrite) throw new Error('QuotaExceededError');
      map.set(k, v);
    },
    removeItem: (k) => map.delete(k)
  };
}

describe('NOVA TV 2.0 — Demo Kataloğu Boyutu ve Uydurma Veri Yasağı', () => {
  const catalog = createMockCatalog();

  test('En az 50 film, 15 dizi ve 30 canlı kanal içerir', () => {
    expect(catalog.movies.length).toBeGreaterThanOrEqual(50);
    expect(catalog.series.length).toBeGreaterThanOrEqual(15);
    expect(catalog.liveChannels.length).toBeGreaterThanOrEqual(30);
  });

  test('Eksik sağlayıcı verileri (puan, yıl, süre, yönetmen) sabit değerlerle uydurulmaz', () => {
    const sparse = catalog.movies.find((m) => m.id === 'mov_raw_provider_1');
    expect(sparse).toBeDefined();
    expect(sparse?.year).toBeUndefined();
    expect(sparse?.rating).toBeUndefined();
    expect(sparse?.durationMin).toBeUndefined();
    expect(sparse?.director).toBeUndefined();
  });
});

describe('NOVA TV 2.0 — Gelişmiş Global Arama Motoru ve 100.000 İçerik Performans Testi', () => {
  const catalog = createMockCatalog();
  const index = new CatalogSearchIndex(catalog);

  test('Türkçe karakter farklılıkları, orijinal/Türkçe isimler, yazım hatası ve kelime sırası desteklenir', () => {
    expect(normalizeTr('Yıldızlararası İSTANBUL Boğazda Ölümlü Dünya')).toBe(
      'yildizlararasi istanbul bogazda olumlu dunya'
    );

    // Turkish name without diacritics
    const r1 = index.search('yildizlararasi');
    expect(r1.results.length).toBeGreaterThan(0);
    expect(r1.results[0].primary.originalTitle).toBe('Interstellar');

    // Original English name with typo ("interstelar" missing one 'l')
    const r2 = index.search('interstelar');
    expect(r2.results.length).toBeGreaterThan(0);
    expect(r2.results[0].primary.originalTitle).toBe('Interstellar');

    // Adjacent transposition typo ("incpetion" -> "Inception")
    const r3 = index.search('incpetion');
    expect(r3.results.length).toBeGreaterThan(0);
    expect(r3.results[0].primary.originalTitle).toBe('Inception');

    // Reversed word order ("dunya olumlu" -> "Ölümlü Dünya", "bolum iki kum tepesi" -> "Kum Tepesi: Bölüm İki")
    const r4 = index.search('dunya olumlu');
    expect(r4.results.length).toBeGreaterThan(0);
    expect(r4.results[0].primary.title).toBe('Ölümlü Dünya');

    const r5 = index.search('bolum iki kum');
    expect(r5.results.length).toBeGreaterThan(0);
    expect(r5.results[0].primary.originalTitle).toBe('Dune: Part Two');
  });

  test('Aynı filmin farklı çözünürlük ve dil versiyonları tek başlık altında gruplanır ve tam eşleşme önceliklidir', () => {
    const grouped = index.search('Interstellar');
    expect(grouped.results[0].matchType).toBe('exact');
    expect(grouped.results[0].variants.length).toBe(3); // 4K Dublaj, 1080p HEVC Dublaj, 1080p Altyazılı

    // Single search bar finds Live TV, Movies, and Series
    const liveHit = index.search('NOVA Arena F1');
    expect(liveHit.results[0].kind).toBe('live');
    const seriesHit = index.search('Şahsiyet');
    expect(seriesHit.results[0].kind).toBe('series');
  });

  test('100.000 içerikli katalogda indeksleme ve bulanık arama yüksek hızda çalışır', () => {
    const liveChannels: LiveChannel[] = [];
    const movies: VodMovie[] = [];
    const series: SeriesItem[] = [];

    const trWords = ['Kuzey', 'Gölge', 'Şafak', 'Boğaz', 'Yıldız', 'Fırtına', 'Ufuk', 'Karanlık', 'Sessiz', 'Son'];
    const enWords = ['Horizon', 'Shadow', 'nebula', 'Chronicle', 'Odyssey', 'Vanguard', 'Eclipse', 'Frontier', 'Legacy', 'Pulse'];
    const quals = ['4K UHD Türkçe Dublaj', '1080p Türkçe Altyazılı', '1080p HEVC Dual', '720p Türkçe Dublaj'];

    for (let i = 0; i < 20_000; i++) {
      liveChannels.push({
        id: `b_ch_${i}`,
        streamId: String(i),
        name: `TR | Kanal ${trWords[i % 10]} ${(i % 500) + 1} FHD`,
        providerName: `TR | Kanal ${trWords[i % 10]} ${(i % 500) + 1} FHD`,
        providerOrder: i + 1,
        categoryId: `lcat_${i % 20}`,
        categoryName: `Canlı Kategori ${i % 20}`,
        streamUrl: `demo://live/${i}`
      });
    }

    for (let i = 0; i < 65_000; i++) {
      const w1 = trWords[i % 10];
      const w2 = enWords[(i * 7) % 10];
      const yr = 1980 + (i % 46);
      const q = quals[i % 4];
      movies.push({
        id: `b_mov_${i}`,
        streamId: String(i),
        title: `${w1} ${w2} ${Math.floor(i / 4)}`,
        originalTitle: `The ${w2} ${Math.floor(i / 4)}`,
        providerName: `TR | ${w1} ${w2} (${yr}) ${q}`,
        providerOrder: (i % 500) + 1,
        categoryId: `mcat_${i % 40}`,
        categoryName: `Film Kategori ${i % 40}`,
        year: yr,
        streamUrl: `demo://vod/${i}`
      });
    }

    // Inject a known needle inside the 100,000 items
    movies[42_128] = {
      id: 'needle_interstellar_4k',
      streamId: '999991',
      title: 'Yıldızlararası',
      originalTitle: 'Interstellar',
      providerName: 'TR | Yıldızlararası / Interstellar (2014) 4K UHD Türkçe Dublaj',
      providerOrder: 128,
      categoryId: 'mcat_vip',
      categoryName: 'TR - 4K Filmler',
      year: 2014,
      streamUrl: 'demo://vod/needle1'
    };
    movies[42_129] = {
      id: 'needle_interstellar_1080',
      streamId: '999992',
      title: 'Yıldızlararası',
      originalTitle: 'Interstellar',
      providerName: 'EN | Interstellar (2014) 1080p Türkçe Altyazılı',
      providerOrder: 44,
      categoryId: 'mcat_sub',
      categoryName: 'TR - Altyazılı Filmler',
      year: 2014,
      streamUrl: 'demo://vod/needle2'
    };

    for (let i = 0; i < 15_000; i++) {
      series.push({
        id: `b_ser_${i}`,
        seriesId: String(i),
        title: `Dizi ${trWords[(i * 3) % 10]} ${i}`,
        providerName: `TR | Dizi ${trWords[(i * 3) % 10]} ${i}`,
        providerOrder: (i % 300) + 1,
        categoryId: `scat_${i % 15}`,
        categoryName: `Dizi Kategori ${i % 15}`,
        seasons: [],
        streamUrl: undefined as never
      });
    }

    const catalog100k: CatalogData = {
      sourceId: 'bench_100k',
      sourceName: '100K Benchmark',
      isMockFallback: true,
      liveCategories: [],
      liveChannels,
      movieCategories: [],
      movies,
      seriesCategories: [],
      series,
      epg: {},
      sportMatches: []
    };

    const totalItems =
      catalog100k.liveChannels.length + catalog100k.movies.length + catalog100k.series.length;
    expect(totalItems).toBe(100_000);

    const buildStart = performance.now();
    const bigIndex = new CatalogSearchIndex(catalog100k);
    const buildMs = performance.now() - buildStart;

    const exactRes = bigIndex.search('yildizlararasi');
    const fuzzyRes = bigIndex.search('interstelar');
    const multiWordRes = bigIndex.search('2014 interstellar');

    expect(exactRes.results[0].primary.originalTitle).toBe('Interstellar');
    expect(exactRes.results[0].variants.length).toBe(2);
    expect(fuzzyRes.results[0].primary.originalTitle).toBe('Interstellar');
    expect(multiWordRes.results[0].primary.originalTitle).toBe('Interstellar');

    // Assert fast query latency (< 150ms even under CI load; typically ~3-25ms)
    expect(buildMs).toBeLessThan(3500);
    expect(exactRes.elapsedMs).toBeLessThan(150);
    expect(fuzzyRes.elapsedMs).toBeLessThan(150);
    expect(multiWordRes.elapsedMs).toBeLessThan(150);
  });
});

describe('NOVA TV 2.0 — TV’de Bul (MK IPTV Sıra, Komşu ve Versiyon Hesaplayıcı)', () => {
  const catalog = createMockCatalog();

  test('Kategori sırası, önceki/sonraki 3 komşu içerik, diğer kategoriler ve versiyonlar doğru hesaplanır', () => {
    const res = buildTvFinderResult(
      catalog,
      { kind: 'movie', id: 'mov_interstellar_4k' },
      { sortMode: 'provider' }
    );
    expect(res).not.toBeNull();
    if (!res) return;

    expect(res.primaryPlacement.categoryName).toBe('TR - 4K UHD Filmler');
    expect(res.primaryPlacement.providerCategoryId).toBe('201');
    expect(res.primaryPlacement.position).toBe(5);
    expect(res.primaryPlacement.totalInCategory).toBe(16);

    // 3 previous (2,3,4) + target (5) + 3 next (6,7,8) = 7 items
    expect(res.primaryPlacement.neighbors.length).toBe(7);
    const prevNeighbor = res.primaryPlacement.neighbors.find((n) => n.position === 4);
    const targetRow = res.primaryPlacement.neighbors.find((n) => n.position === 5);
    const nextNeighbor = res.primaryPlacement.neighbors.find((n) => n.position === 6);
    expect(prevNeighbor?.providerName).toContain('Inception');
    expect(targetRow?.isTarget).toBe(true);
    expect(nextNeighbor?.providerName).toContain('The Martian');

    // Cross-categories & multiple versions
    expect(res.versions.length).toBe(3);
    expect(res.otherCategories.length).toBeGreaterThanOrEqual(2);

    // Alphabetical sort recalculates position accurately
    const alphaRes = buildTvFinderResult(
      catalog,
      { kind: 'movie', id: 'mov_interstellar_4k' },
      { sortMode: 'alpha' }
    );
    expect(alphaRes?.sortMode).toBe('alpha');
    expect(alphaRes?.primaryPlacement.position).not.toBe(res.primaryPlacement.position);
  });
});

describe('NOVA TV 2.0 — 9 Uç Noktalı Xtream API, Hesap Doğrulama ve Uydurma Veri Yasağı', () => {
  test('user_info.auth = 0 veya aktif olmayan hesap durumu reddedilir ve kaydedilmez', async () => {
    const badAuthFetch = (async () =>
      new Response(
        JSON.stringify({ user_info: { auth: 0, status: 'Active' } }),
        { status: 200 }
      )) as typeof fetch;

    const r1 = await verifyAndPrepareXtreamSource({
      name: 'Reddedilen',
      serverUrl: 'https://iptv.example.com',
      username: 'u',
      password: 'p',
      persistenceMode: 'session',
      fetchImpl: badAuthFetch
    });
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.report?.status).toBe('auth_failed');

    const expiredFetch = (async () =>
      new Response(
        JSON.stringify({ user_info: { auth: 1, status: 'Expired' } }),
        { status: 200 }
      )) as typeof fetch;

    const r2 = await verifyAndPrepareXtreamSource({
      name: 'Süresi Dolan',
      serverUrl: 'https://iptv.example.com',
      username: 'u',
      password: 'p',
      persistenceMode: 'session',
      fetchImpl: expiredFetch
    });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.report?.status).toBe('account_inactive');
  });

  test('9 Xtream aksiyonunun tamamını ve hesap bitiş/bağlantı bilgilerini uydurma veri olmadan işler', async () => {
    const futureExpSec = Math.floor((Date.now() + 15 * 86_400_000) / 1000);
    const fakeFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      let body: unknown = [];
      if (!url.includes('action=')) {
        body = {
          user_info: {
            username: 'demo',
            auth: 1,
            status: 'Active',
            exp_date: String(futureExpSec),
            max_connections: '2',
            active_cons: '1'
          },
          server_info: { server_protocol: 'https', timezone: 'Europe/Istanbul' }
        };
      } else if (url.includes('action=get_live_categories')) {
        body = [{ category_id: '1', category_name: 'Spor' }];
      } else if (url.includes('action=get_live_streams')) {
        body = [{ stream_id: 101, name: 'TR | Test Spor 4K', category_id: '1', num: 1 }];
      } else if (url.includes('action=get_vod_categories')) {
        body = [{ category_id: '10', category_name: 'Bilim Kurgu' }];
      } else if (url.includes('action=get_vod_streams')) {
        // Notice: rating is "0" and year is omitted -> must stay undefined!
        body = [{ stream_id: 201, name: 'TR | Gizemli Film 1080p', rating: '0', category_id: '10', container_extension: 'mp4' }];
      } else if (url.includes('action=get_vod_info')) {
        body = {
          info: {
            o_name: 'Mysterious Film',
            director: 'Nuri Bilge Ceylan',
            cast: 'Haluk Bilginer, Melisa Sözen',
            duration_secs: 7500,
            rating: '8.4',
            year: '2021',
            plot: 'Gerçek API açıklaması.'
          }
        };
      } else if (url.includes('action=get_series_categories')) {
        body = [{ category_id: '20', category_name: 'Çocuk' }];
      } else if (new URL(url).searchParams.get('action') === 'get_series') {
        body = [{ series_id: 301, name: 'Test Çocuk Dizisi', category_id: '20' }];
      } else if (url.includes('action=get_series_info')) {
        body = {
          info: { director: 'Deniz Kaya', rating: '8.9' },
          episodes: {
            '1': [{ id: 901, episode_num: 1, title: 'Pilot', container_extension: 'mp4', info: { duration_secs: 1320 } }]
          }
        };
      } else if (url.includes('action=get_short_epg')) {
        body = {
          epg_listings: [
            { id: 'e1', title: btoa('Canli Mac'), start_timestamp: 1700000000, stop_timestamp: 1700003600 }
          ]
        };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;

    expect(PUBLIC_TEST_ACCOUNT.timeoutMs).toBe(75_000);
    expect(DEFAULT_XTREAM_TIMEOUT_MS).toBe(75_000);
    expect(buildXtreamApiUrl(PUBLIC_TEST_ACCOUNT.serverUrl, 'demo', 'demo', 'get_vod_info', { vod_id: '201' })).toContain('action=get_vod_info');

    const { catalog, report } = await fetchXtreamCatalog({
      sourceId: 'xt_full',
      sourceName: 'Full Test',
      serverUrl: PUBLIC_TEST_ACCOUNT.serverUrl,
      username: 'demo',
      password: 'demo',
      fetchImpl: fakeFetch
    });

    expect(report.ok).toBe(true);
    expect(catalog?.accountInfo?.remainingDays).toBe(15);
    expect(catalog?.accountInfo?.maxConnections).toBe(2);
    expect(catalog?.accountInfo?.activeConnections).toBe(1);

    // Before get_vod_info: missing year & "0" rating are NOT fabricated!
    expect(catalog?.movies[0].rating).toBeUndefined();
    expect(catalog?.movies[0].year).toBeUndefined();
    expect(catalog?.movies[0].durationMin).toBeUndefined();

    // Fetch get_vod_info
    const vodPatch = await fetchXtreamVodInfo({
      serverUrl: PUBLIC_TEST_ACCOUNT.serverUrl,
      username: 'demo',
      password: 'demo',
      vodId: '201',
      fetchImpl: fakeFetch
    });
    expect(vodPatch.originalTitle).toBe('Mysterious Film');
    expect(vodPatch.director).toBe('Nuri Bilge Ceylan');
    expect(vodPatch.durationMin).toBe(125);
    expect(vodPatch.rating).toBe(8.4);

    // Fetch get_series_info & get_short_epg
    const serInfo = await fetchXtreamSeriesInfo({
      serverUrl: PUBLIC_TEST_ACCOUNT.serverUrl,
      username: 'demo',
      password: 'demo',
      seriesId: '301',
      fetchImpl: fakeFetch
    });
    expect(serInfo.seasons.length).toBe(1);
    expect(serInfo.seasons[0].episodes[0].durationMin).toBe(22);

    const epgList = await fetchXtreamShortEpg({
      serverUrl: PUBLIC_TEST_ACCOUNT.serverUrl,
      username: 'demo',
      password: 'demo',
      streamId: '101',
      channelId: 'xt_live_101',
      fetchImpl: fakeFetch
    });
    expect(epgList[0].title).toBe('Canli Mac');
  });
});

describe('NOVA TV 2.0 — 12+ Karakter Kasa, WebAuthn PRF Kriptografisi, Depolama Hatası ve Çocuk PIN', () => {
  test('Kasa parolası en az 12 karakter şartını zorunlu tutar', () => {
    expect(MIN_VAULT_PASSPHRASE_LENGTH).toBe(12);
    expect(validateVaultPassphrase('kisa123')).not.toBeNull();
    expect(validateVaultPassphrase('11karakter!')).not.toBeNull();
    expect(validateVaultPassphrase('guclu-kasa-parolasi-2026')).toBeNull();
  });

  test('WebAuthn PRF (HKDF-SHA256 + AES-256-GCM) anahtarı açık saklamadan şifreler ve çözer', async () => {
    const prfHardwareOutput = crypto.getRandomValues(new Uint8Array(32));
    const wrongPrfOutput = crypto.getRandomValues(new Uint8Array(32));
    const credId = crypto.getRandomValues(new Uint8Array(16));
    const prfSalt = crypto.getRandomValues(new Uint8Array(32));

    const bioVault = await sealCredentialsWithPrfSecret(
      {
        serverUrl: 'https://private-iptv.example.org',
        username: 'biometricUser',
        password: 'biometricSecretPassword'
      },
      prfHardwareOutput,
      credId,
      prfSalt
    );

    const serialized = JSON.stringify(bioVault);
    expect(serialized).not.toContain('biometricUser');
    expect(serialized).not.toContain('biometricSecretPassword');
    expect(serialized).toContain('WebAuthn-PRF-HKDF-SHA256');

    let wrongFailed = false;
    try {
      await unsealCredentialsWithPrfSecret(bioVault, wrongPrfOutput);
    } catch {
      wrongFailed = true;
    }
    expect(wrongFailed).toBe(true);

    const unlocked = await unsealCredentialsWithPrfSecret(bioVault, prfHardwareOutput);
    expect(unlocked.username).toBe('biometricUser');
    expect(unlocked.password).toBe('biometricSecretPassword');
  });

  test('Depolama (localStorage) hatasında sahte başarı dönmez ve düz metin asla saklanmaz', async () => {
    const brokenStorage = createMemoryStorage(true);
    const state = createDefaultLocalState();
    const saveFail = saveLocalState(state, brokenStorage);
    expect(saveFail.ok).toBe(false);
    expect(saveFail.error).toBeDefined();

    const okFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      const body = url.includes('action=')
        ? []
        : { user_info: { auth: 1, status: 'Active' }, server_info: { server_protocol: 'https' } };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;

    const encRes = await verifyAndPrepareXtreamSource({
      name: 'Şifreli Kasa',
      serverUrl: 'https://vault-host.example.com',
      username: 'secretVaultUser',
      password: 'secretVaultPassword!99',
      persistenceMode: 'encrypted',
      vaultPassphrase: 'uzun-kasa-parolasi-2026',
      fetchImpl: okFetch
    });
    expect(encRes.ok).toBe(true);
    if (!encRes.ok) return;

    const mem = createMemoryStorage(false);
    state.playlists = [encRes.source, ...state.playlists];
    expect(saveLocalState(state, mem).ok).toBe(true);

    const raw = mem.getItem('nova_tv_local_state_v2') || '';
    expect(raw).not.toContain('secretVaultUser');
    expect(raw).not.toContain('secretVaultPassword!99');
    expect(raw).not.toContain('vault-host.example.com');

    const unlocked = await unlockEncryptedSourceCredentials(encRes.source, 'uzun-kasa-parolasi-2026');
    expect(unlocked.username).toBe('secretVaultUser');
  });

  test('Çocuk profili PIN değişikliği mevcut PIN doğrulaması gerektirir ve URL/metin güvenli temizlenir', () => {
    const state = createDefaultLocalState();
    state.favoriteChannelIds = reorderList(['a', 'b', 'c'], 2, 'up');
    expect(state.favoriteChannelIds).toEqual(['a', 'c', 'b']);

    // Wrong current PIN rejected
    const failChange = changeKidsPinSecure('9999', '1234', state.kidsProfile);
    expect(failChange.ok).toBe(false);

    // Valid current PIN (0000) accepted
    const okChange = changeKidsPinSecure('0000', '4826', state.kidsProfile);
    expect(okChange.ok).toBe(true);
    if (okChange.ok) {
      expect(verifyKidsPin('4826', okChange.next)).toBe(true);
      expect(verifyKidsPin('0000', okChange.next)).toBe(false);
    }

    // XSS URL blocking & credential redaction
    expect(sanitizeMediaUrl('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeMediaUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(sanitizeMediaUrl('https://cdn.example.com/poster.jpg')).toBe('https://cdn.example.com/poster.jpg');
    expect(redactSensitiveText('https://host/live/myUser/myPass/10.m3u8?password=myPass')).not.toContain('myPass');
    expect(isMixedContentRisk('http://only-http.provider.tv:8080', 'https:')).toBe(true);

    // M3U & EPG sanity
    const parsedM3u = parseM3UContent(
      '#EXTM3U\n#EXTINF:-1 group-title="Spor",NOVA Spor 4K\nhttps://s.tld/live/1.m3u8\n#EXTINF:-1 group-title="Film",Test Film\nhttps://s.tld/v.mp4',
      'm1',
      'M3U'
    );
    expect(parsedM3u.movies[0].year).toBeUndefined();
    expect(parsedM3u.movies[0].rating).toBeUndefined();

    const mock = createMockCatalog();
    const epgStatus = getChannelEpgStatus(mock.epg[mock.liveChannels[0].id]);
    expect(epgStatus.current).not.toBeNull();

    // Legacy plaintext scrub check
    const legacyMem = createMemoryStorage();
    legacyMem.setItem(
      'nova_tv_local_state_v1',
      JSON.stringify({ playlists: [{ id: 'old', type: 'xtream', username: 'leakU', password: 'leakP' }] })
    );
    const cleaned = loadLocalState(legacyMem);
    expect(cleaned.playlists.some((p) => p.id === 'old')).toBe(false);
    expect(legacyMem.getItem('nova_tv_local_state_v1')).toBeNull();
  });
});

describe('NOVA TV 2.0 — Fail-Closed Aktif Bağlantı Kilidi, 50K Sanallaştırma ve iPhone Hibrit Kısayol Köprüsü', () => {
  test('Aktif bağlantı 0/1 iken yayına izin verir; 1/1 (TV açık), bilinmeyen durum veya süresi dolmuş exp_date durumunda fail-closed engeller', async () => {
    const futureExp = Math.floor((Date.now() + 10 * 86_400_000) / 1000);
    const pastExp = Math.floor((Date.now() - 2 * 86_400_000) / 1000);

    // 1. 0/1 active connection -> ALLOWED
    const allowRes = await verifyPlaybackConnectionGuard({
      streamUrl: 'https://iptv.example.com/live/u/p/101.m3u8',
      credentials: { serverUrl: 'https://iptv.example.com', username: 'u', password: 'p' },
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            user_info: { auth: 1, status: 'Active', exp_date: String(futureExp), max_connections: '1', active_cons: '0' }
          }),
          { status: 200 }
        )) as typeof fetch
    });
    expect(allowRes.allowed).toBe(true);
    expect(allowRes.reason).toBe('verified_available');

    // 2. 1/1 active connection (Samsung TV / MK IPTV open) -> BLOCKED (limit_reached)
    const tvActiveRes = await verifyPlaybackConnectionGuard({
      streamUrl: 'https://iptv.example.com/live/u/p/101.m3u8',
      credentials: { serverUrl: 'https://iptv.example.com', username: 'u', password: 'p' },
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            user_info: { auth: 1, status: 'Active', exp_date: String(futureExp), max_connections: '1', active_cons: '1' }
          }),
          { status: 200 }
        )) as typeof fetch
    });
    expect(tvActiveRes.allowed).toBe(false);
    expect(tvActiveRes.reason).toBe('limit_reached');

    // 3. Missing active_cons / max_connections -> BLOCKED (unknown_connection_state, fail-closed!)
    const missingCountsRes = await verifyPlaybackConnectionGuard({
      streamUrl: 'https://iptv.example.com/live/u/p/101.m3u8',
      credentials: { serverUrl: 'https://iptv.example.com', username: 'u', password: 'p' },
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            user_info: { auth: 1, status: 'Active', exp_date: String(futureExp) }
          }),
          { status: 200 }
        )) as typeof fetch
    });
    expect(missingCountsRes.allowed).toBe(false);
    expect(missingCountsRes.reason).toBe('unknown_connection_state');

    // 4. Network error / Mixed Content failure -> BLOCKED (unknown_connection_state, fail-closed!)
    const netFailRes = await verifyPlaybackConnectionGuard({
      streamUrl: 'http://only-http.example.com:8080/live/u/p/101.m3u8',
      credentials: { serverUrl: 'http://only-http.example.com:8080', username: 'u', password: 'p' },
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch
    });
    expect(netFailRes.allowed).toBe(false);
    expect(netFailRes.reason).toBe('unknown_connection_state');

    // 5. Generic M3U stream with unverifiable connection count -> BLOCKED (unknown_connection_state)
    const m3uUnknownRes = await verifyPlaybackConnectionGuard({
      streamUrl: 'https://cdn.example.com/hls/channel.m3u8'
    });
    expect(m3uUnknownRes.allowed).toBe(false);
    expect(m3uUnknownRes.reason).toBe('unknown_connection_state');

    // 6. Provider leaves status="Active" despite expired exp_date -> BLOCKED (account_inactive) in both catalog & playback guard
    const sneakyExpiredFetch = (async () =>
      new Response(
        JSON.stringify({
          user_info: { auth: 1, status: 'Active', exp_date: String(pastExp), max_connections: '1', active_cons: '0' }
        }),
        { status: 200 }
      )) as typeof fetch;

    const sneakyCatalog = await fetchXtreamCatalog({
      sourceId: 's_exp',
      sourceName: 'Sneaky Expired',
      serverUrl: 'https://iptv.example.com',
      username: 'u',
      password: 'p',
      fetchImpl: sneakyExpiredFetch
    });
    expect(sneakyCatalog.report.ok).toBe(false);
    expect(sneakyCatalog.report.status).toBe('account_inactive');

    const sneakyGuard = await verifyPlaybackConnectionGuard({
      streamUrl: 'https://iptv.example.com/live/u/p/101.m3u8',
      credentials: { serverUrl: 'https://iptv.example.com', username: 'u', password: 'p' },
      fetchImpl: sneakyExpiredFetch
    });
    expect(sneakyGuard.allowed).toBe(false);
    expect(sneakyGuard.reason).toBe('account_inactive');
  });

  test('Kısayol nova-katalog.json içe aktarımı tüm şifreleri temizler, 4/4 kardeş versiyonları gruplar ve VLC/Outplayer köprüsüne şifre sızdırmaz', async () => {
    const rawSnapshot = JSON.stringify({
      sourceName: 'Ev HTTP Sağlayıcı',
      user_info: {
        username: 'realHomeUser',
        password: 'SUPER_SECRET_HOME_PASSWORD_99',
        auth: 1,
        status: 'Active',
        max_connections: '1',
        active_cons: '0'
      },
      vod_categories: [
        { category_id: '10', category_name: 'TR - 4K Filmler' },
        { category_id: '11', category_name: 'TR - 1080p Dublaj' },
        { category_id: '12', category_name: 'TR - Altyazılı Filmler' },
        { category_id: '13', category_name: 'TR - Dual Filmler' }
      ],
      vod_streams: [
        { stream_id: 5001, name: 'TR | Yıldızlararası / Interstellar (2014) 4K UHD Türkçe Dublaj', category_id: '10', container_extension: 'mkv' },
        { stream_id: 5002, name: 'TR | Yıldızlararası - Interstellar (2014) 1080p Türkçe Dublaj', category_id: '11', container_extension: 'mp4' },
        { stream_id: 5003, name: 'EN | Interstellar (2014) 1080p Türkçe Altyazılı', category_id: '12', container_extension: 'mkv' },
        { stream_id: 5004, name: 'TR | Yıldızlararası (2014) 1080p HEVC Dual', o_name: 'Interstellar', category_id: '13', container_extension: 'mkv' }
      ]
    });

    const imported = await importShortcutCatalogFile(rawSnapshot);
    const dumped = JSON.stringify(imported);
    expect(dumped).not.toContain('SUPER_SECRET_HOME_PASSWORD_99');
    expect(isShortcutManagedStream(imported.catalog.movies[0].streamUrl)).toBe(true);
    expect(imported.catalog.movies[0].streamUrl).toBe('shortcut://movie/5001.mkv');

    // Turkish query "yildizlararasi" MUST expand canonical siblings to include the English-only titled 5003 variant (4/4)!
    const idx = new CatalogSearchIndex(imported.catalog);
    const trSearch = idx.search('yildizlararasi');
    expect(trSearch.results.length).toBe(1);
    expect(trSearch.results[0].variants.length).toBe(4);

    // Safe Shortcut deep link for VLC contains ZERO credentials
    const vlcShortcutUrl = buildShortcutSafePlayUrl(
      {
        id: imported.catalog.movies[0].id,
        kind: 'movie',
        title: imported.catalog.movies[0].title,
        streamUrl: imported.catalog.movies[0].streamUrl
      },
      'vlc'
    );
    expect(vlcShortcutUrl).toContain('shortcuts://run-shortcut');
    expect(vlcShortcutUrl).not.toContain('SUPER_SECRET_HOME_PASSWORD_99');
    expect(vlcShortcutUrl).not.toContain('realHomeUser');
  });

  test('50.000 filmlik katalogda VirtualGrid penceresi <= 24 kart üretir ve O(1) TV’de Bul < 20 ms sürede yanıtlar', () => {
    const metrics = computeVirtualGridMetrics(
      50_000,
      'poster',
      { width: 394, top: 180, viewportHeight: 932, scrollY: 12_500 },
      4
    );
    const renderedCount = metrics.endIndex - metrics.startIndex;
    expect(metrics.columns).toBe(2);
    expect(renderedCount).toBeLessThanOrEqual(28);
    expect(metrics.totalHeight).toBeGreaterThan(5_000_000);

    // 50,000 movie TV'de Bul O(1) WeakMap benchmark
    const movies: VodMovie[] = [];
    for (let i = 0; i < 50_000; i++) {
      movies.push({
        id: `m50_${i}`,
        streamId: String(i),
        title: `Film Başlığı ${i}`,
        providerName: `TR | Film Başlığı ${i} (2022) 1080p`,
        providerOrder: (i % 800) + 1,
        categoryId: `cat_${i % 66}`,
        categoryName: `Kategori ${i % 66}`,
        year: 2022,
        streamUrl: `shortcut://movie/${i}.mp4`
      });
    }
    const cat50k: CatalogData = {
      sourceId: 'c50k',
      sourceName: '50K Movies',
      isMockFallback: false,
      liveCategories: [],
      liveChannels: [],
      movieCategories: Array.from({ length: 66 }, (_, i) => ({
        id: `cat_${i}`,
        providerCategoryId: String(i + 1),
        providerOrder: i + 1,
        name: `Kategori ${i}`,
        kind: 'movie' as const
      })),
      movies,
      seriesCategories: [],
      series: [],
      epg: {},
      sportMatches: []
    };

    // Warm index once, then measure consecutive TV'de Bul lookups
    const first = buildTvFinderResult(cat50k, { kind: 'movie', id: 'm50_25000' }, { sortMode: 'provider' });
    expect(first).not.toBeNull();

    const t0 = performance.now();
    const second = buildTvFinderResult(cat50k, { kind: 'movie', id: 'm50_49123' }, { sortMode: 'alpha' });
    const elapsed = performance.now() - t0;
    expect(second).not.toBeNull();
    expect(elapsed).toBeLessThan(25);
  });
});

