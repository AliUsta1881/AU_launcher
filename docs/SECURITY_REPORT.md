# Güvenlik ve test raporu

Tarih: 2026-12-04 · Kapsam: `launcher/` (C# .NET 10), `resource/AU_launcher/` (FXServer JS), `bot/` (Node.js/TS),
`.github/workflows/`.

## Özet

| Kontrol | Araç | Sonuç |
|---|---|---|
| Launcher birim testleri | xunit.v3 4.0.3 (Microsoft.Testing.Platform) | 126/126 geçti |
| Resource birim testleri | `node --test` | 68/68 geçti |
| Bot birim testleri + tip kontrolü | vitest 5.1.2, `tsc --noEmit` (strict) | 76/76 geçti, 0 tip hatası |
| SAST | semgrep 1.x — `p/default p/csharp p/javascript p/typescript p/nodejs p/secrets p/owasp-top-ten p/github-actions` | 0 bulgu, 0 hata (156 dosya) |
| Sır taraması | gitleaks 8.30 — staged + klasör | 0 sızıntı |
| .NET bağımlılıkları | `dotnet list package --vulnerable --include-transitive` / `--deprecated` | 0 zafiyetli, 0 kullanım dışı |
| npm bağımlılıkları | `npm audit`, `npm audit signatures` | 0 zafiyet; 72 imza + 34 attestation doğrulandı |
| Derleyici analizi | .NET analyzers `latest-recommended`, `TreatWarningsAsErrors` | 0 uyarı |
| Manuel inceleme | security-review skill'i (OWASP tabanlı) | 3 bulgu, hepsi düzeltildi (aşağıda) |
| CodeQL (C#, JS/TS, Actions) | GitHub Actions `security.yml` | **Yerelde çalıştırılmadı**; ilk push'ta Actions'ta çalışacak |
| Bağımlılık incelemesi | `actions/dependency-review-action` (PR'larda) | Actions'ta çalışacak |

## Düzeltilen bulgular

### Araç bulguları

- **Değişebilir Action etiketleri (semgrep, github-actions).** Tüm Action'lar commit SHA'sına sabitlendi
  (yanında sürüm yorumu). Dependabot'a 7 günlük `cooldown` eklendi.
- **Sunucuda dinamik RegExp, ReDoS (semgrep detect-non-literal-regexp).** Pencere başlığı deseni artık
  sunucuda çalıştırılmıyor. JS regex'inde zaman aşımı yok; .NET sözdizimi de farklı. Sunucu kural
  index'ini ve başlığın varlığını doğruluyor. Bulgu zaten oturum sahibinin imzasıyla geliyor, yani sahte
  bulgu yalnız göndereni banlayabilir. Felaket desenle hız testi eklendi.
- **Yol birleştirme (semgrep path-join-resolve-traversal).** Ekran görüntüsü adları `safeJoin` ile
  `^[a-f0-9]{32}\.(jpg|png)$` kalıbına zorlanıyor ve sonucun klasör içinde kaldığı doğrulanıyor.
  Kalan uyarılar yanlış pozitif olduğu için gerekçeli `nosemgrep` ile kapatıldı:
  - `screenshots.js` `safeJoin`: klasör convar'dan gelir.
  - `main.js` `lib()`: sabit modül adları.
- **.NET `$` sondaki satır sonunu kabul ediyor (testte bulundu).** `IsBanCode("AU-7K2M-9QXD\n")` true
  dönüyordu. Tüm `GeneratedRegex` kalıpları `\z` ile bitiyor.
- **xunit 2.9.3 kullanım dışı (Legacy).** Testler xunit.v3'e taşındı; `global.json` Microsoft.Testing.Platform
  çalıştırıcısını seçiyor.
- **gitleaks: 19 yanlış pozitif.** Kaynakları:
  - testlerdeki sahte Discord ID'leri (`123456789012345678`, `223456789012345678`);
  - herkese açık test vektörü anahtarı (`docs/test-vectors.json`, 0..31 baytları).

  `.gitleaks.toml` yalnız bu tam değerleri izin listesine alıyor.

### Manuel inceleme bulguları

1. **X-Forwarded-For sahteleme ile hız sınırı atlatma (Orta).** `trust_proxy` açıkken başlığın *ilk*
   değeri kullanılıyordu. Bu değeri istemci yazabilir, böylece her istekte farklı IP gösterebilirdi. Artık
   proxy'nin eklediği *en sağdaki* değer kullanılıyor (`main.js` `clientIp`).
2. **Ortak IP kovası ile toplu düşürme (Orta, erişilebilirlik).** Tüm istekler IP başına sınırlanıyordu.
   cfx.re proxy'si ya da NAT arkasında oyuncular tek kovayı paylaşıyordu. Bu durumda heartbeat'ler
   reddedilip herkes "launcher sinyali yok" diye atılabilirdi. Artık:
   - geçerli bir oturumun imzalı istekleri oturum başına sınırlanıyor;
   - diğer istekler IP başına sınırlanıyor.

   Test eklendi.
3. **Karardan sonra itiraz kanalları kapanmıyordu (Düşük, mantık).** "Banı kaldır/onayla" itirazı kapatıyordu.
   Ardından "Kapat" butonu "açık değil" diyordu, kanallar silinmiyor ve transkript alınmıyordu. Artık itiraz,
   kanıt kanalı ID'si üzerinden bulunuyor. Karar bir kez verilebiliyor, "Kapat" karardan sonra da çalışıyor.
   Saf `checkStaffAction` fonksiyonu ve testleri eklendi.

Ek sertleştirme: isteğe bağlı `au_launcher_bind_ip`, oyun bağlantısının launcher oturumuyla aynı IP'den
gelmesini ister. Varsayılan olarak kapalıdır; nedeni [SECURITY.md](../SECURITY.md) içinde.

## Saldırı testleri (otomatik, birim testlerinde)

- **İmzalı zarf:**
  - sahte imza, başka oturumun anahtarı, başka uç için imza;
  - replay (aynı/küçük seq), ±60 sn dışı zaman damgası;
  - imzasız istekte seq/zaman bilgisi sızmaması.
- **Girdi doğrulama:**
  - bozuk JSON, dizi/null gövde, aşırı büyük gövde (16 KB / 6 MB);
  - prototip kirletme (`__proto__`);
  - SQL enjeksiyonu dizgileri (her sorguda yer tutucu sayısı = parametre sayısı).
- **Ekran görüntüsü:** tür/sihirli bayt uyuşmazlığı, sahte içerik (HTML, EXE), path traversal adları.
- **OAuth:**
  - geçersiz redirect URI, PKCE verifier biçimi;
  - `state` uyuşmazlığı, yinelenen parametre;
  - loopback'e yavaş istemci (slowloris), yalnız `127.0.0.1` dinleme.
- **Launcher API istemcisi:** yönlendirme reddi, yanlış content-type, 1 MB üstü yanıt, http (loopback dışı) base URL reddi.
- **Bot:**
  - başkasının ban koduyla itiraz;
  - kod tahmini (yok/başkası aynı mesaj);
  - rolsüz buton;
  - başka kanaldan buton;
  - markdown/mention/davet kaçışı;
  - embed sınırları;
  - çift karar yarışı.
- **Kural dosyası:** bozuk/aşırı büyük liste, dosya adında yol karakterleri.

## Bilinçli kabul edilen riskler

[SECURITY.md](../SECURITY.md) "Tehdit modeli" bölümüne bak. Özetle:
- istemci tarafı kontrol atlatılabilir;
- aynı Discord hesabıyla iki bilgisayar kullanılabilir;
- HWID istemci beyanıdır;
- FiveM içine enjekte edilen menüler görünmeyebilir.

## Oyunda / canlıda denenmedi

Aşağıdakiler yalnız birim testleriyle doğrulandı, gerçek ortamda **denenmedi**:

- cfx.re `*.users.cfx.re/AU_launcher/` proxy'si:
  - `req.path` önekini doğru temizliyor mu;
  - `X-Forwarded-For` davranışı;
  - `Content-Length` başlığı gelmezse FXServer gövdeyi nasıl sınırlıyor.
- FXServer içinde mutlak yol `require`, `oxmysql` `query_async` export'u ve `GetPlayerEndpoint` biçimi.
- Discord OAuth2 PKCE kod takası (gerçek uygulama ile).
- GDI ekran görüntüsü: özel tam ekran DirectX'te siyah çıkabilir.
- WPF arayüzü hiç çalıştırılmadı (rıza, giriş, oyna, ban ekranları).
- Bot gerçek bir Discord sunucusuna hiç bağlanmadı. Denenmeyenler:
  - kanal izinleri;
  - ekler;
  - transkript.
- Veritabanı şeması (`sql/install.sql`) ve bot kullanıcısı (`bot/sql/bot_user.sql`) MariaDB'de uygulanmadı.
- qbx_core `bans` tablosuna yazılan satırın qbx_core girişte gerçekten reddettiği.

## Yeniden çalıştırma

```powershell
cd launcher; dotnet test --solution AULauncher.slnx -c Release
cd resource; npm test
cd bot; npm ci --ignore-scripts; npm run typecheck; npm test; npm audit; npm audit signatures
gitleaks dir --redact .
semgrep scan --config p/default --config p/csharp --config p/javascript --config p/typescript --config p/nodejs --config p/secrets --config p/owasp-top-ten --config p/github-actions --metrics=off .
```
