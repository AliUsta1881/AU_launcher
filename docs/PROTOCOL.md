# AU_launcher protokolü

Launcher ile FXServer resource'u (`AU_launcher`) arasındaki sözleşme. Her iki taraf da bu belgeye göre test edilir;
ortak test vektörü `docs/test-vectors.json` dosyasındadır.

## Taşıma

- Taban adres: `https://<sunucu-id>.users.cfx.re/AU_launcher` (FXServer `web_baseUrl` + resource adı).
- Launcher **yalnızca HTTPS** kabul eder. Tek istisna geliştirme için `http://127.0.0.1` / `http://localhost`.
- Bütün istekler `POST`, gövde `application/json`, UTF-8.
- Yanıt: `{"ok": true, ...}` ya da `{"ok": false, "error": "<kod>"}`. Hata kodları iç ayrıntı içermez.

## Uçlar

### `POST /session/start` (imzasız)

```json
{
  "launcherVersion": "1.0.0",
  "consentVersion": "2026-12-01",
  "oauthCode": "<discord authorization code>",
  "codeVerifier": "<PKCE verifier, 43-128 karakter>",
  "redirectUri": "http://127.0.0.1:47801/callback",
  "hwid": "<64 hex: SHA256(MachineGuid | sistem birimi seri no)>"
}
```

Sunucu: sürüm ≥ `au_launcher_min_version`, rıza sürümü = `au_launcher_consent_version`, `redirectUri` izinli port
listesinde, Discord'dan kod takası (client secret sunucuda), `GET /users/@me`. `hwidHash = HMAC-SHA256(pepper, hwid)`.
Discord kimliği ya da hwidHash aktif bir AU banına denk gelirse:

```json
{ "ok": false, "error": "banned", "banCode": "AU-7K2M-9QXD" }
```

Başarılıysa (aynı Discord hesabının eski oturumu kapanır):

```json
{
  "ok": true,
  "sessionId": "<22 karakter base64url>",
  "sessionKey": "<32 bayt, base64>",
  "discordId": "123456789012345678",
  "username": "oyuncu",
  "heartbeatSeconds": 30,
  "scanSeconds": 15,
  "connectAddress": "cfx.re/join/abc123",
  "rules": { "version": "...", "processNames": [], "fileHashes": [], "windowTitlePatterns": [], "driverNames": [] }
}
```

### İmzalı zarf (heartbeat, detect, end)

```json
{ "sessionId": "...", "seq": 7, "ts": 1764806400, "payload": "<JSON metni>", "sig": "<64 hex>" }
```

- `canonical = "AU1\n" + path + "\n" + sessionId + "\n" + seq + "\n" + ts + "\n" + sha256hex(payload)`
- `sig = hex(HMAC-SHA256(base64decode(sessionKey), utf8(canonical)))`
- Sunucu: imza sabit zamanlı karşılaştırılır, `seq` bir öncekinden büyük olmalı, `|now - ts| ≤ 60` sn.
  Herhangi biri tutmazsa `401 {"error":"bad_signature"|"replay"|"stale"}`.

### `POST /session/heartbeat`

payload: `{"rulesVersion": "...", "fivemRunning": true}` → `{"ok": true}` ya da kurallar değiştiyse `{"ok": true, "rules": {...}}`.

### `POST /session/detect`

payload:

```json
{
  "findings": [
    { "kind": "process", "ruleId": "p:0", "name": "x.exe", "path": "C:\\...\\x.exe", "sha256": "<64 hex>" },
    { "kind": "window",  "ruleId": "w:2", "title": "..." },
    { "kind": "driver",  "ruleId": "d:1", "name": "x.sys" },
    { "kind": "file",    "ruleId": "h:3", "name": "y.exe", "path": "...", "sha256": "<64 hex>" }
  ],
  "screenshot": "<base64 JPEG/PNG, ≤ 4 MB çözülmüş>",
  "screenshotType": "jpeg"
}
```

Sunucu kanıtı doğrular, banı yazar, oyuncu oyundaysa düşürür, oturumu kapatır → `{"ok": true, "banCode": "AU-..."}`.

### `POST /session/end`

payload `{}` → oturum kapanır.

## Kural listesi (sunucuda, repoda değil)

`<au_launcher_data_dir>/rules.json` — örnek: `resource/AU_launcher/rules.example.json`.

| Alan | Eşleşme |
|------|---------|
| `processNames` | süreç dosya adı, büyük/küçük harf duyarsız tam eşleşme |
| `fileHashes` | süreç dosyasının SHA256'sı (küçük harf hex) |
| `windowTitlePatterns` | .NET regex, büyük/küçük harf duyarsız, 50 ms zaman aşımı |
| `driverNames` | yüklü sürücü dosya adı, büyük/küçük harf duyarsız tam eşleşme |

`ruleId` biçimi: `p:<sıra>`, `h:<sıra>`, `w:<sıra>`, `d:<sıra>` (sunucu bulguyu kendi listesine karşı yeniden doğrular).

## Ban kodu

`AU-XXXX-XXXX`, alfabe Crockford base32 (`0-9 A-H J K M N P-T V-Z`), 40 bit rastgele.
