# NOVA TV 2.0 — iPhone 15 Plus (iOS 27) Sıfır İmza Hibrit Kurulum Rehberi

Bu rehber, **NOVA TV 2.0** uygulamasını **iPhone 15 Plus (iOS 27)** üzerinde **tam ekran ana ekran uygulaması (PWA)** olarak kurmak ve **yalnızca HTTP destekleyen, tek bağlantılı (`max_connections = 1`)** IPTV sağlayıcısını **Samsung TV (MK IPTV)** ile çakışmadan, **SideStore / WireGuard / 7 günlük imza yenileme / bilgisayar / üçüncü taraf sunucu olmadan** kullanmak için hazırlanmıştır.

> **Klasör İzolasyonu Notu:** GitHub deponuzda ChatGPT/Codex çalışmalarıyla hiçbir dosya çakışması yaşanmaması için tüm dosyalar yalnızca `antigravity/` dizini altında toplanmıştır.

---

## 1. Mimari Özeti (Neden Bu Model?)

| Katman | Görev | Güvenlik & Konfor Kazancı |
| :--- | :--- | :--- |
| **NOVA TV 2.0 PWA (`display: standalone`)** | Tam ekran arayüz, 100.000+ içerikli Akıllı Arama, versiyon gruplama, **TV'de Bul**, İzleme Listesi, Çocuk Profili | Safari adres/paylaşım çubuğu görünmez. Haftalık imza yenileme, VPN veya PC gerekmez. |
| **IndexedDB Kalıcı Katalog (`nova_tv_catalog_db_v1`)** | 50.000 film + 40.000 dizi + 10.000 canlı kanalı telefon hafızasında tutar | Katalog `shortcut://` referanslarıyla **şifresiz** saklanır. Samsung TV açıkken arama yapmak IPTV sunucusuna **sıfır istek** gönderir. |
| **iPhone Kısayolu 1: `NOVA TV Katalog Guncelle`** | HTTP sağlayıcıdan kategori ve içerik listesini iOS yerleşik ağ katmanıyla indirir | HTTPS → HTTP Mixed Content ve CORS engeline takılmaz. Aracı/proxy sunucu kullanılmaz. |
| **iPhone Kısayolu 2: `NOVA TV Izle`** | Yayın açılmadan önce anlık `active_cons < max_connections` kontrolü yapar | TV'de yayın açıksa (`1 / 1`) veya durum bilinmiyorsa **fail-closed** olarak yayını engeller. Uygunsa (`0 / 1`) doğrudan **VLC** veya **Outplayer**'da açar. |
| **VLC / Outplayer (App Store)** | HTTP HLS, MP4, MKV, HEVC 4K donanım hızlandırmalı oynatma | %100 ücretsiz, reklamsız, tam 932 pt yatay tam ekran, PiP, AirPlay, gerçek ses parçası ve altyazı seçimi. |

---

## 2. Adım 1 — App Store'dan Ücretsiz Oynatıcı Kurulumu

iPhone 15 Plus üzerinde App Store'dan aşağıdaki **ücretsiz ve reklamsız** oynatıcılardan en az birini kurun:

1. **VLC media player** (VideoLAN — tamamen ücretsiz, açık kaynak, reklamsız; MKV, 4K HEVC, çoklu ses, altyazı ve AirPlay destekler)
2. **Outplayer** (isteğe bağlı alternatif — iOS yerleşik PiP ve hızlı tam ekran HLS/MP4 oynatma)

---

## 3. Adım 2 — NOVA TV 2.0'ı Tam Ekran Uygulama Olarak Ana Ekrana Ekleme

Paketin içindeki `antigravity/pwa/` klasöründe derlenmiş, tek başına çalışmaya hazır tüm PWA dosyaları (`index.html`, `nova-tv.html`, `manifest.webmanifest`, `sw.js`, `icons/`) yer alır.

1. GitHub deponuzda `antigravity/` klasörünü ana dala (`main`) yükleyin (mevcut diğer klasörlere dokunmaz).
2. GitHub depo ayarlarından **Settings → Pages** bölümüne girip yayın kaynağı olarak deponuzun ana dalını (veya `antigravity/github-workflow-ornek/antigravity-pwa-pages.yml` iş akışını) etkinleştirin.
3. iPhone 15 Plus'ta **Safari** ile `https://isnmcetin-cloud.github.io/nova-tv-pwa/` adresini açın.
4. Alt bardaki **Paylaş** düğmesine dokunun ve **Ana Ekrana Ekle** (`Add to Home Screen`) seçeneğini seçin.
5. Ana ekrana eklenen **NOVA TV** ikonuna dokunarak açın.
   - Safari adres çubuğu, alt gezinme çubuğu ve kapatma düğmesi **görünmez** (`viewport-fit=cover`, `100dvh`, tam ekran standalone mod).

---

## 4. Adım 3 — iPhone `Dosyalar` Uygulamasında `hesap.json` Oluşturma

IPTV kullanıcı adınız ve şifreniz **tarayıcıya, GitHub'a veya buluta yazılmaz**; yalnızca iPhone'unuzun yerel **Dosyalar (`Files`)** uygulamasında durur.

1. iPhone'da **Dosyalar** uygulamasını açın → **iPhone'umda (`On My iPhone`)** konumuna gidin.
2. **`NOVA TV`** adında yeni bir klasör oluşturun.
3. Bu klasörün içine **`hesap.json`** adında bir metin dosyası kaydedin (Notlar veya Kısayollar ile oluşturabilirsiniz):

```json
{
  "server": "http://SAGLAYICI_ADRESINIZ:PORT",
  "username": "KULLANICI_ADINIZ",
  "password": "SIFRENIZ"
}
```

> **Dikkat:** `server` adresinin sonunda `/` (eğik çizgi) bırakmayın (örnek: `http://ornek-iptv.com:8080`).

---

## 5. Adım 4 — İki iPhone Kısayolunu (`Kısayollar`) Oluşturma

iPhone'da yerleşik **Kısayollar (`Shortcuts`)** uygulamasını açın ve aşağıdaki iki kısayolu **isimleri birebir aynı olacak şekilde** oluşturun.

### Kısayol A: `NOVA TV Katalog Guncelle`

Bu kısayol, kataloğunuzu istediğiniz zaman (örneğin haftada bir yeni filmler eklendiğinde, TV kapalıyken) günceller:

1. Yeni kısayol oluşturun ve adını tam olarak **`NOVA TV Katalog Guncelle`** yapın.
2. **Dosya Al (`Get File from Folder`)**: Kaynak `iPhone'umda/NOVA TV/hesap.json` → Sözlük Al (`Get Dictionary from Input`) → `hesap` değişkenine ata.
3. `hesap` sözlüğünden `server`, `username` ve `password` değerlerini al.
4. Aşağıdaki 7 Xtream uç noktasını sırayla **URL İçeriğini Al (`Get Contents of URL`)** eylemiyle (Yöntem: `GET`) çağırın:
   - `[server]/player_api.php?username=[username]&password=[password]` → `auth_yanit`
   - `[server]/player_api.php?username=[username]&password=[password]&action=get_live_categories` → `live_cat`
   - `[server]/player_api.php?username=[username]&password=[password]&action=get_live_streams` → `live_str`
   - `[server]/player_api.php?username=[username]&password=[password]&action=get_vod_categories` → `vod_cat`
   - `[server]/player_api.php?username=[username]&password=[password]&action=get_vod_streams` → `vod_str`
   - `[server]/player_api.php?username=[username]&password=[password]&action=get_series_categories` → `ser_cat`
   - `[server]/player_api.php?username=[username]&password=[password]&action=get_series` → `ser_str`
5. **Metin (`Text`)** eylemi ekleyip tüm yanıtları tek JSON şablonunda birleştirin:

```json
{
  "sourceName": "Kişisel IPTV Kataloğum",
  "auth": [auth_yanit],
  "live_categories": [live_cat],
  "live_streams": [live_str],
  "vod_categories": [vod_cat],
  "vod_streams": [vod_str],
  "series_categories": [ser_cat],
  "series": [ser_str]
}
```

6. **Dosyayı Kaydet (`Save File`)**: Hedef klasör `iPhone'umda/NOVA TV/`, dosya adı `nova-katalog.json`, **"Varsa Üzerine Yaz" (`Overwrite If File Exists`)** açık.

> **Kataloğu NOVA TV'ye Yükleme:** Ana ekrandaki **NOVA TV** uygulamasını açın → **Ayarlar** sekmesi → **`nova-katalog.json / M3U Yükle (IndexedDB)`** düğmesine dokunup `iPhone'umda → NOVA TV → nova-katalog.json` dosyasını seçin. NOVA TV dosyadaki şifre alanlarını otomatik temizler ve 100.000+ içeriği kalıcı `IndexedDB` veritabanına kaydeder. Uygulamayı kapatıp açsanız bile katalog anında hazır gelir.

---

### Kısayol B: `NOVA TV Izle` (Fail-Closed Aktif Bağlantı Korumalı Oynatıcı Köprüsü)

NOVA TV'de bir filme, dizi bölümüne veya canlı kanala dokunup **"VLC ile Güvenli İzle"** veya **"Outplayer ile Güvenli İzle"** seçtiğinizde NOVA TV bu kısayola şifresiz olarak yalnızca şu metni gönderir:
`{"kind":"movie","streamId":"5001","ext":"mkv","player":"vlc","title":"Yıldızlararası"}`

1. Yeni kısayol oluşturun ve adını tam olarak **`NOVA TV Izle`** yapın.
2. Kısayol girişini (`Shortcut Input`) **Sözlük Al (`Get Dictionary from Input`)** ile `istek` değişkenine alın (`kind`, `streamId`, `ext`, `player`, `title`).
3. **Dosya Al (`Get File`)**: `iPhone'umda/NOVA TV/hesap.json` → Sözlük olarak `hesap` değişkenine alın (`server`, `username`, `password`).
4. **Canlı Aktif Bağlantı Kontrolü (Fail-Closed):**
   - **URL İçeriğini Al (`Get Contents of URL`)**: `[server]/player_api.php?username=[username]&password=[password]`
   - Yanıttan `user_info.status`, `user_info.active_cons` (Sayı olarak) ve `user_info.max_connections` (Sayı olarak) değerlerini okuyun.
   - **Eğer (`If`)** `user_info` alınamadıysa **VEYA** `status` != `"Active"` **VEYA** `active_cons` >= `max_connections`:
     - **Uyarı Göster (`Show Alert`)**: `"Yayın Güvenlik Kilidi: Hesabınızda aktif yayın görünüyor (TV açık olabilir) veya bağlantı durumu doğrulanamadı. Mevcut yayının kesilmemesi için oynatma engellendi."`
     - **Kısayolu Durdur (`Stop This Shortcut`)**.
5. **Yayın Adresini Oluşturma (Yalnızca `active_cons < max_connections` Doğrulandıysa):**
   - Eğer `kind` = `"live"` ise:
     `akis_url` = `[server]/live/[username]/[password]/[streamId].m3u8`
   - Değilse (`"movie"` veya `"series"`):
     `akis_url` = `[server]/[kind]/[username]/[password]/[streamId].[ext]`
6. **Oynatıcıda Tam Ekran Açma:**
   - `akis_url` metnini **URL Kodla (`URL Encode`)** → `kodlu_url`
   - Eğer `player` = `"outplayer"` ise:
     - `akis_url` içindeki `http://` önekini `outplayer://` ile değiştirip **URL'leri Aç (`Open URLs`)** çağırın.
   - Aksi halde (varsayılan **VLC**):
     - **URL'leri Aç (`Open URLs`)**: `vlc-x-callback://x-callback-url/stream?url=[kodlu_url]`

---

## 6. Günlük Kullanım Akışı (Samsung TV + iPhone 15 Plus)

- **Samsung TV'de MK IPTV Açıkken Film Arama ve TV'de Bul:**
  1. iPhone ana ekranından **NOVA TV**'yi açın.
  2. Ana sayfadaki global arama kutusuna Türkçe veya orijinal film adını (hatalı yazım veya eksik harfle bile, örn. `yildizlararasi` veya `interstelar`) yazın.
  3. Arama tamamen telefonun yerel `IndexedDB` belleğinde çalıştığı için IPTV sunucusuna **hiçbir ağ isteği gitmez**, TV'deki yayın kesinlikle etkilenmez.
  4. Sonuç kartındaki **TV'de Bul** düğmesine dokunun: filmin sağlayıcıdaki tam kategori adını, kategori içindeki sırasını (`128 / 485`) ve önceki/sonraki 3 komşu filmi görerek Samsung TV MK IPTV listesinde saniyeler içinde bulun.
- **iPhone'da İzlemek İstediğinizde:**
  1. İstediğiniz kanal veya filmde **İzle → VLC ile Güvenli İzle** düğmesine dokunun.
  2. `NOVA TV Izle` kısayolu önce bağlantının boş (`0 / 1`) olduğunu doğrular; TV açık unutulduysa sizi uyarır, boşsa doğrudan VLC'de tam ekran başlatır.
