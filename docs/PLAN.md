# Yol haritası

| # | Adım | Durum |
|---|---|---|
| 1 | Ortak çekirdek + proxy sunucu | ✅ |
| 2 | Masaüstü temel ses akışı (Electron, küre, alkış/buton, ElevenLabs) | ✅ |
| 3 | Doğrudan bilgisayar araçları (uygulama, site, dosya, ses, müzik, pano, ekran görüntüsü, pencere) | ✅ |
| 4 | Onay penceresi + acil durdurma (Ctrl+Alt+End) + işlem geçmişi ekranı | ✅ |
| 5 | Mobil uygulama (Expo, EAS Build/Update, app.json, eas.json, STORE.md) | ✅ |
| 6 | Telefondan bilgisayara komut (Durable Object röle, eşleştirme, uçtan uca şifreleme) | ✅ |
| 7 | Görsel kontrol (ekran görüntüsü + görsel model + fare/klavye) | ✅ |
| 8 | Takvim, görevler, mail (Google Takvim, Google Görevler, Gmail) | ✅ |

## Kararlar

| Konu | Karar | Neden |
|---|---|---|
| Kullanıcı | Şimdilik yalnızca sahibi | Sunucu kotası, ödeme ve hesap sistemi gerekmez |
| Monorepo | npm workspaces | Ek araç gerektirmez, Expo ile uyumlu |
| Masaüstü | Electron | Mevcut Node kodu (PowerShell araçları, OCR, pencere bilgisi) doğrudan taşınır; Tauri'de Rust ile baştan yazmak gerekirdi |
| Proxy | Cloudflare Workers | Ücretsiz, WebSocket ve Durable Objects destekli, gizli değişken yönetimi var |
| Beyin | Abacus (ana) → Groq (yedek) | Mevcut abonelik |
| Ses | ElevenLabs (TTS), Groq Whisper → ElevenLabs Scribe (STT) | |
| Tam yetki | Var, varsayılan kapalı | Yasak işler ve banka/şifre kuralı her durumda geçerli; mail göndermek her zaman sorulur |
| Google notları | Google Görevler | Google Keep'in kişisel hesaplar için resmî API'si yok; cihazdaki "Notlar" yeteneği de duruyor |
| Google bağlantısı | Sunucu tarafı OAuth (PKCE) | İstemci sırrı ve yenileme jetonu uygulamalarda değil sunucuda; telefon ve bilgisayar aynı hesabı kullanır |
