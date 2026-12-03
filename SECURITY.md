# Güvenlik politikası

## Açık bildirme

Bir güvenlik açığı bulduysan lütfen herkese açık issue açma. GitHub'ın **"Report a vulnerability"**
(Security → Advisories) özelliğiyle özel olarak bildir. Bildirim 7 gün içinde yanıtlanır.

## Tehdit modeli (dürüst sınırlar)

AU_launcher **istemci tarafı** bir kontroldür ve şu sınırları vardır:

- Launcher oyuncunun bilgisayarında çalışır. Bilgili bir saldırgan launcher'ı değiştirebilir, bellekteki
  oturum anahtarını okuyabilir ve "temiz" heartbeat taklit edebilir. Sistem bu nedenle **bilinen, hazır**
  hileleri ve launcher'ı atlatmaya uğraşmayan kullanıcıları yakalar; sunucu tarafı kontrollerin
  (event doğrulama, `sv_pureLevel`, yetki kontrolleri) yerini tutmaz.
- FiveM sürecine dokunulmaz (bellek okuma/enjeksiyon yok). FiveM içine enjekte edilen menüler çoğu zaman
  dışarıdan görünmez.
- İmza listesi (`rules.json`) sunucuda tutulur ve repoya girmez; launcher listeyi oturum açınca alır.
  Oturumu olan biri listeyi görebilir.
- Oturum Discord hesabına bağlıdır. Aynı Discord hesabı açık iki bilgisayarda launcher temiz olanda,
  oyun hileli olanda çalıştırılabilir. `au_launcher_bind_ip` bunu farklı ağlardan engeller (aynı ev ağındaki
  iki bilgisayarı engellemez); IPv4/IPv6 farkı yüzünden yanlış red olabileceği için varsayılan kapalıdır.
- HWID istemcinin bildirdiği değerdir; değiştirilebilir. Ban kaçırmayı yalnız zorlaştırır.

Sistemin **koruduğu** şeyler:

- Başkası adına ban yazılamaz: ban yalnız o Discord hesabının OAuth ile açılmış oturum anahtarıyla
  imzalanmış istekle yazılır ve bulgu sunucudaki kurala karşı yeniden doğrulanır.
- Replay, eski zaman damgası, yanlış uç için imza, sahte imza reddedilir (sabit zamanlı karşılaştırma).
- Discord client secret, HWID pepper, bot token ve veritabanı şifresi yalnız sunucuda (convar / `.env`).
- Ham donanım kimliği saklanmaz; yalnız pepper ile HMAC'lenmiş özet.
- Ban itirazı yalnız banın sahibi Discord hesabıyla açılabilir; "kod yok" ve "kod başkasının" aynı
  mesajı verir (kod tahmini/sızıntı yok). Yetkili butonları rolü sunucu tarafında yeniden kontrol eder.
- Kanıt metinleri (pencere başlıkları vb.) Discord'da kaçışlanır; hiçbir mesaj @everyone/@here/rol
  etiketleyemez.
- Hız sınırı: oturumsuz istekler IP başına, imzalı istekler oturum başına. Proxy arkasında
  `X-Forwarded-For`'un yalnız en sağdaki (proxy'nin eklediği) değeri kullanılır.
- Ekran görüntüleri resource klasörü dışında, sunucunun ürettiği rastgele adla saklanır ve süresi
  dolunca silinir.

Test ve tarama sonuçları: [docs/SECURITY_REPORT.md](docs/SECURITY_REPORT.md).
