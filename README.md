# AU_launcher

FiveM sunucuları için giriş launcher'ı + istemci tarafı hile tespiti + Discord ban itiraz sistemi.

- **Launcher** (C# / .NET 10, WPF): KVKK rızası → Discord ile giriş → bilgisayarı tarar → FiveM'i sunucuya bağlar.
  Bilinen bir hile bulursa kanıt + ekran görüntüsü gönderir, FiveM'i kapatır, ban kodunu gösterir.
- **FXServer resource** `AU_launcher` (server-side JS): launcher API'si, launcher'sız girişi reddetme,
  launcher kapanınca oyuncuyu düşürme, otomatik kalıcı ban (qbx_core `bans` tablosuna da yazar).
- **Discord botu** (Node.js / TypeScript): ban koduyla itiraz ticket'ı. Her itiraz için iki kanal açar:
  `itiraz-…` (oyuncu + `AU_Launch_Ban_Reader`) ve `kanit-…` (yalnız rol; bulgular, ekran görüntüsü, geçmiş banlar).

> Önemli: Bu bir **istemci tarafı** kontroldür ve atlatılabilir. Sınırlar için [SECURITY.md](SECURITY.md).

```
launcher/   AULauncher.slnx (Core, App, Tests)
resource/   AU_launcher/ (FXServer resource) + tests/ (node:test)
bot/        src/ + tests/ (vitest)
docs/       PROTOCOL.md, KVKK_AYDINLATMA.md, SECURITY_REPORT.md, test-vectors.json
```

## Kurulum

### 1. Discord uygulaması

1. [Discord Developer Portal](https://discord.com/developers/applications) → yeni uygulama.
2. **OAuth2 → Redirects**: `http://127.0.0.1:47801/callback`, `http://127.0.0.1:47802/callback`, `http://127.0.0.1:47803/callback`.
3. **Bot** → token al; **Privileged Gateway Intents → Message Content** aç (yalnız kapanış transkripti için).
4. Botu sunucuya `bot applications.commands` kapsamı ve şu izinlerle davet et: Kanalları Yönet, Mesaj Gönder,
   Mesaj Geçmişini Oku, Dosya Ekle, Bağlantı Yerleştir.
5. Sunucuda `AU_Launch_Ban_Reader` rolünü, itiraz kategorisini ve log kanalını oluştur.

### 2. Veritabanı

```sql
SOURCE resource/AU_launcher/sql/install.sql;
-- bot kullanıcısı: bot/sql/bot_user.sql içindeki yer tutucuları doldurup çalıştır
```

### 3. FXServer resource

`resource/AU_launcher` klasörünü sunucunun `resources` altına kopyala. `server.cfg`:

```cfg
# Gizli değerler: "set" kullan, "setr" KULLANMA (setr istemcilere gönderilir)
set au_launcher_discord_client_id "UYGULAMA_ID"
set au_launcher_discord_client_secret "CLIENT_SECRET"
set au_launcher_hwid_pepper "EN_AZ_32_KARAKTER_RASTGELE"
set au_launcher_data_dir "C:/fxserver/au_launcher_data"
set au_launcher_connect_address "cfx.re/join/xxxxxx"
set au_launcher_min_version "1.0.0"
set au_launcher_consent_version "2026-12-01"
# Geçiş döneminde launcher'sız girişe izin vermek için: set au_launcher_enforce "false"
# API'ye *.users.cfx.re proxy'si üzerinden gelindiğinde gerçek istemci IP'si için (X-Forwarded-For'un en sağdaki değeri):
# set au_launcher_trust_proxy "true"
# İsteğe bağlı: oyun bağlantısı launcher oturumuyla aynı IP'den gelmeli (trust_proxy gerekir; IPv4/IPv6 farkında yanlış red olabilir):
# set au_launcher_bind_ip "true"
add_ace group.admin au_launcher.bypass allow
ensure AU_launcher
```

`au_launcher_data_dir` **resources dışında** olmalı. İçine `rules.json` koy (biçim: `resource/AU_launcher/rules.example.json`).
Dosya değişince 15 sn içinde yeniden yüklenir. API adresi sunucu konsolunda `[AU_launcher] hazır. API: …` satırında yazar.

### 4. Bot

```powershell
cd bot
npm ci --ignore-scripts
copy .env.example .env   # doldur
npm run build
npm start
```

Sunucu açılışında başlaması için Windows Görev Zamanlayıcı'ya "bilgisayar başlarken" görevi olarak ekle.
Discord'da bir kanalda `/itiraz-panel` çalıştırarak paneli gönder.

### 5. Launcher

`launcher/src/AULauncher.App/launcher.example.json` dosyasını aynı klasöre `launcher.json` olarak kopyala ve
doldur (bu dosya `.gitignore`'da, repoya girmez). Sonra:

```powershell
cd launcher
dotnet publish src/AULauncher.App -c Release -o publish
```

`launcher.json` derlemede exe'ye gömülür; oyunculara yalnız `publish/AU_launcher.exe` dağıtılır. Exe'nin yanına
ayrıca `launcher.json` konursa gömülü ayarın yerine o kullanılır.
İmzasız exe'lerde Windows SmartScreen uyarı verir; kod imzalama sertifikası önerilir.

## Test

```powershell
cd launcher; dotnet test AULauncher.slnx -c Release
cd resource; npm test
cd bot; npm test
```

## Lisans

MIT
