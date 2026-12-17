# ⚔️ Savaşın Bölgeleri

Telefondan oynanan, **gerçek dünya haritasında** geçen çok oyunculu strateji oyunu. Bölge tabanlı, tarayıcıdan oynanan siyaset ve savaş oyunlarından esinlenildi; modern bir mobil arayüzle sıfırdan yazıldı.

- 🗺️ **Gerçek dünya haritası:** 832 bölge (Natural Earth il/eyalet sınırlarından). Türkiye 26 İBBS-2 bölgesine ayrılır.
- 🔒 **Aşamalı açılan dünya:** Başta sadece *Türkiye, Balkanlar, Kafkasya ve Orta Doğu* açıktır. Oyuncu sayısı arttıkça Avrupa/Rusya/Orta Doğu, sonra Asya/Afrika, en son Amerika açılır.
- 🏛️ **Gerçek ülkeler devlet olarak başlar.** Liderleri yoktur, yapay zekâ yönetir. Oyuncular seçimle liderliği alabilir, devrim yapabilir ya da kendi devletini kurabilir.
- 🏭 **Ekonomi:** Enerji harca, madenlerde çalış, para/altın kazan, kendi fabrikanı kur, devlet hazinesine kaynak üret.
- 💪 **Antrenman:** Güç (savaş hasarı), Eğitim (iş geliri), Dayanıklılık (maksimum enerji).
- ⚔️ **Canlı savaşlar:** Lider sınır komşusu bölgeye savaş ilan eder. Herkes bir taraf seçip enerjisiyle hasar verir. Savaş çubuğu tüm oyuncularda anlık güncellenir.
- 🗳️ **Seçimler ve devrim**, 💬 **dünya ve devlet sohbeti**, 📰 haber akışı, 🏆 sıralamalar.
- 📲 **PWA:** Telefonda "Ana ekrana ekle" ile uygulama gibi tam ekran çalışır.

## Çalıştırma

Gereken tek şey **Node.js 22.13+**. Çalışma zamanında hiçbir npm paketi gerekmez: veritabanı Node'un yerleşik SQLite'ıdır.

```bash
npm start                 # http://localhost:3000
npm run dev               # hızlandırılmış test modu (süreler 20 kat kısa, fazlar 3/6/10 oyuncuda açılır)
```

### Telefondan denemek (aynı Wi-Fi)

Bilgisayarda `npm start` çalıştır. Bilgisayarın yerel IP'sini öğren (`ipconfig` / `ifconfig`, örn. `192.168.1.20`). Telefonda `http://192.168.1.20:3000` adresini aç.

### İnternete açmak

Herhangi bir Node barındırma hizmeti olur: Render, Railway, Fly.io ya da bir VPS. Depoda `Dockerfile` var.

- Başlatma komutu: `npm start`
- Veritabanı dosyası `DB_PATH` ile belirlenir (varsayılan `data/game.db`). Kalıcı bir diske (volume) bağla, yoksa yeniden dağıtımda dünya sıfırlanır.

| Ortam değişkeni | Varsayılan | Açıklama |
|---|---|---|
| `PORT` | 3000 | Sunucu portu |
| `DB_PATH` | `data/game.db` | SQLite dosyası |
| `GAME_SPEED` | 1 | Bütün süreleri bu kat hızlandırır (test için) |
| `PHASE_PLAYERS` | `0,30,100,300` | Faz 2, 3 ve 4'ün açılacağı oyuncu sayıları |
| `ADMIN_KEY` | — | Ayarlanırsa `POST /api/admin/phase` (başlık `x-admin-key`) ile sıradaki faz elle açılır |
| `AI_WARS` | 1 | `0` yapılırsa yapay zekâ devletleri savaş açmaz |

## Proje yapısı

```
server/
  index.js     HTTP sunucusu, API rotaları, oturum, statik dosyalar (gzip)
  game.js      Oyun kuralları: enerji, iş, antrenman, savaş, seçim, devrim, sohbet, zamanlayıcı
  world.js     Dünya kurulumu (ülke = devlet), fazlar, komşuluk, mesafe
  db.js        SQLite şeması ve yardımcılar
  realtime.js  Server-Sent Events ile canlı güncellemeler
  config.js    Denge ayarları (maliyetler, süreler)
public/
  index.html, css/app.css, js/*.js   Mobil öncelikli arayüz (derleme adımı yok)
  data/world.json                    Üretilmiş harita (sınırlar, komşuluklar, fazlar)
  sw.js, manifest.webmanifest        PWA
scripts/build-map.js                 Haritayı Natural Earth verisinden yeniden üretir
```

### Haritayı yeniden üretmek

```bash
npm install          # sadece harita aracı için geliştirme bağımlılıkları
npm run build:map    # Natural Earth verisini indirir ve public/data/world.json'u yazar
```

Bölge sayısı, faz listeleri ve Türkiye'nin bölge gruplaması `scripts/build-map.js` içinde. Harita değişirse eski veritabanını sil (`data/game.db`).

## Yol haritası (sonraki adımlar)

- Partiler ve meclis oylamaları (yasa, savaş kararı, vergi)
- Pazar: oyuncular arası kaynak ticareti, devlet ihracatı
- Askerî birimler (tank, uçak) ve silah üretimi
- Push bildirimleri (savaş bitti, antrenman tamamlandı)
- Görevler ve günlük ödüller, başarımlar
- Yerel il bazlı ayrıntılı haritalar (yakınlaştırınca)

Harita verisi: [Natural Earth](https://www.naturalearthdata.com/) (kamu malı).
