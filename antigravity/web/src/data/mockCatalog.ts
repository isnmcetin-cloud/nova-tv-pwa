import type {
  CatalogData,
  CategoryItem,
  EpgProgram,
  LiveChannel,
  SeriesItem,
  VodMovie
} from '../types/iptv';
import { parseProviderMediaName } from '../services/searchEngine';

function makeDynamicEpg(channelId: string, titles: [string, string, string, string]): EpgProgram[] {
  const now = Date.now();
  const hour = 3600_000;
  const startBase = Math.floor(now / hour) * hour - hour * 0.35;
  return titles.map((title, idx) => ({
    id: `${channelId}_p_${idx}`,
    channelId,
    title,
    description: `${title} — Canlı yayın akışı ve stüdyo bağlantıları.`,
    start: Math.round(startBase + idx * hour),
    end: Math.round(startBase + (idx + 1) * hour)
  }));
}

interface SeedMovieSpec {
  id: string;
  title: string;
  originalTitle?: string;
  providerName: string;
  catId: string;
  secondaryCatIds?: string[];
  year?: number;
  rating?: number;
  durationMin?: number;
  director?: string;
  cast?: string[];
  genres?: string[];
  description?: string;
  daysAgo?: number;
  accentColor: string;
  isKidsSafe?: boolean;
}

export function createMockCatalog(): CatalogData {
  const now = Date.now();
  const dayMs = 86_400_000;

  /* ===================== 1. LIVE TV (34 CHANNELS, 7 CATEGORIES) ===================== */
  const liveCategories: CategoryItem[] = [
    { id: 'cat_ulusal', providerCategoryId: '101', providerOrder: 1, name: 'TR - Ulusal Kanallar', kind: 'live' },
    { id: 'cat_spor', providerCategoryId: '102', providerOrder: 2, name: 'TR - Spor & Canlı Maç', kind: 'live', isSports: true },
    { id: 'cat_haber', providerCategoryId: '103', providerOrder: 3, name: 'TR - Haber & Ekonomi', kind: 'live' },
    { id: 'cat_sinema', providerCategoryId: '104', providerOrder: 4, name: 'TR - Sinema & Loca', kind: 'live' },
    { id: 'cat_belgesel', providerCategoryId: '105', providerOrder: 5, name: 'TR - Belgesel & Bilim', kind: 'live' },
    { id: 'cat_yasam', providerCategoryId: '106', providerOrder: 6, name: 'TR - Müzik & Kültür', kind: 'live' },
    { id: 'cat_cocuk', providerCategoryId: '107', providerOrder: 7, name: 'TR - Çocuk & Aile', kind: 'live', isKidsSafe: true }
  ];

  const liveCatLookup = new Map(liveCategories.map((c) => [c.id, c]));
  const rawChannelDefs: Array<{
    id: string;
    providerName: string;
    name: string;
    catId: string;
    quality: string;
    accent: string;
    epgTitles: [string, string, string, string];
  }> = [
    // Ulusal (6)
    { id: 'ch_ulusal_1', providerName: 'TR | NOVA 1 4K UHD', name: 'NOVA 1 4K', catId: 'cat_ulusal', quality: '4K', accent: '#14E0D2', epgTitles: ['Ana Haber Bülteni', 'İstanbul Hikayeleri', 'Gece Stüdyosu', 'Kültür Seçkisi'] },
    { id: 'ch_ulusal_2', providerName: 'TR | NOVA 1 FHD', name: 'NOVA 1 FHD', catId: 'cat_ulusal', quality: '1080p', accent: '#14E0D2', epgTitles: ['Ana Haber Bülteni', 'İstanbul Hikayeleri', 'Gece Stüdyosu', 'Kültür Seçkisi'] },
    { id: 'ch_ulusal_3', providerName: 'TR | NOVA Prime FHD', name: 'NOVA Prime', catId: 'cat_ulusal', quality: '1080p', accent: '#38BDF8', epgTitles: ['Günün Özeti', 'Kuzey Işıkları', 'Klasik Kuşak', 'Gece Belgeseli'] },
    { id: 'ch_ulusal_4', providerName: 'TR | Anadolu TV FHD', name: 'Anadolu TV', catId: 'cat_ulusal', quality: '1080p', accent: '#2DD4BF', epgTitles: ['Yörelerden Sesler', 'Akşam Sohbeti', 'Anadolu Mutfağı', 'Gece Türküleri'] },
    { id: 'ch_ulusal_5', providerName: 'TR | Boğaziçi TV FHD', name: 'Boğaziçi TV', catId: 'cat_ulusal', quality: '1080p', accent: '#0EA5E9', epgTitles: ['Kent Günlüğü', 'Boğaz Hattı', 'Sinema Saati', 'Gece Hattı'] },
    { id: 'ch_ulusal_6', providerName: 'TR | Ege Ekranı HD', name: 'Ege Ekranı', catId: 'cat_ulusal', quality: '720p', accent: '#22D3EE', epgTitles: ['Kıyıdan Haberler', 'Zeytin Dalı', 'Ege Akşamları', 'Deniz Rüzgarı'] },
    // Spor (7)
    { id: 'ch_spor_1', providerName: 'TR | NOVA Spor 1 4K HDR', name: 'NOVA Spor 1 4K', catId: 'cat_spor', quality: '4K', accent: '#10B981', epgTitles: ['Süper Lig Canlı: Derbi Özel', 'Maç Sonu Taktik Analiz', 'Avrupa Özetleri', 'Spor Gecesi'] },
    { id: 'ch_spor_2', providerName: 'TR | NOVA Spor 1 FHD', name: 'NOVA Spor 1 FHD', catId: 'cat_spor', quality: '1080p', accent: '#10B981', epgTitles: ['Süper Lig Canlı: Derbi Özel', 'Maç Sonu Taktik Analiz', 'Avrupa Özetleri', 'Spor Gecesi'] },
    { id: 'ch_spor_3', providerName: 'TR | NOVA Spor 2 FHD', name: 'NOVA Spor 2', catId: 'cat_spor', quality: '1080p', accent: '#059669', epgTitles: ['Premier League Canlı', 'Gol Kuşağı', 'Haftanın Panoraması', 'Futbol Arşivi'] },
    { id: 'ch_spor_4', providerName: 'TR | NOVA Arena F1 4K', name: 'NOVA Arena F1', catId: 'cat_spor', quality: '4K', accent: '#06B6D4', epgTitles: ['Formula 1 Sıralama Turları', 'Paddock Raporu', ' Telemetri Analizi', 'Klasik Yarışlar'] },
    { id: 'ch_spor_5', providerName: 'TR | NOVA Parke Basketbol FHD', name: 'NOVA Parke', catId: 'cat_spor', quality: '1080p', accent: '#F59E0B', epgTitles: ['EuroLeague Haftanın Maçı', 'Potanın Nabzı', 'NBA Özetleri', 'Parke Klasikleri'] },
    { id: 'ch_spor_6', providerName: 'TR | NOVA Kort Tenis FHD', name: 'NOVA Kort', catId: 'cat_spor', quality: '1080p', accent: '#34D399', epgTitles: ['Grand Slam Merkez Kort', 'Maç Analizi', 'Kort Günlüğü', 'Final Arşivi'] },
    { id: 'ch_spor_7', providerName: 'TR | NOVA Ekstrem Spor HD', name: 'NOVA Ekstrem', catId: 'cat_spor', quality: '720p', accent: '#14B8A6', epgTitles: ['Alpler Kış Serisi', 'Ralli Günlüğü', 'Okyanus Yelken', 'Dağcılık Notları'] },
    // Haber (5)
    { id: 'ch_haber_1', providerName: 'TR | NOVA Haber 24 FHD', name: 'NOVA Haber 24', catId: 'cat_haber', quality: '1080p', accent: '#EF4444', epgTitles: ['Saat Başı Gündem', 'Dünya Masası', 'Ankara Kulisi', 'Gece Bülteni'] },
    { id: 'ch_haber_2', providerName: 'TR | NOVA Ekonomi & Finans FHD', name: 'NOVA Ekonomi', catId: 'cat_haber', quality: '1080p', accent: '#F97316', epgTitles: ['Piyasalar Canlı', 'Küresel Analiz', 'Teknoloji Ekonomisi', 'Kapanış Raporu'] },
    { id: 'ch_haber_3', providerName: 'TR | Küresel Gündem FHD', name: 'Küresel Gündem', catId: 'cat_haber', quality: '1080p', accent: '#3B82F6', epgTitles: ['Avrupa Bülteni', 'Asya Pasifik Raporu', 'Diplomasi Saati', 'Basın Özeti'] },
    { id: 'ch_haber_4', providerName: 'TR | Teknoloji & Bilim Haber HD', name: 'Tekno Haber', catId: 'cat_haber', quality: '720p', accent: '#06B6D4', epgTitles: ['Yapay Zeka Gündemi', 'Uzay Sanayii', 'Siber Güvenlik', 'Donanım İnceleme'] },
    { id: 'ch_haber_5', providerName: 'TR | Hava & Denizcilik Raporu HD', name: 'Meteoroloji TV', catId: 'cat_haber', quality: '720p', accent: '#38BDF8', epgTitles: ['Marmara Hava Tahmini', 'Denizcilik Raporu', 'İklim Dosyası', 'Avrupa Radar'] },
    // Sinema (5)
    { id: 'ch_sinema_1', providerName: 'TR | NOVA Loca 1 4K UHD', name: 'NOVA Loca 1 4K', catId: 'cat_sinema', quality: '4K', accent: '#F59E0B', epgTitles: ['Yıldızlararası Gösterim', 'Gölge Hattı', 'Yönetmen Seçkisi', 'Gece Sineması'] },
    { id: 'ch_sinema_2', providerName: 'TR | NOVA Loca 2 Bilim Kurgu FHD', name: 'NOVA Loca Bilim Kurgu', catId: 'cat_sinema', quality: '1080p', accent: '#0EA5E9', epgTitles: ['Yörünge 9', 'Zaman Kırılması', 'Mars Kolonisi', 'Siber Şehir'] },
    { id: 'ch_sinema_3', providerName: 'TR | NOVA Loca 3 Aksiyon FHD', name: 'NOVA Loca Aksiyon', catId: 'cat_sinema', quality: '1080p', accent: '#EF4444', epgTitles: ['Hız Sınırı', 'Kuzey Operasyonu', 'Son Kurye', 'Gece Takibi'] },
    { id: 'ch_sinema_4', providerName: 'TR | NOVA Yeşilçam Klasik FHD', name: 'NOVA Klasik Sinema', catId: 'cat_sinema', quality: '1080p', accent: '#D97706', epgTitles: ['Selvi Boylum Al Yazmalım', 'Hababam Sınıfı', 'Neşeli Günler', 'Eşkıya'] },
    { id: 'ch_sinema_5', providerName: 'TR | NOVA Festival Sineması FHD', name: 'NOVA Festival', catId: 'cat_sinema', quality: '1080p', accent: '#14B8A6', epgTitles: ['Kış Uykusu', 'Uzak', 'Cannes Seçkisi', 'Kısa Film Kuşağı'] },
    // Belgesel (5)
    { id: 'ch_belgesel_1', providerName: 'TR | NOVA Doğa 4K UHD', name: 'NOVA Doğa 4K', catId: 'cat_belgesel', quality: '4K', accent: '#10B981', epgTitles: ['Derin Okyanuslar', 'Anadolu Yaban Hayatı', 'Yağmur Ormanları', 'Kutup Kışı'] },
    { id: 'ch_belgesel_2', providerName: 'TR | NOVA Kozmos & Uzay 4K', name: 'NOVA Kozmos 4K', catId: 'cat_belgesel', quality: '4K', accent: '#38BDF8', epgTitles: ['James Webb Keşifleri', 'Kara Deliklerin Sırları', 'Exoplanet Avcıları', 'Ay Üssü'] },
    { id: 'ch_belgesel_3', providerName: 'TR | NOVA Tarih & Arkeoloji FHD', name: 'NOVA Tarih', catId: 'cat_belgesel', quality: '1080p', accent: '#F59E0B', epgTitles: ['Göbeklitepe Sıfır Noktası', 'İpek Yolu', 'Antik Limanlar', 'Harita Tarihi'] },
    { id: 'ch_belgesel_4', providerName: 'TR | NOVA Mühendislik FHD', name: 'NOVA Mühendislik', catId: 'cat_belgesel', quality: '1080p', accent: '#06B6D4', epgTitles: ['Dev Köprüler', 'Yüksek Hızlı Trenler', 'Yenilenebilir Enerji', 'Havacılık'] },
    { id: 'ch_belgesel_5', providerName: 'TR | NOVA Denizler & Keşif HD', name: 'NOVA Denizler', catId: 'cat_belgesel', quality: '720p', accent: '#22D3EE', epgTitles: ['Akdeniz Resifleri', 'Batık Gemiler', 'Mercan Üçgeni', 'Okyanus Akıntıları'] },
    // Müzik & Kültür (3)
    { id: 'ch_yasam_1', providerName: 'TR | NOVA Akustik Konser FHD', name: 'NOVA Akustik', catId: 'cat_yasam', quality: '1080p', accent: '#2DD4BF', epgTitles: ['Canlı Stüdyo Performans', 'Caz Gecesi', 'Senfoni Kayıtları', 'Akustik Seçki'] },
    { id: 'ch_yasam_2', providerName: 'TR | NOVA Gastronomi FHD', name: 'NOVA Gastronomi', catId: 'cat_yasam', quality: '1080p', accent: '#F97316', epgTitles: ['Gaziantep Mutfağı', 'Ege Zeytinyağlıları', 'Dünya Sokak Lezzetleri', 'Kahve Kültürü'] },
    { id: 'ch_yasam_3', providerName: 'TR | NOVA Mimari & Tasarım HD', name: 'NOVA Tasarım', catId: 'cat_yasam', quality: '720p', accent: '#38BDF8', epgTitles: ['İskandinav Mimarisi', 'Modern Müze Yapıları', 'Endüstriyel Tasarım', 'Kent Meydanları'] },
    // Çocuk (3)
    { id: 'ch_cocuk_1', providerName: 'TR | NOVA Minik FHD', name: 'NOVA Minik', catId: 'cat_cocuk', quality: '1080p', accent: '#34D399', epgTitles: ['Mavi Bulutun Maceraları', 'Neşeli Orman', 'Şarkılı Oyunlar', 'Uyku Masalları'] },
    { id: 'ch_cocuk_2', providerName: 'TR | NOVA Bilim Çocuk FHD', name: 'NOVA Bilim Çocuk', catId: 'cat_cocuk', quality: '1080p', accent: '#60A5FA', epgTitles: ['Gezegenleri Tanıyalım', 'Eğlenceli Deneyler', 'Robot Atölyesi', 'Doğa Dedektifleri'] },
    { id: 'ch_cocuk_3', providerName: 'TR | NOVA Animasyon Kulübü FHD', name: 'NOVA Animasyon', catId: 'cat_cocuk', quality: '1080p', accent: '#2DD4BF', epgTitles: ['Küçük Kaşif Atlas', 'Kayıp Ada', 'Uçan Bisiklet', 'Yıldız Tozu'] }
  ];

  const liveCatCounter = new Map<string, number>();
  const epg: Record<string, EpgProgram[]> = {};
  const liveChannels: LiveChannel[] = rawChannelDefs.map((def, idx) => {
    const cat = liveCatLookup.get(def.catId)!;
    const order = (liveCatCounter.get(def.catId) ?? 0) + 1;
    liveCatCounter.set(def.catId, order);
    const parsed = parseProviderMediaName(def.providerName);
    epg[def.id] = makeDynamicEpg(def.id, def.epgTitles);
    return {
      id: def.id,
      streamId: String(1000 + idx),
      name: def.name,
      providerName: def.providerName,
      providerOrder: order,
      categoryId: def.catId,
      providerCategoryId: cat.providerCategoryId,
      categoryName: cat.name,
      streamUrl: `demo://live/${def.id}`,
      number: idx + 1,
      addedAt: now - (35 - idx) * dayMs,
      isKidsSafe: Boolean(cat.isKidsSafe),
      isSports: Boolean(cat.isSports),
      qualityHint: def.quality,
      versionTag: parsed.versionTag,
      accentColor: def.accent
    };
  });

  /* ===================== 2. VOD MOVIES (58 MOVIES, 6 CATEGORIES) ===================== */
  const movieCategories: CategoryItem[] = [
    { id: 'mcat_4k', providerCategoryId: '201', providerOrder: 1, name: 'TR - 4K UHD Filmler', kind: 'movie' },
    { id: 'mcat_dublaj', providerCategoryId: '202', providerOrder: 2, name: 'TR - Türkçe Dublaj Filmler', kind: 'movie' },
    { id: 'mcat_altyazi', providerCategoryId: '203', providerOrder: 3, name: 'TR - Türkçe Altyazılı Filmler', kind: 'movie' },
    { id: 'mcat_yerli', providerCategoryId: '204', providerOrder: 4, name: 'TR - Yerli Sinema', kind: 'movie' },
    { id: 'mcat_belgesel', providerCategoryId: '205', providerOrder: 5, name: 'TR - Belgesel Filmler', kind: 'movie' },
    { id: 'mcat_kids', providerCategoryId: '206', providerOrder: 6, name: 'TR - Çocuk & Animasyon', kind: 'movie', isKidsSafe: true }
  ];
  const movieCatLookup = new Map(movieCategories.map((c) => [c.id, c]));

  const movieSpecs: SeedMovieSpec[] = [
    // TR - 4K UHD Filmler (16 items — includes Inception -> Interstellar -> The Martian sequence!)
    { id: 'mov_blade2049_4k', title: 'Bıçak Sırtı 2049', originalTitle: 'Blade Runner 2049', providerName: 'TR | Blade Runner 2049 (2017) 4K UHD Dual', catId: 'mcat_4k', year: 2017, rating: 8.0, durationMin: 164, director: 'Denis Villeneuve', cast: ['Ryan Gosling', 'Harrison Ford', 'Ana de Armas'], genres: ['Bilim Kurgu', 'Gizem'], description: 'Genç bir Blade Runner, toplumu kaosa sürükleyebilecek uzun süredir gömülü bir sırrı ortaya çıkarır.', daysAgo: 20, accentColor: '#0EA5E9' },
    { id: 'mov_arrival_4k', title: 'Geliş', originalTitle: 'Arrival', providerName: 'TR | Geliş / Arrival (2016) 4K UHD Türkçe Dublaj', catId: 'mcat_4k', year: 2016, rating: 7.9, durationMin: 116, director: 'Denis Villeneuve', cast: ['Amy Adams', 'Jeremy Renner', 'Forest Whitaker'], genres: ['Bilim Kurgu', 'Dram'], description: 'Gizemli uzay araçları Dünya’ya indiğinde, dilbilimci Louise Banks iletişim kurmak üzere göreve çağrılır.', daysAgo: 18, accentColor: '#14E0D2' },
    { id: 'mov_gravity_4k', title: 'Yerçekimi', originalTitle: 'Gravity', providerName: 'TR | Gravity (2013) 4K UHD Türkçe Dublaj', catId: 'mcat_4k', year: 2013, rating: 7.7, durationMin: 91, director: 'Alfonso Cuarón', cast: ['Sandra Bullock', 'George Clooney'], genres: ['Bilim Kurgu', 'Gerilim'], description: 'Uzay yürüyüşü sırasında yaşanan kaza sonrası iki astronot yörüngede hayatta kalma mücadelesi verir.', daysAgo: 17, accentColor: '#38BDF8' },
    { id: 'mov_inception_4k', title: 'Başlangıç', originalTitle: 'Inception', providerName: 'TR | Başlangıç / Inception (2010) 4K UHD Türkçe Dublaj', catId: 'mcat_4k', secondaryCatIds: ['mcat_dublaj'], year: 2010, rating: 8.8, durationMin: 148, director: 'Christopher Nolan', cast: ['Leonardo DiCaprio', 'Joseph Gordon-Levitt', 'Elliot Page', 'Tom Hardy'], genres: ['Bilim Kurgu', 'Aksiyon'], description: 'Rüya paylaşım teknolojisiyle bilinçaltından sır çalan Dom Cobb’a bu kez zihne bir fikir yerleştirme görevi verilir.', daysAgo: 5, accentColor: '#14E0D2' },
    { id: 'mov_interstellar_4k', title: 'Yıldızlararası', originalTitle: 'Interstellar', providerName: 'TR | Yıldızlararası / Interstellar (2014) 4K UHD Türkçe Dublaj', catId: 'mcat_4k', secondaryCatIds: ['mcat_dublaj'], year: 2014, rating: 8.7, durationMin: 169, director: 'Christopher Nolan', cast: ['Matthew McConaughey', 'Anne Hathaway', 'Jessica Chastain', 'Michael Caine'], genres: ['Bilim Kurgu', 'Macera', 'Dram'], description: 'İnsanlığın Dünya’daki geleceği tehlikeye girdiğinde bir grup kaşif, yeni bir yaşam alanı bulmak için solucan deliğinden geçerek yıldızlararası yolculuğa çıkar.', daysAgo: 1, accentColor: '#14E0D2' },
    { id: 'mov_martian_4k', title: 'Marslı', originalTitle: 'The Martian', providerName: 'TR | Marslı / The Martian (2015) 4K UHD Dual', catId: 'mcat_4k', year: 2015, rating: 8.0, durationMin: 144, director: 'Ridley Scott', cast: ['Matt Damon', 'Jessica Chastain', 'Jeff Daniels'], genres: ['Bilim Kurgu', 'Macera'], description: 'Mars görevinde şiddetli fırtına sonrası geride bırakılan astronot Mark Watney, bilimsel zekâsıyla hayatta kalmaya çalışır.', daysAgo: 6, accentColor: '#F59E0B' },
    { id: 'mov_dune1_4k', title: 'Kum Tepesi', originalTitle: 'Dune', providerName: 'TR | Kum Tepesi / Dune (2021) 4K HDR Dual', catId: 'mcat_4k', year: 2021, rating: 8.0, durationMin: 155, director: 'Denis Villeneuve', cast: ['Timothée Chalamet', 'Rebecca Ferguson', 'Oscar Isaac', 'Zendaya'], genres: ['Bilim Kurgu', 'Macera'], description: 'Paul Atreides, ailesinin ve halkının geleceğini korumak için evrendeki en tehlikeli gezegen Arrakis’e gitmek zorundadır.', daysAgo: 8, accentColor: '#F59E0B' },
    { id: 'mov_dune2_4k', title: 'Kum Tepesi: Bölüm İki', originalTitle: 'Dune: Part Two', providerName: 'TR | Kum Tepesi: Bölüm İki / Dune: Part Two (2024) 4K HDR Dual', catId: 'mcat_4k', year: 2024, rating: 8.5, durationMin: 166, director: 'Denis Villeneuve', cast: ['Timothée Chalamet', 'Zendaya', 'Rebecca Ferguson', 'Javier Bardem'], genres: ['Bilim Kurgu', 'Macera'], description: 'Paul Atreides, Fremen halkıyla birleşerek ailesini yok edenlere karşı çöl gezegeninde destansı bir yolculuğa çıkar.', daysAgo: 2, accentColor: '#F97316' },
    { id: 'mov_oppenheimer_4k', title: 'Oppenheimer', originalTitle: 'Oppenheimer', providerName: 'TR | Oppenheimer (2023) 4K UHD Dual', catId: 'mcat_4k', year: 2023, rating: 8.3, durationMin: 180, director: 'Christopher Nolan', cast: ['Cillian Murphy', 'Emily Blunt', 'Matt Damon', 'Robert Downey Jr.'], genres: ['Biyografi', 'Dram', 'Tarih'], description: 'Fizikçi J. Robert Oppenheimer’ın Manhattan Projesi kapsamındaki çalışmaları ve tarihin akışını değiştiren kararları.', daysAgo: 3, accentColor: '#F59E0B' },
    { id: 'mov_darkknight_4k', title: 'Karanlık Şövalye', originalTitle: 'The Dark Knight', providerName: 'TR | Karanlık Şövalye / The Dark Knight (2008) 4K UHD Türkçe Dublaj', catId: 'mcat_4k', year: 2008, rating: 9.0, durationMin: 152, director: 'Christopher Nolan', cast: ['Christian Bale', 'Heath Ledger', 'Aaron Eckhart', 'Gary Oldman'], genres: ['Aksiyon', 'Suç', 'Dram'], description: 'Gotham şehrinde adaleti sağlamaya çalışan Batman, kaosu temsil eden Joker ile psikolojik bir sınava girer.', daysAgo: 9, accentColor: '#0EA5E9' },
    { id: 'mov_prestige_4k', title: 'Prestij', originalTitle: 'The Prestige', providerName: 'TR | Prestij / The Prestige (2006) 4K UHD Dual', catId: 'mcat_4k', year: 2006, rating: 8.5, durationMin: 130, director: 'Christopher Nolan', cast: ['Christian Bale', 'Hugh Jackman', 'Scarlett Johansson'], genres: ['Gizem', 'Dram'], description: '19. yüzyıl Londrası’nda iki rakip illüzyonist, kusursuz sahne numarasını yaratmak için tehlikeli bir rekabete girer.', daysAgo: 12, accentColor: '#38BDF8' },
    { id: 'mov_topgun_4k', title: 'Top Gun: Maverick', originalTitle: 'Top Gun: Maverick', providerName: 'TR | Top Gun: Maverick (2022) 4K HDR Türkçe Dublaj', catId: 'mcat_4k', year: 2022, rating: 8.2, durationMin: 130, director: 'Joseph Kosinski', cast: ['Tom Cruise', 'Miles Teller', 'Jennifer Connelly'], genres: ['Aksiyon', 'Dram'], description: 'Otuz yılı aşkın hizmetin ardından Pete Maverick Mitchell, özel bir görev için genç pilotları eğitmek üzere geri döner.', daysAgo: 4, accentColor: '#06B6D4' },
    { id: 'mov_gladiator_4k', title: 'Gladyatör', originalTitle: 'Gladiator', providerName: 'TR | Gladyatör / Gladiator (2000) 4K UHD Dual', catId: 'mcat_4k', year: 2000, rating: 8.5, durationMin: 155, director: 'Ridley Scott', cast: ['Russell Crowe', 'Joaquin Phoenix', 'Connie Nielsen'], genres: ['Tarih', 'Aksiyon', 'Dram'], description: 'İhanete uğrayan Romalı general Maximus, arenada gladyatör olarak adalet arayışına çıkar.', daysAgo: 14, accentColor: '#D97706' },
    { id: 'mov_matrix_4k', title: 'Matrix', originalTitle: 'The Matrix', providerName: 'TR | Matrix / The Matrix (1999) 4K HDR Dual', catId: 'mcat_4k', year: 1999, rating: 8.7, durationMin: 136, director: 'Lana Wachowski, Lilly Wachowski', cast: ['Keanu Reeves', 'Laurence Fishburne', 'Carrie-Anne Moss'], genres: ['Bilim Kurgu', 'Aksiyon'], description: 'Bilgisayar programcısı Neo, yaşadığı gerçekliğin dev bir simülasyon olduğunu keşfeder.', daysAgo: 16, accentColor: '#10B981' },
    { id: 'mov_lotr1_4k', title: 'Yüzüklerin Efendisi: Yüzük Kardeşliği', originalTitle: 'The Lord of the Rings: The Fellowship of the Ring', providerName: 'TR | Yüzüklerin Efendisi: Yüzük Kardeşliği (2001) 4K UHD Dual', catId: 'mcat_4k', year: 2001, rating: 8.9, durationMin: 178, director: 'Peter Jackson', cast: ['Elijah Wood', 'Ian McKellen', 'Viggo Mortensen'], genres: ['Fantastik', 'Macera'], description: 'Orta Dünya’nın kaderini belirleyecek Tek Yüzük’ü yok etmek üzere dokuz yoldaş tehlikeli bir serüvene başlar.', daysAgo: 19, accentColor: '#10B981' },
    { id: 'mov_ufuk2084_4k', title: 'Ufuk Çizgisi: 2084', originalTitle: 'Horizon Line 2084', providerName: 'TR | Ufuk Çizgisi: 2084 (2026) 4K UHD Türkçe Dublaj', catId: 'mcat_4k', year: 2026, rating: 8.6, durationMin: 134, director: 'Kaan Demir', cast: ['Mert Yazıcıoğlu', 'Damla Sönmez'], genres: ['Bilim Kurgu', 'Macera'], description: 'Derin uzay istasyonundan gelen beklenmedik bir sinyal, deneyimli bir navigasyon mühendisini zamana karşı kurtarma görevine sürükler.', daysAgo: 0, accentColor: '#14E0D2' },

    // TR - Türkçe Dublaj Filmler (12 items — includes 1080p versions of grouped films!)
    { id: 'mov_interstellar_1080_dub', title: 'Yıldızlararası', originalTitle: 'Interstellar', providerName: 'TR | Yıldızlararası / Interstellar (2014) 1080p HEVC Türkçe Dublaj', catId: 'mcat_dublaj', year: 2014, rating: 8.7, durationMin: 169, director: 'Christopher Nolan', cast: ['Matthew McConaughey', 'Anne Hathaway', 'Jessica Chastain'], genres: ['Bilim Kurgu', 'Macera'], description: 'Solucan deliğinden geçen ekip insanlık için yaşanabilir yeni gezegenler arar (1080p HEVC Dublaj versiyonu).', daysAgo: 7, accentColor: '#14E0D2' },
    { id: 'mov_inception_1080_dub', title: 'Başlangıç', originalTitle: 'Inception', providerName: 'TR | Başlangıç / Inception (2010) 1080p Türkçe Dublaj', catId: 'mcat_dublaj', year: 2010, rating: 8.8, durationMin: 148, director: 'Christopher Nolan', cast: ['Leonardo DiCaprio', 'Tom Hardy'], genres: ['Bilim Kurgu', 'Aksiyon'], description: 'Bilinçaltının katmanlarında geçen yüksek gerilimli zihin operasyonu.', daysAgo: 10, accentColor: '#0EA5E9' },
    { id: 'mov_dune2_1080_dub', title: 'Kum Tepesi: Bölüm İki', originalTitle: 'Dune: Part Two', providerName: 'TR | Kum Tepesi: Bölüm İki / Dune: Part Two (2024) 1080p Türkçe Dublaj', catId: 'mcat_dublaj', year: 2024, rating: 8.5, durationMin: 166, director: 'Denis Villeneuve', cast: ['Timothée Chalamet', 'Zendaya'], genres: ['Bilim Kurgu', 'Macera'], description: 'Arrakis çöllerinde kaderini arayan Paul Atreides’in hikayesi.', daysAgo: 3, accentColor: '#F97316' },
    { id: 'mov_fordvferrari', title: 'Asfaltın Kralları', originalTitle: 'Ford v Ferrari', providerName: 'TR | Asfaltın Kralları / Ford v Ferrari (2019) 1080p Türkçe Dublaj', catId: 'mcat_dublaj', year: 2019, rating: 8.1, durationMin: 152, director: 'James Mangold', cast: ['Matt Damon', 'Christian Bale'], genres: ['Biyografi', 'Spor', 'Dram'], description: 'Carroll Shelby ve sürücü Ken Miles, 1966 Le Mans 24 Saat yarışında devrim niteliğinde bir yarış otomobili geliştirir.', daysAgo: 11, accentColor: '#EF4444' },
    { id: 'mov_shawshank', title: 'Esaretin Bedeli', originalTitle: 'The Shawshank Redemption', providerName: 'TR | Esaretin Bedeli / The Shawshank Redemption (1994) 1080p Türkçe Dublaj', catId: 'mcat_dublaj', year: 1994, rating: 9.3, durationMin: 142, director: 'Frank Darabont', cast: ['Tim Robbins', 'Morgan Freeman'], genres: ['Dram'], description: 'Haksız yere mahkum edilen bankacı Andy Dufresne ile Red arasındaki on yıllara yayılan dostluk ve umut öyküsü.', daysAgo: 25, accentColor: '#38BDF8' },
    { id: 'mov_greenmile', title: 'Yeşil Yol', originalTitle: 'The Green Mile', providerName: 'TR | Yeşil Yol / The Green Mile (1999) 1080p Türkçe Dublaj', catId: 'mcat_dublaj', year: 1999, rating: 8.6, durationMin: 189, director: 'Frank Darabont', cast: ['Tom Hanks', 'Michael Clarke Duncan'], genres: ['Dram', 'Gizem'], description: 'Hapishane başgardiyanı Paul Edgecomb, olağanüstü yeteneklere sahip bir mahkumla tanışır.', daysAgo: 26, accentColor: '#10B981' },
    { id: 'mov_shutter', title: 'Zindan Adası', originalTitle: 'Shutter Island', providerName: 'TR | Zindan Adası / Shutter Island (2010) 1080p Türkçe Dublaj', catId: 'mcat_dublaj', year: 2010, rating: 8.2, durationMin: 138, director: 'Martin Scorsese', cast: ['Leonardo DiCaprio', 'Mark Ruffalo', 'Ben Kingsley'], genres: ['Gizem', 'Gerilim'], description: 'İki dedektif, uzak bir adadaki akıl hastanesinden kaybolan hastanın sırrını araştırır.', daysAgo: 22, accentColor: '#06B6D4' },
    { id: 'mov_departed', title: 'Köstebek', originalTitle: 'The Departed', providerName: 'TR | Köstebek / The Departed (2006) 1080p Türkçe Dublaj', catId: 'mcat_dublaj', year: 2006, rating: 8.5, durationMin: 151, director: 'Martin Scorsese', cast: ['Leonardo DiCaprio', 'Matt Damon', 'Jack Nicholson'], genres: ['Suç', 'Gerilim'], description: 'Boston polis teşkilatı ile suç örgütü içine karşılıklı sızan iki köstebeğin birbirini deşifre etme yarışı.', daysAgo: 23, accentColor: '#3B82F6' },
    { id: 'mov_knivesout', title: 'Bıçaklar Çekildi', originalTitle: 'Knives Out', providerName: 'TR | Bıçaklar Çekildi / Knives Out (2019) 1080p Türkçe Dublaj', catId: 'mcat_dublaj', year: 2019, rating: 7.9, durationMin: 130, director: 'Rian Johnson', cast: ['Daniel Craig', 'Ana de Armas', 'Chris Evans'], genres: ['Gizem', 'Komedi'], description: 'Ünlü bir polisiye yazarının şüpheli ölümünü araştıran dedektif Benoit Blanc, ailenin sırlarını ortaya döker.', daysAgo: 15, accentColor: '#F59E0B' },
    { id: 'mov_madmax', title: 'Çılgın Max: Öfkeli Yollar', originalTitle: 'Mad Max: Fury Road', providerName: 'TR | Mad Max: Fury Road (2015) 1080p Türkçe Dublaj', catId: 'mcat_dublaj', year: 2015, rating: 8.1, durationMin: 120, director: 'George Miller', cast: ['Tom Hardy', 'Charlize Theron'], genres: ['Aksiyon', 'Macera'], description: 'Çorak topraklarda Furiosa ve Max, zorba bir liderden kaçarken kesintisiz bir kovalamacaya girer.', daysAgo: 21, accentColor: '#F97316' },
    { id: 'mov_edgeoftomorrow', title: 'Yarının Sınırında', originalTitle: 'Edge of Tomorrow', providerName: 'TR | Yarının Sınırında / Edge of Tomorrow (2014) 1080p Türkçe Dublaj', catId: 'mcat_dublaj', year: 2014, rating: 7.9, durationMin: 113, director: 'Doug Liman', cast: ['Tom Cruise', 'Emily Blunt'], genres: ['Bilim Kurgu', 'Aksiyon'], description: 'Zaman döngüsüne hapsolan bir subay, her günü yeniden yaşayarak dünyayı kurtaracak stratejiyi öğrenir.', daysAgo: 24, accentColor: '#0EA5E9' },
    { id: 'mov_raw_provider_1', title: 'Gece Kuryesi', providerName: 'TR | Gece Kuryesi 720p Türkçe Dublaj', catId: 'mcat_dublaj', accentColor: '#64748B' }, // Intentionally omits year/rating/duration/director to demonstrate honest missing-metadata UI!

    // TR - Türkçe Altyazılı Filmler (10 items — includes Subtitle editions for grouping!)
    { id: 'mov_interstellar_1080_sub', title: 'Yıldızlararası', originalTitle: 'Interstellar', providerName: 'EN | Interstellar (2014) 1080p Türkçe Altyazılı', catId: 'mcat_altyazi', year: 2014, rating: 8.7, durationMin: 169, director: 'Christopher Nolan', cast: ['Matthew McConaughey', 'Anne Hathaway'], genres: ['Bilim Kurgu', 'Dram'], description: 'Orijinal İngilizce ses ve Türkçe altyazı seçeneğiyle Yıldızlararası.', daysAgo: 7, accentColor: '#14E0D2' },
    { id: 'mov_darkknight_1080_sub', title: 'Karanlık Şövalye', originalTitle: 'The Dark Knight', providerName: 'EN | The Dark Knight (2008) 1080p Türkçe Altyazılı', catId: 'mcat_altyazi', year: 2008, rating: 9.0, durationMin: 152, director: 'Christopher Nolan', cast: ['Christian Bale', 'Heath Ledger'], genres: ['Aksiyon', 'Suç'], description: 'Orijinal seslendirme ve Türkçe altyazılı versiyon.', daysAgo: 13, accentColor: '#0EA5E9' },
    { id: 'mov_parasite', title: 'Parazit', originalTitle: 'Parasite', providerName: 'KR | Parazit / Parasite (2019) 1080p Türkçe Altyazılı', catId: 'mcat_altyazi', year: 2019, rating: 8.5, durationMin: 132, director: 'Bong Joon Ho', cast: ['Song Kang-ho', 'Lee Sun-kyun', 'Cho Yeo-jeong'], genres: ['Gerilim', 'Dram'], description: 'Farklı sosyal sınıflardan iki ailenin kesişen hayatları beklenmedik sonuçlara yol açar.', daysAgo: 6, accentColor: '#10B981' },
    { id: 'mov_whiplash', title: 'Whiplash', originalTitle: 'Whiplash', providerName: 'EN | Whiplash (2014) 1080p Türkçe Altyazılı', catId: 'mcat_altyazi', year: 2014, rating: 8.5, durationMin: 106, director: 'Damien Chazelle', cast: ['Miles Teller', 'J.K. Simmons'], genres: ['Dram', 'Müzik'], description: 'Genç bir caz davulcusu ile acımasız konservatuvar eğitmeni arasındaki sınırları zorlayan disiplin çatışması.', daysAgo: 15, accentColor: '#F59E0B' },
    { id: 'mov_anatomie', title: 'Bir Düşüşün Anatomisi', originalTitle: 'Anatomy of a Fall', providerName: 'FR | Bir Düşüşün Anatomisi / Anatomy of a Fall (2023) 1080p Türkçe Altyazılı', catId: 'mcat_altyazi', year: 2023, rating: 7.7, durationMin: 151, director: 'Justine Triet', cast: ['Sandra Hüller', 'Swann Arlaud'], genres: ['Dram', 'Suç'], description: 'Alplerdeki evlerinin önünde gerçekleşen şüpheli bir ölümün ardından açılan mahkeme süreci bir evliliği mercek altına alır.', daysAgo: 4, accentColor: '#38BDF8' },
    { id: 'mov_pastlives', title: 'Başka Bir Hayatta', originalTitle: 'Past Lives', providerName: 'EN | Başka Bir Hayatta / Past Lives (2023) 1080p Türkçe Altyazılı', catId: 'mcat_altyazi', year: 2023, rating: 7.8, durationMin: 106, director: 'Celine Song', cast: ['Greta Lee', 'Teo Yoo', 'John Magaro'], genres: ['Dram', 'Romantik'], description: 'Çocukluk arkadaşı olan Nora ve Hae Sung, yirmi yıl sonra New York’ta yeniden bir araya gelir.', daysAgo: 5, accentColor: '#2DD4BF' },
    { id: 'mov_prisoners', title: 'Tutsak', originalTitle: 'Prisoners', providerName: 'EN | Tutsak / Prisoners (2013) 1080p Türkçe Altyazılı', catId: 'mcat_altyazi', year: 2013, rating: 8.2, durationMin: 153, director: 'Denis Villeneuve', cast: ['Hugh Jackman', 'Jake Gyllenhaal'], genres: ['Suç', 'Gerilim'], description: 'Kayıp iki kız çocuğunu arayan dedektif Loki ve çaresiz bir babanın zamana karşı mücadelesi.', daysAgo: 20, accentColor: '#64748B' },
    { id: 'mov_sicario', title: 'Sicario', originalTitle: 'Sicario', providerName: 'EN | Sicario (2015) 1080p Türkçe Altyazılı', catId: 'mcat_altyazi', year: 2015, rating: 7.7, durationMin: 121, director: 'Denis Villeneuve', cast: ['Emily Blunt', 'Benicio Del Toro', 'Josh Brolin'], genres: ['Suç', 'Gerilim'], description: 'Sınır hattındaki gizli bir görev gücüne katılan idealist bir FBI ajanı gri bölgelerle yüzleşir.', daysAgo: 22, accentColor: '#D97706' },
    { id: 'mov_grandbudapest', title: 'Büyük Budapeşte Oteli', originalTitle: 'The Grand Budapest Hotel', providerName: 'EN | Büyük Budapeşte Oteli / The Grand Budapest Hotel (2014) 1080p Türkçe Altyazılı', catId: 'mcat_altyazi', year: 2014, rating: 8.1, durationMin: 99, director: 'Wes Anderson', cast: ['Ralph Fiennes', 'Tony Revolori'], genres: ['Komedi', 'Macera'], description: 'Ünlü bir Avrupa otelinin efsanevi konsiyerji Gustave H. ile genç lobi görevlisi Zero’nun serüveni.', daysAgo: 28, accentColor: '#EC4899' },
    { id: 'mov_aftersun', title: 'Güneş Sonrası', originalTitle: 'Aftersun', providerName: 'EN | Güneş Sonrası / Aftersun (2022) 1080p Türkçe Altyazılı', catId: 'mcat_altyazi', year: 2022, rating: 7.6, durationMin: 102, director: 'Charlotte Wells', cast: ['Paul Mescal', 'Frankie Corio'], genres: ['Dram'], description: 'Sophie, yirmi yıl önce babasıyla Türkiye kıyılarında yaptığı tatilin kamera kayıtları üzerinden anılarını birleştirir.', daysAgo: 12, accentColor: '#38BDF8' },

    // TR - Yerli Sinema (8 items)
    { id: 'mov_kisuykusu', title: 'Kış Uykusu', originalTitle: 'Winter Sleep', providerName: 'TR | Kış Uykusu (2014) 1080p Yerli Film', catId: 'mcat_yerli', year: 2014, rating: 8.0, durationMin: 196, director: 'Nuri Bilge Ceylan', cast: ['Haluk Bilginer', 'Melisa Sözen', 'Demet Akbağ'], genres: ['Dram'], description: 'Kapadokya’da küçük bir otel işleten emekli tiyatrocu Aydın’ın kış mevsimiyle derinleşen iç hesaplaşmaları.', daysAgo: 9, accentColor: '#D97706' },
    { id: 'mov_ahlatagaci', title: 'Ahlat Ağacı', originalTitle: 'The Wild Pear Tree', providerName: 'TR | Ahlat Ağacı (2018) 1080p Yerli Film', catId: 'mcat_yerli', year: 2018, rating: 8.0, durationMin: 188, director: 'Nuri Bilge Ceylan', cast: ['Doğu Demirkol', 'Murat Cemcir', 'Bennu Yıldırımlar'], genres: ['Dram'], description: 'Üniversiteyi bitirip kasabasına dönen genç yazar adayı Sinan, kitabını bastırabilmek için çabalarken babasıyla yüzleşir.', daysAgo: 10, accentColor: '#10B981' },
    { id: 'mov_kurakgunler', title: 'Kurak Günler', originalTitle: 'Burning Days', providerName: 'TR | Kurak Günler (2022) 4K UHD Yerli Film', catId: 'mcat_yerli', year: 2022, rating: 7.5, durationMin: 129, director: 'Emin Alper', cast: ['Selahattin Paşalı', 'Ekin Koç'], genres: ['Dram', 'Gerilim'], description: 'Su krizi yaşayan Yanıklar kasabasına yeni atanan genç savcı Emre, yerel gerilimlerin ortasında kalır.', daysAgo: 3, accentColor: '#F59E0B' },
    { id: 'mov_olumludunya', title: 'Ölümlü Dünya', providerName: 'TR | Ölümlü Dünya (2018) 1080p Yerli Komedi', catId: 'mcat_yerli', year: 2018, rating: 7.6, durationMin: 107, director: 'Ali Atay', cast: ['Ahmet Mümtaz Taylan', 'Alper Kul', 'Sarp Apak', 'Feyyaz Yiğit'], genres: ['Komedi', 'Aksiyon'], description: 'Haydarpaşa’da lokanta işleten Mermer ailesinin nesillerdir sakladığı sırrın açığa çıkmasıyla başlayan kaos.', daysAgo: 8, accentColor: '#14E0D2' },
    { id: 'mov_eskiya', title: 'Eşkıya', originalTitle: 'The Bandit', providerName: 'TR | Eşkıya (1996) 1080p Restorasyonlu', catId: 'mcat_yerli', year: 1996, rating: 8.1, durationMin: 128, director: 'Yavuz Turgul', cast: ['Şener Şen', 'Uğur Yücel'], genres: ['Dram', 'Suç'], description: 'Otuz beş yıl hapis yattıktan sonra serbest kalan Baran’ın İstanbul sokaklarına uzanan arayışı.', daysAgo: 18, accentColor: '#0EA5E9' },
    { id: 'mov_birzamanlar', title: 'Bir Zamanlar Anadolu’da', originalTitle: 'Once Upon a Time in Anatolia', providerName: 'TR | Bir Zamanlar Anadolu’da (2011) 1080p', catId: 'mcat_yerli', year: 2011, rating: 7.8, durationMin: 157, director: 'Nuri Bilge Ceylan', cast: ['Muhammet Uzuner', 'Yılmaz Erdoğan', 'Taner Birsel'], genres: ['Dram', 'Suç'], description: 'Bozkırda gece boyunca süren bir keşif ve soruşturma yolculuğu.', daysAgo: 19, accentColor: '#64748B' },
    { id: 'mov_bogazdasis', title: 'Boğazda Sis', providerName: 'TR | Boğazda Sis (2025) 4K UHD Yerli Gerilim', catId: 'mcat_yerli', year: 2025, rating: 8.2, durationMin: 118, director: 'Selin Arslan', cast: ['Birkan Sokullu', 'Esra Bilgiç'], genres: ['Gerilim', 'Gizem'], description: 'İstanbul’da yoğun bir kış gecesinde kaybolan arşiv belgelerinin izini süren bir gazetecinin hikayesi.', daysAgo: 1, accentColor: '#38BDF8' },
    { id: 'mov_karsiyaka_arsiv', title: 'Kıyı İstasyonu', providerName: 'TR | Kıyı İstasyonu 1080p', catId: 'mcat_yerli', accentColor: '#06B6D4' }, // Intentionally omits year/rating/duration

    // TR - Belgesel Filmler (6 items)
    { id: 'mov_doc_gezegen', title: 'Mavi Gezegenin Nabzı', originalTitle: 'Pulse of the Blue Planet', providerName: 'TR | Mavi Gezegenin Nabzı (2026) 4K UHD Belgesel', catId: 'mcat_belgesel', year: 2026, rating: 9.1, durationMin: 92, director: 'Ege Yılmaz', genres: ['Belgesel', 'Doğa'], description: 'Akdeniz’den Pasifik çukurlarına kadar okyanus akıntılarının yaşamı nasıl şekillendirdiğini anlatan 4K belgesel.', daysAgo: 2, accentColor: '#2DD4BF' },
    { id: 'mov_doc_freesolo', title: 'Free Solo', originalTitle: 'Free Solo', providerName: 'TR | Free Solo (2018) 4K UHD Dual Belgesel', catId: 'mcat_belgesel', year: 2018, rating: 8.1, durationMin: 100, director: 'Elizabeth Chai Vasarhelyi, Jimmy Chin', cast: ['Alex Honnold'], genres: ['Belgesel', 'Spor'], description: 'Kaya tırmanışçısı Alex Honnold’un El Capitan duvarına ipsiz tırmanış hazırlığı.', daysAgo: 14, accentColor: '#10B981' },
    { id: 'mov_doc_octopus', title: 'Ahtapot Öğretmenim', originalTitle: 'My Octopus Teacher', providerName: 'TR | Ahtapot Öğretmenim / My Octopus Teacher (2020) 1080p Türkçe Dublaj', catId: 'mcat_belgesel', year: 2020, rating: 8.1, durationMin: 85, director: 'Pippa Ehrlich, James Reed', genres: ['Belgesel', 'Doğa'], description: 'Güney Afrika yosun ormanlarında bir dalgıç ile yabani bir ahtapot arasında kurulan sıra dışı bağ.', daysAgo: 17, accentColor: '#06B6D4' },
    { id: 'mov_doc_apollo11', title: 'Apollo 11', originalTitle: 'Apollo 11', providerName: 'TR | Apollo 11 (2019) 4K UHD Belgesel', catId: 'mcat_belgesel', year: 2019, rating: 8.1, durationMin: 93, director: 'Todd Douglas Miller', genres: ['Belgesel', 'Tarih'], description: 'Yeni keşfedilen 70mm arşiv görüntüleriyle insanlığın Ay’a ilk iniş görevi.', daysAgo: 21, accentColor: '#38BDF8' },
    { id: 'mov_doc_gobeklitepe', title: 'Taş Tepeler: Göbeklitepe', providerName: 'TR | Taş Tepeler: Göbeklitepe (2024) 4K Belgesel', catId: 'mcat_belgesel', year: 2024, rating: 8.4, durationMin: 88, director: 'Kerem Aydın', genres: ['Belgesel', 'Arkeoloji'], description: 'Şanlıurfa’daki Neolitik yerleşimlerin uygarlık tarihini değiştiren arkeolojik bulguları.', daysAgo: 5, accentColor: '#F59E0B' },
    { id: 'mov_doc_anadolu_kus', title: 'Göç Yolları: Anadolu', providerName: 'TR | Göç Yolları: Anadolu 1080p Belgesel', catId: 'mcat_belgesel', durationMin: 74, genres: ['Belgesel', 'Doğa'], accentColor: '#34D399' },

    // TR - Çocuk & Animasyon (6 items — Kids Safe!)
    { id: 'mov_kids_1', title: 'Yıldız Kaşifi Atlas', providerName: 'TR | Yıldız Kaşifi Atlas (2025) 4K Türkçe Dublaj Çocuk', catId: 'mcat_kids', year: 2025, rating: 8.4, durationMin: 88, director: 'Deniz Kaya', genres: ['Animasyon', 'Aile'], description: 'Kendi yaptığı teleskopla gökyüzünde kayıp bir kuyruklu yıldız bulan Atlas ve sadık robotunun macerası.', daysAgo: 2, accentColor: '#34D399', isKidsSafe: true },
    { id: 'mov_kids_coco', title: 'Coco', originalTitle: 'Coco', providerName: 'TR | Coco (2017) 4K UHD Türkçe Dublaj', catId: 'mcat_kids', year: 2017, rating: 8.4, durationMin: 105, director: 'Lee Unkrich', genres: ['Animasyon', 'Müzik', 'Aile'], description: 'Müzisyen olma hayali kuran küçük Miguel, ailesinin geçmişindeki sırrı çözmek için renkli bir yolculuğa çıkar.', daysAgo: 9, accentColor: '#F59E0B', isKidsSafe: true },
    { id: 'mov_kids_soul', title: 'Soul', originalTitle: 'Soul', providerName: 'TR | Soul (2020) 4K UHD Türkçe Dublaj', catId: 'mcat_kids', year: 2020, rating: 8.0, durationMin: 100, director: 'Pete Docter', genres: ['Animasyon', 'Aile'], description: 'Caz piyanisti ve müzik öğretmeni Joe Gardner, yaşamın küçük mucizelerini yeniden keşfeder.', daysAgo: 11, accentColor: '#38BDF8', isKidsSafe: true },
    { id: 'mov_kids_insideout2', title: 'Ters Yüz 2', originalTitle: 'Inside Out 2', providerName: 'TR | Ters Yüz 2 / Inside Out 2 (2024) 4K Türkçe Dublaj', catId: 'mcat_kids', year: 2024, rating: 7.6, durationMin: 96, director: 'Kelsey Mann', genres: ['Animasyon', 'Aile'], description: 'Ergenliğe adım atan Riley’nin zihin merkezine yeni duygular katılır.', daysAgo: 1, accentColor: '#2DD4BF', isKidsSafe: true },
    { id: 'mov_kids_walle', title: 'VOL-İ', originalTitle: 'WALL-E', providerName: 'TR | VOL-İ / WALL-E (2008) 1080p Türkçe Dublaj', catId: 'mcat_kids', year: 2008, rating: 8.4, durationMin: 98, director: 'Andrew Stanton', genres: ['Animasyon', 'Bilim Kurgu', 'Aile'], description: 'Yüzyıllardır tek başına çalışan sevimli robot VOL-İ, uzaydan gelen EVE ile galaksiler arası bir serüvene atılır.', daysAgo: 14, accentColor: '#F59E0B', isKidsSafe: true },
    { id: 'mov_kids_wildrobot', title: 'Vahşi Robot', originalTitle: 'The Wild Robot', providerName: 'TR | Vahşi Robot / The Wild Robot (2024) 4K Türkçe Dublaj', catId: 'mcat_kids', year: 2024, rating: 8.2, durationMin: 102, director: 'Chris Sanders', genres: ['Animasyon', 'Macera', 'Aile'], description: 'Issız bir adaya düşen akıllı robot Roz, adadaki hayvanlarla dostluk kurarak küçük bir kaz yavrusuna kol kanat gerer.', daysAgo: 0, accentColor: '#10B981', isKidsSafe: true }
  ];

  const movieCatCounter = new Map<string, number>();
  const movies: VodMovie[] = movieSpecs.map((spec, idx) => {
    const cat = movieCatLookup.get(spec.catId)!;
    const order = (movieCatCounter.get(spec.catId) ?? 0) + 1;
    movieCatCounter.set(spec.catId, order);
    const parsed = parseProviderMediaName(spec.providerName);

    const secondaryCategories = spec.secondaryCatIds
      ?.map((cid) => movieCatLookup.get(cid))
      .filter((c): c is CategoryItem => Boolean(c))
      .map((c) => ({
        categoryId: c.id,
        categoryName: c.name,
        providerCategoryId: c.providerCategoryId
      }));

    return {
      id: spec.id,
      streamId: String(5000 + idx),
      title: spec.title,
      originalTitle: spec.originalTitle,
      providerName: spec.providerName,
      providerOrder: order,
      categoryId: spec.catId,
      providerCategoryId: cat.providerCategoryId,
      categoryName: cat.name,
      secondaryCategories,
      description: spec.description,
      year: spec.year,
      rating: spec.rating,
      durationMin: spec.durationMin,
      director: spec.director,
      cast: spec.cast,
      genres: spec.genres ?? [cat.name],
      addedAt: spec.daysAgo !== undefined ? now - spec.daysAgo * dayMs : undefined,
      streamUrl: `demo://vod/${spec.id}`,
      versionTag: parsed.versionTag,
      infoLoaded: true,
      isKidsSafe: Boolean(spec.isKidsSafe || cat.isKidsSafe),
      accentColor: spec.accentColor
    };
  });

  /* ===================== 3. SERIES (16 SERIES, 5 CATEGORIES) ===================== */
  const seriesCategories: CategoryItem[] = [
    { id: 'scat_scifi', providerCategoryId: '301', providerOrder: 1, name: 'TR - Bilim Kurgu & Gizem', kind: 'series' },
    { id: 'scat_drama', providerCategoryId: '302', providerOrder: 2, name: 'TR - Dram & Suç', kind: 'series' },
    { id: 'scat_history', providerCategoryId: '303', providerOrder: 3, name: 'TR - Tarih & Macera', kind: 'series' },
    { id: 'scat_comedy', providerCategoryId: '304', providerOrder: 4, name: 'TR - Komedi & Yaşam', kind: 'series' },
    { id: 'scat_kids', providerCategoryId: '305', providerOrder: 5, name: 'TR - Çocuk Dizileri', kind: 'series', isKidsSafe: true }
  ];
  const seriesCatLookup = new Map(seriesCategories.map((c) => [c.id, c]));

  const makeSeasons = (seriesSlug: string, seasonCount: number, epDuration: number, epTitles: string[][]) =>
    Array.from({ length: seasonCount }, (_, sIdx) => {
      const sNum = sIdx + 1;
      const titles = epTitles[sIdx] ?? ['Başlangıç Noktası', 'Derinleşen İz', 'Kırılma Anı', 'Son Karar'];
      return {
        seasonNumber: sNum,
        title: `${sNum}. Sezon`,
        episodes: titles.map((epTitle, eIdx) => ({
          id: `ep_${seriesSlug}_s${sNum}e${eIdx + 1}`,
          seasonNum: sNum,
          episodeNum: eIdx + 1,
          title: epTitle,
          description: `${sNum}. sezon ${eIdx + 1}. bölüm: ${epTitle}.`,
          durationMin: epDuration,
          streamUrl: `demo://series/${seriesSlug}-s${sNum}e${eIdx + 1}`
        }))
      };
    });

  const seriesSpecs: Array<{
    id: string;
    title: string;
    originalTitle?: string;
    providerName: string;
    catId: string;
    year?: number;
    rating?: number;
    epMin: number;
    director?: string;
    cast?: string[];
    description: string;
    daysAgo: number;
    accent: string;
    seasonsCount: number;
    epTitles: string[][];
    isKidsSafe?: boolean;
  }> = [
    { id: 'ser_1', title: 'Kuzey İstasyonu', originalTitle: 'North Station', providerName: 'TR | Kuzey İstasyonu (2026) 4K UHD', catId: 'scat_scifi', year: 2026, rating: 8.8, epMin: 52, director: 'Ozan Açıktan', cast: ['Haluk Bilginer', 'Cansu Dere'], description: 'Kutup dairesindeki gözlem merkezinde görev yapan bilim ekibi, atmosferde açıklanamayan bir sinyal keşfeder.', daysAgo: 1, accent: '#14E0D2', seasonsCount: 2, epTitles: [['İlk Sinyal', 'Buzun Altında', 'Sessiz Frekans'], ['Yeni Yörünge', 'Geri Sayım', 'Ufuk Ötesi']] },
    { id: 'ser_2', title: 'Silo', originalTitle: 'Silo', providerName: 'TR | Silo (2023) 4K HDR Dual', catId: 'scat_scifi', year: 2023, rating: 8.1, epMin: 50, cast: ['Rebecca Ferguson', 'Tim Robbins'], description: 'Yeraltındaki dev bir siloda yaşayan on binlerce insanı koruduğuna inanılan kuralların ardındaki gerçek araştırılır.', daysAgo: 2, accent: '#F59E0B', seasonsCount: 2, epTitles: [['Özgürlük Günü', 'Mühendis', 'Makineler'], ['Dış Dünya', 'Kayıp Kat', 'Anahtar']] },
    { id: 'ser_3', title: 'Ayrışma', originalTitle: 'Severance', providerName: 'TR | Ayrışma / Severance (2022) 4K Dual', catId: 'scat_scifi', year: 2022, rating: 8.7, epMin: 48, director: 'Ben Stiller', cast: ['Adam Scott', 'Britt Lower', 'John Turturro'], description: 'İş anılarıyla özel hayat anıları cerrahi olarak ayrılan çalışanlar şirket içindeki gizemi çözmeye başlar.', daysAgo: 3, accent: '#38BDF8', seasonsCount: 2, epTitles: [['İyi Haberler', 'Yarım Döngü', 'Sonsuzlukta'], ['Beyaz Koridor', 'Protokol', 'Uyanış']] },
    { id: 'ser_4', title: 'Karanlık', originalTitle: 'Dark', providerName: 'DE | Karanlık / Dark (2017) 4K Dual', catId: 'scat_scifi', year: 2017, rating: 8.7, epMin: 54, cast: ['Louis Hofmann', 'Lisa Vicari'], description: 'Winden kasabasında kaybolan bir çocuk, dört ailenin üç kuşağa yayılan zaman döngüsünü ortaya çıkarır.', daysAgo: 12, accent: '#0EA5E9', seasonsCount: 3, epTitles: [['Sırlar', 'Yalanlar', 'Dün ve Bugün'], ['Başlangıçlar', 'Akrebin Yolu'], ['Dejavu', 'Cennet']] },
    { id: 'ser_5', title: 'Liman', providerName: 'TR | Liman (2025) 1080p Yerli Dizi', catId: 'scat_drama', year: 2025, rating: 8.3, epMin: 47, director: 'Seren Yüce', cast: ['Kıvanç Tatlıtuğ', 'Funda Eryiğit'], description: 'Ege kıyısındaki bir liman kasabasında eski bir manifestonun ortaya çıkmasıyla tüm dengeler değişir.', daysAgo: 4, accent: '#F59E0B', seasonsCount: 1, epTitles: [['Gece Seferi', 'Kayıp Manifest', 'Sisli İskele', 'Son Demir']] },
    { id: 'ser_6', title: 'Şahsiyet', originalTitle: 'Persona', providerName: 'TR | Şahsiyet / Persona (2018) 4K Yerli Dizi', catId: 'scat_drama', year: 2018, rating: 8.9, epMin: 58, director: 'Onur Saylak', cast: ['Haluk Bilginer', 'Cansu Dere', 'Metin Akdülger'], description: 'Emekli adliye katibi Agâh Beyoğlu, kendisine konulan teşhisin ardından yıllardır ertelediği bir adalet planını devreye sokar.', daysAgo: 7, accent: '#10B981', seasonsCount: 2, epTitles: [['Hatırla', 'Kambura', 'İz'], ['Dönüş', 'Hafıza', 'Hüküm']] },
    { id: 'ser_7', title: 'Çernobil', originalTitle: 'Chernobyl', providerName: 'EN | Çernobil / Chernobyl (2019) 4K Dual', catId: 'scat_drama', year: 2019, rating: 9.3, epMin: 62, director: 'Johan Renck', cast: ['Jared Harris', 'Stellan Skarsgård', 'Emily Watson'], description: '1986 yılında yaşanan nükleer felaketi önlemek ve gerçeği ortaya çıkarmak için mücadele eden bilim insanlarının öyküsü.', daysAgo: 15, accent: '#06B6D4', seasonsCount: 1, epTitles: [['1:23:45', 'Lütfen Sakin Kalın', 'Açıl Susam Açıl', 'Tüm İnsanlığın Mutluluğu', 'Vichnaya Pamyat']] },
    { id: 'ser_8', title: 'Taht Oyunları: Hanedan', originalTitle: 'Succession', providerName: 'EN | Succession (2018) 1080p Türkçe Altyazılı', catId: 'scat_drama', year: 2018, rating: 8.8, epMin: 59, cast: ['Brian Cox', 'Jeremy Strong', 'Sarah Snook', 'Kieran Culkin'], description: 'Küresel bir medya imparatorluğunu yöneten Roy ailesinin güç ve miras mücadelesi.', daysAgo: 16, accent: '#D97706', seasonsCount: 2, epTitles: [['Kutlama', 'Strateji', 'Güvenoyu'], ['Yaz Sarayı', 'Güvenli Oda', 'Kurul']] },
    { id: 'ser_9', title: 'Kardeşler Takımı', originalTitle: 'Band of Brothers', providerName: 'EN | Kardeşler Takımı / Band of Brothers (2001) 1080p Dual', catId: 'scat_history', year: 2001, rating: 9.4, epMin: 60, cast: ['Damian Lewis', 'Ron Livingston'], description: 'Easy Bölüğü paraşütçülerinin eğitim kampından Avrupa cephesinin sonuna uzanan gerçek hikayesi.', daysAgo: 20, accent: '#10B981', seasonsCount: 1, epTitles: [['Currahee', 'Normandiya', 'Carentan', 'Bastogne']] },
    { id: 'ser_10', title: 'Şogun', originalTitle: 'Shogun', providerName: 'JP | Şogun / Shogun (2024) 4K HDR Dual', catId: 'scat_history', year: 2024, rating: 8.7, epMin: 58, cast: ['Hiroyuki Sanada', 'Cosmo Jarvis', 'Anna Sawai'], description: '1600 yılı Japonyası’nda Lord Yoshii Toranaga ile kıyıya vuran İngiliz kılavuz John Blackthorne’un kesişen kaderi.', daysAgo: 2, accent: '#EF4444', seasonsCount: 1, epTitles: [['Anjin', 'İki Efendinin Hizmetkarı', 'Yarın Yarındır', 'Sekiz Katlı Çit']] },
    { id: 'ser_11', title: 'İpek Yolu Günlükleri', providerName: 'TR | İpek Yolu Günlükleri (2025) 4K Tarih', catId: 'scat_history', year: 2025, rating: 8.2, epMin: 46, description: 'Semerkant’tan İstanbul’a uzanan kervan yollarındaki astronom ve haritacıların serüveni.', daysAgo: 5, accent: '#F59E0B', seasonsCount: 1, epTitles: [['Semerkant Rasathanesi', 'Hazar Geçidi', 'Kervansaray', 'Dersaadet']] },
    { id: 'ser_12', title: 'Gibi', providerName: 'TR | Gibi (2021) 1080p Yerli Komedi', catId: 'scat_comedy', year: 2021, rating: 8.9, epMin: 38, cast: ['Feyyaz Yiğit', 'Kıvanç Kılınç', 'Ahmet Kürşat Öçalan'], description: 'Yılmaz, İlkkan ve Ersoy’un sıradan günlük aksilikleri büyütüp içinden çıkılmaz durumlara dönüştürmesi.', daysAgo: 3, accent: '#14E0D2', seasonsCount: 2, epTitles: [['Kokariç', 'Vatka', 'Karanlık Güç'], ['Vücutçu Yalvaç', 'Kuki', 'Büfe']] },
    { id: 'ser_13', title: 'Şefin Mutfağı', originalTitle: 'The Bear', providerName: 'EN | The Bear (2022) 1080p Dual', catId: 'scat_comedy', year: 2022, rating: 8.6, epMin: 34, cast: ['Jeremy Allen White', 'Ayo Edebiri', 'Ebon Moss-Bachrach'], description: 'Fine-dining dünyasından gelip ailesinin Chicago’daki sandviç dükkanını devralan genç şef Carmy’nin yüksek tempolu mutfağı.', daysAgo: 6, accent: '#38BDF8', seasonsCount: 2, epTitles: [['Sistem', 'Eller', 'Tugay'], ['Menü', 'Çatallar', 'Açılış Gecesi']] },
    { id: 'ser_14', title: 'Ted Lasso', originalTitle: 'Ted Lasso', providerName: 'EN | Ted Lasso (2020) 4K Dual', catId: 'scat_comedy', year: 2020, rating: 8.8, epMin: 36, cast: ['Jason Sudeikis', 'Hannah Waddingham', 'Brett Goldstein'], description: 'Futbol kurallarını bilmemesine rağmen İngiltere’de bir kulübün başına geçen Amerikan futbolu koçu Ted Lasso.', daysAgo: 11, accent: '#22D3EE', seasonsCount: 2, epTitles: [['Pilot', 'Bisküviler', 'İnan'], ['Yeni Sezon', 'Gökkuşağı', 'Taktik']] },
    { id: 'ser_15', title: 'Meraklı Gezginler', providerName: 'TR | Meraklı Gezginler (2026) 1080p Çocuk Dizisi', catId: 'scat_kids', year: 2026, rating: 8.7, epMin: 22, description: 'Üç arkadaş her bölümde doğa, bilim ve müzik hakkında yeni bir sorunun peşine düşer.', daysAgo: 1, accent: '#34D399', seasonsCount: 2, epTitles: [['Gökkuşağı Nasıl Oluşur?', 'Rüzgarın Şarkısı', 'Arıların Dansı'], ['Mercan Kayalıkları', 'Kuzey Yıldızı']], isKidsSafe: true },
    { id: 'ser_16', title: 'Bluey', originalTitle: 'Bluey', providerName: 'TR | Bluey (2018) 1080p Türkçe Dublaj Çocuk', catId: 'scat_kids', year: 2018, rating: 9.3, epMin: 12, description: 'Hayal gücü sınırsız yavru köpek Bluey ve kardeşi Bingo’nun ailesiyle oynadığı yaratıcı ve sıcak oyunlar.', daysAgo: 4, accent: '#60A5FA', seasonsCount: 2, epTitles: [['Sihirli Ksilofon', 'Balon Havada', 'Kamp'], ['Uyku Vakti', 'Yağmurlu Gün', 'Kütüphane']], isKidsSafe: true }
  ];

  const seriesCatCounter = new Map<string, number>();
  const series: SeriesItem[] = seriesSpecs.map((sp, idx) => {
    const cat = seriesCatLookup.get(sp.catId)!;
    const order = (seriesCatCounter.get(sp.catId) ?? 0) + 1;
    seriesCatCounter.set(sp.catId, order);
    const parsed = parseProviderMediaName(sp.providerName);

    return {
      id: sp.id,
      seriesId: String(8000 + idx),
      title: sp.title,
      originalTitle: sp.originalTitle,
      providerName: sp.providerName,
      providerOrder: order,
      categoryId: sp.catId,
      providerCategoryId: cat.providerCategoryId,
      categoryName: cat.name,
      description: sp.description,
      year: sp.year,
      rating: sp.rating,
      durationMin: sp.epMin,
      director: sp.director,
      cast: sp.cast,
      addedAt: now - sp.daysAgo * dayMs,
      genres: [cat.name.replace(/^TR - /, '')],
      seasons: makeSeasons(sp.id, sp.seasonsCount, sp.epMin, sp.epTitles),
      versionTag: parsed.versionTag,
      infoLoaded: true,
      isKidsSafe: Boolean(sp.isKidsSafe || cat.isKidsSafe),
      accentColor: sp.accent
    };
  });

  const sportMatches = [
    {
      id: 'match_1',
      league: 'Süper Lig',
      homeTeam: 'Galatasaray',
      awayTeam: 'Fenerbahçe',
      scoreOrTime: '2 - 1',
      status: 'LIVE' as const,
      minute: "67'",
      channelId: 'ch_spor_1',
      channelName: 'NOVA Spor 1 4K'
    },
    {
      id: 'match_2',
      league: 'Formula 1',
      homeTeam: 'Sıralama Turları',
      awayTeam: 'Q3 Canlı',
      scoreOrTime: 'CANLI',
      status: 'LIVE' as const,
      minute: 'Q3',
      channelId: 'ch_spor_4',
      channelName: 'NOVA Arena F1'
    },
    {
      id: 'match_3',
      league: 'EuroLeague',
      homeTeam: 'Anadolu Efes',
      awayTeam: 'Real Madrid',
      scoreOrTime: '20:30',
      status: 'UPCOMING' as const,
      channelId: 'ch_spor_5',
      channelName: 'NOVA Parke'
    },
    {
      id: 'match_4',
      league: 'Premier League',
      homeTeam: 'Arsenal',
      awayTeam: 'Liverpool',
      scoreOrTime: '22:00',
      status: 'UPCOMING' as const,
      channelId: 'ch_spor_3',
      channelName: 'NOVA Spor 2'
    }
  ];

  return {
    sourceId: 'source_demo_builtin',
    sourceName: 'NOVA TV 2.0 Demo Kataloğu (Yerel)',
    isMockFallback: true,
    liveCategories,
    liveChannels,
    movieCategories,
    movies,
    seriesCategories,
    series,
    epg,
    sportMatches
  };
}
