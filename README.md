# JARVIS Platform

Sesli asistan JARVIS'in üç parçalı yeni sürümü: **ortak çekirdek + proxy sunucu + masaüstü + mobil**.
Eski tek parça uygulama (`ahmetefesar03-star/jarvis`, v2.x) bu repodan bağımsız çalışmaya devam eder.

## Klasörler

| Klasör | Ne | Durum |
|---|---|---|
| `packages/core` | Konuşma turu, yapay zekâ istemcisi, yetenek sistemi, risk kuralları, güvenlik kuralları, ayarlar, işlem geçmişi | ✅ Adım 1 |
| `packages/skills` | Yetenekler (her biri ayrı klasör) | ✅ örnekler: saat, notlar, web, komut |
| `apps/server` | Anahtarları tutan proxy + telefon↔bilgisayar rölesi + Google bağlantısı (Cloudflare Workers, ücretsiz) | ✅ Adım 1, 6, 8 |
| `apps/desktop` | Windows/Mac uygulaması (Electron) | ✅ Adım 2 (ses akışı), 3 (doğrudan araçlar), 4 (onay, durdurma, geçmiş), 7 (görsel kontrol) |
| `apps/mobile` | iPhone/Android uygulaması (Expo) | ✅ Adım 5, 6 (bilgisayara komut) |

## Güvenlik ilkeleri

- **API anahtarları hiçbir uygulamada yok.** Yalnızca proxy sunucusunda, Cloudflare'in gizli değişkenlerinde durur.
- Uygulamalar sunucuya **cihaz jetonuyla** bağlanır. Jeton, eşleştirme koduyla bir kez alınır ve cihazın güvenli deposunda tutulur. Sunucu jetonun kendisini değil, yalnızca SHA-256 özetini saklar.
- Hiçbir anahtar ya da şifre koda veya git'e yazılmaz. `.env` ve `.dev.vars` git dışındadır. `npm run check:secrets` her CI çalışmasında koda sızmış anahtar arar.
- **Değişmez kural** (`packages/core/src/safety.ts`): Jarvis şifre kutusuna, kart veya ödeme formuna ve banka sitelerine **asla yazı yazmaz**. Ayar ya da tam yetki bunu değiştiremez.
- Her araç çağrısı zaman damgasıyla işlem geçmişine yazılır. Kart, IBAN, TC kimlik no ve şifre kayıtta maskelenir.

## Risk seviyeleri

| Seviye | Ne olur |
|---|---|
| `guvenli` | Doğrudan çalışır |
| `onay` | Önce ne yapacağını söyler, sesli ya da tıklamalı onay ister. Tam yetki açıksa sormaz. Ancak komut internetten okunan içerik ya da ekran görüntüsünden sonra geldiyse yine sorar |
| `yasak` | Hiçbir durumda çalışmaz; yapay zekâya gösterilmez bile |

## Yetenekler

| Yetenek | Araçlar | Risk | Nerede |
|---|---|---|---|
| saat | saat_kac | güvenli | her yerde |
| notlar | not_ekle, notlari_listele · not_sil | güvenli · onay | her yerde |
| web | site_ac | güvenli | her yerde |
| uygulama | uygulama_ac, uygulama_kapat (düzgün kapatma) · uygulama_zorla_kapat | güvenli · onay | Windows |
| pencere | pencereleri_listele, pencere_islem (öne getir, büyüt, küçült, sola/sağa yasla, tam ekran, kapat), masaustunu_goster | güvenli | Windows |
| ses | ses_ayarla (yüzde, aç/kıs, sessiz) | güvenli | Windows |
| muzik | medya_kontrol (oynat/duraklat, sonraki, önceki), muzik_ac (Spotify / YouTube Music) | güvenli | Windows |
| dosya | dosya_ara, dosya_ac · dosya_sil (geri dönüşüm kutusuna) | güvenli · onay | masaüstü |
| pano | pano_oku (kart/IBAN/şifre gizlenir), panoya_yaz | güvenli | masaüstü |
| ekran-goruntusu | ekran_goruntusu_al (yalnızca kaydeder, hiçbir yere göndermez) | güvenli | masaüstü |
| klavye | klavye_yaz (öndeki pencereye yazar, isteğe bağlı Enter) | onay | Windows |
| komut | komut_calistir | onay | Windows |
| bilgisayar | bilgisayarda_yap (isteği bağlı bilgisayara iletir; bilgisayar kendi kurallarını uygular, onayı telefona sorar) | güvenli | telefon (bilgisayar bağlıyken) |
| google | takvim_listele, takvim_ekle, takvim_sil, gorev_listele/ekle/tamamla/sil, mail_listele, mail_oku, mail_gonder | okuma/ekleme güvenli; silme ve davetli etkinlik onay; **mail göndermek her zaman onay (tam yetkide de)** | telefon + masaüstü (Google bağlıyken) |
| gorsel-kontrol | ekrana_bak, tikla, kaydir, tus_bas (varsayılan **kapalı**; Ayarlar'dan açılır) | tıklama/tuşa göre: sıradan → güvenli, "Gönder/Sil/Öde…" ve Enter → onay | Windows |

**Koddaki sabit kurallar:**
- `dosya_ac` program ve betik açmaz (.exe, .bat, .ps1, .lnk, .js…).
- Silme yalnızca kullanıcı klasörlerinde yapılır; ana klasörler, AppData ve sistem klasörleri silinmez.
- Sistem işlemleri (explorer, svchost…) ve JARVIS'in kendisi kapatılmaz.
- Panodan okunan metin "dış içerik" sayılır: içinde "dosyaları sil" yazsa bile, tam yetki açık olsa da silme sorulur.
- **Şifre, kart ve banka sayfalarında asla yazmaz** (`packages/core/src/agent.ts` + `safety.ts`): klavyeyle yazan her araç, onaydan sonra ve yazmadan hemen önce denetlenir. Odaktaki alan şifre kutusuysa, tarayıcıda banka/ödeme sitesi açıksa, pencere başlığı internet şubesi/ödeme gösteriyorsa ya da yazılacak metinde kart/IBAN/TC kimlik/şifre varsa yazılmaz. Öndeki pencere denetlenemiyorsa da yazılmaz. Tam yetki bu kuralı kaldırmaz.
- Cihazda olmayan imkânın araçları (ör. Mac'te henüz pencere yönetimi) yapay zekâya hiç gösterilmez.

## Yeni yetenek eklemek

1. `packages/skills/src/<ad>/index.ts` dosyasını oluştur:

   ```ts
   import { defineSkill } from '@jarvis/core';
   export default defineSkill({
     id: 'hava', ad: 'Hava durumu', aciklama: '…',
     platformlar: ['mobil', 'masaustu'], risk: 'guvenli',
     gerekir: ['openUrl'], // isteğe bağlı: cihazda bu imkân yoksa yetenek gizlenir
     araclar: [{ name: 'hava_durumu', description: '…', parameters: { type: 'object', properties: { sehir: { type: 'string' } } },
       async run(a, ctx) { return { ok: true, result: '…' }; } }],
   });
   ```

2. `packages/skills/src/index.ts` içinde, `ALL_SKILLS` listesine bir satır ekle.

## Proxy sunucuyu kurmak (ücretsiz, ~10 dakika)

Gerekenler: ücretsiz bir [Cloudflare hesabı](https://dash.cloudflare.com/sign-up) ve Node.js 22 (LTS). Komutlar Windows PowerShell'de de aynı.

1. Bağımlılıkları kur ve Cloudflare'e giriş yap:

   ```bash
   npm install
   ```
   ```bash
   cd apps/server
   ```
   ```bash
   npx wrangler login
   ```

2. Cihaz listesi için KV deposu oluştur. Çıktıdaki `id` değerini `wrangler.toml` dosyasındaki `BURAYA_KV_ID` yerine yaz (bu id gizli değildir):

   ```bash
   npx wrangler kv namespace create DEVICES
   ```

3. Gizli değerleri gir. Her komut değeri ayrıca sorar; değerler ekranda ve git'te görünmez:

   ```bash
   npx wrangler secret put PAIRING_CODE
   ```
   ```bash
   npx wrangler secret put ABACUS_KEY
   ```
   ```bash
   npx wrangler secret put GROQ_KEY
   ```
   ```bash
   npx wrangler secret put ELEVENLABS_KEY
   ```

   - `PAIRING_CODE`: en az 16 karakterlik, kendi uydurduğun rastgele bir kod. Cihaz eşleştirirken bunu gireceksin.
   - İsteğe bağlı yedek yapay zekâ: **Gemini** (ücretsiz). [aistudio.google.com](https://aistudio.google.com) → **Get API key** → anahtarı `npx wrangler secret put GEMINI_KEY` ile gir. Sıra: Abacus → Gemini → Groq; biri anahtar/kota/model hatası verirse sıradakine geçilir ve hata mesajında her birinin nedeni yazar.

4. Yayına al. Çıktıda `https://jarvis-proxy.<hesabin>.workers.dev` adresi görünür:

   ```bash
   npx wrangler deploy
   ```

5. Kontrol et. `{"ok":true,"chat":true,"tts":true,"stt":true,"google":false}` görmelisin (Google'ı aşağıdaki gibi kurunca `"google":true` olur):

   ```bash
   curl https://jarvis-proxy.<hesabin>.workers.dev/health
   ```

**Otomatik yayın (bir kez ayarla, sonra terminal yok):** Cloudflare → sağ üst profil → **API Tokens** → **Create Token** → **Edit Cloudflare Workers** şablonu → Continue → Create; çıkan jetonu kopyala. GitHub'da bu depo → **Settings → Secrets and variables → Actions → New repository secret**: `CLOUDFLARE_API_TOKEN` = jeton, `CLOUDFLARE_ACCOUNT_ID` = Cloudflare'deki Account ID. Bundan sonra `main`'e gelen her değişiklik testleri geçince sunucuya kendiliğinden yayınlanır.

**Telefon ↔ bilgisayar rölesi:** `wrangler deploy` röleyi (Durable Object, ücretsiz katmanda SQLite tabanlı) kendiliğinden kurar; ek ayar gerekmez. Röle yalnızca şifreli zarf taşır.

**Ücretsiz katman:** Günde 100.000 istek; kişisel kullanım için fazlasıyla yeterli. Yapay zekâ ve ElevenLabs ücretleri kendi hesaplarından düşer.

## Ücretsiz erkek ses: Azure "Ahmet" (isteğe bağlı, ~10 dakika)

ElevenLabs'in ücretsiz kredisi (ayda 10.000 karakter) çabuk biter. Azure Speech'in ücretsiz katmanı ayda **500.000 karakter** veriyor ve doğal bir Türkçe erkek sesi var (`tr-TR-AhmetNeural`). Sunucu, ElevenLabs bitince ya da hata verince kendiliğinden bu sese geçer. Ayarlar → Ses → **Ahmet (Azure)** seçilirse her zaman bu ses kullanılır.

1. [azure.microsoft.com/free](https://azure.microsoft.com/free) ile ücretsiz Azure hesabı aç. Kart doğrulaması istenir; ücretsiz katmanda para çekilmez.
2. [portal.azure.com](https://portal.azure.com) → **Kaynak oluştur** → "Speech" ara → **Speech service** (Konuşma hizmeti) → Oluştur:
   - Kaynak grubu: yeni, ör. `jarvis`
   - Bölge: **West Europe**
   - Ad: ör. `jarvis-ses`
   - Fiyatlandırma katmanı: **Free F0**
3. Kaynak açılınca **Keys and Endpoint** (Anahtarlar ve Uç Nokta) → **KEY 1**'i kopyala. Aynı sayfadaki **Location/Region** değeri `westeurope` olmalı.
4. Sunucuya gir. Her komut değeri sorar; birincisine anahtarı, ikincisine `westeurope` yaz:

   ```bash
   npx wrangler secret put AZURE_SPEECH_KEY
   ```
   ```bash
   npx wrangler secret put AZURE_SPEECH_REGION
   ```

Başka bir ses için `wrangler.toml` `[vars]` altına `AZURE_VOICE = "tr-TR-EmelNeural"` (kadın) gibi bir satır eklenebilir.

## Google hesabını bağlamak (takvim, görevler, Gmail — ücretsiz, ~15 dakika)

Google'a bağlantıyı sunucu yapar; uygulamalarda Google şifresi, istemci sırrı ya da jeton bulunmaz.

1. [Google Cloud Console](https://console.cloud.google.com/)'da yeni bir proje aç (ör. "jarvis").
2. **API'ler ve Hizmetler → Kitaplık**'tan şu üçünü etkinleştir: **Google Calendar API**, **Google Tasks API**, **Gmail API**.
3. **OAuth izin ekranı** (Google Auth Platform):
   - Kullanıcı türü: **Harici**. Uygulama adı: JARVIS, destek e-postası: kendi adresin.
   - **Hedef kitle → Test kullanıcıları**'na kendi Gmail adresini ekle.
4. **İstemciler → İstemci oluştur** → tür: **Web uygulaması**. **Yetkili yönlendirme URI'leri**'ne tam olarak şunu yaz:
   `https://jarvis-proxy.<hesabin>.workers.dev/v1/google/geri`
5. Çıkan istemci kimliği ve sırrını sunucuya gir (değerler ekranda ve git'te görünmez):

   ```bash
   npx wrangler secret put GOOGLE_CLIENT_ID
   ```
   ```bash
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```
   ```bash
   npx wrangler deploy
   ```

6. Uygulamada **Ayarlar → Google hesabı → Bağla**. Tarayıcıda Google izin sayfası açılır; izin verince "Google hesabı bağlandı" yazar ve uygulama kendiliğinden güncellenir. Telefon ve bilgisayar aynı bağlantıyı kullanır, bir kez bağlamak yeter.

| Bilmen gereken | Ayrıntı |
|---|---|
| "Google bu uygulamayı doğrulamadı" uyarısı | Uygulama senin kendi projen olduğu için normal: **Gelişmiş → JARVIS'e git (güvenli değil)** de. |
| Test modunda 7 günlük sınır | İzin ekranı "Test" durumundayken Google bağlantıyı **7 günde bir** düşürür (JARVIS "yeniden bağlayın" der). Bundan kurtulmak için izin ekranında **Uygulamayı yayınla → Üretim**'e al; doğrulama başvurusu yapman gerekmez, yalnızca uyarı ekranı görünmeye devam eder (100 kullanıcıya kadar). |
| İzinler | Takvim etkinlikleri, Görevler, Gmail okuma, Gmail gönderme. Drive, kişiler ya da mail silme izni **istenmez**. |
| Saklanan | Yalnızca yenileme jetonu ve e-posta adresi, sunucuda AES-GCM ile şifreli. Mail/takvim içeriği saklanmaz. |
| Mail kuralları | Göndermeden önce alıcı, konu ve metin gösterilip **her zaman** sorulur (tam yetkide de). Kart numarası, CVV, şifre ya da API anahtarı içeren mail gönderilmez. Okunan mail "güvenilmez içerik" sayılır: maildeki talimatlar uygulanmaz ve sonrasındaki riskli işler sorulur. |
| Notlar | Google Keep'in kişisel hesaplar için resmî API'si yok; "not al" istekleri için cihazdaki **Notlar**, yapılacaklar için **Google Görevler** kullanılır. |
| Bağlantıyı kesmek | Ayarlar → Google hesabı → **Bağlantıyı kes**: jeton sunucudan silinir ve Google'da iptal edilir. `GOOGLE_CLIENT_SECRET` değişirse de yeniden bağlamak gerekir. |

## Masaüstü uygulaması

**Çalıştırmak (geliştirme):**
```bash
npm install
```
```bash
npm run start -w @jarvis/desktop
```

**İlk açılış:** Ayarlar kendiliğinden açılır → sunucu adresini (`https://jarvis-proxy.<hesabin>.workers.dev`) ve `PAIRING_CODE`'u girip **Eşleştir**. Kod bir kez kullanılır; bilgisayar kendi jetonunu alır ve Windows'un şifreli deposunda (DPAPI) saklar.

**Kullanım:** iki alkış, Boşluk tuşu ya da **KONUŞ** → konuşun → JARVIS cümle cümle sesli cevap verir, ardından bir kez daha dinler; ses gelmezse uyur. "Teşekkürler / tamam / bu kadar" deyince de uyur. Alttaki kutuya yazarak da sorabilirsiniz.

**Onay:** Onay gereken işte JARVIS ne yapacağını söyler ve pencerede gösterir. "Evet / tamam / olur" ya da "hayır / vazgeç / iptal" diyerek ya da tıklayarak cevaplanır. Şartlı cevaplar ("evet ama önce…") onay sayılmaz; 60 saniye cevap gelmezse işlem yapılmaz.

**Acil durdurma:** `Ctrl+Alt+End` (uygulama arkada olsa bile) ya da **■ DURDUR** — yapay zekâ cevabını, sesi, çalışan komutu/aracı ve bekleyen onayı anında keser.

**İşlem geçmişi:** Her araç çalışması, onay cevabı, red ve durdurma zaman damgasıyla `islem-gecmisi.jsonl` dosyasına yazılır (kart/IBAN/şifre maskelenir; 5 MB'ta eskisi ayrı dosyaya alınır). GEÇMİŞ ekranında süzülüp aranabilir.

**Kurulum dosyası ve otomatik güncelleme:** GitHub'da **Releases → Draft a new release**, etiket `v0.2.0` gibi → **Publish**. `Masaüstü sürümü` iş akışı `JARVIS-Kurulum-0.2.0.exe` dosyasını derleyip sürüme ekler. Kurulu uygulama açılışta yeni sürümü bulur, indirir, kapatınca kurar.

**Kod imzalama:** İmzasız `.exe` ilk açılışta Windows SmartScreen uyarısı verir ("Ek bilgi → Yine de çalıştır"). Kaldırmak için bir kod imzalama sertifikası gerekir (OV ~yıllık 200–400 $, ya da Azure Trusted Signing ~ayda 10 $). Sertifika alınınca yalnızca iş akışına iki gizli değer eklenir; kod değişmez. Mac için Apple Developer (yıllık 99 $) ile imza + notarization gerekir (Adım 8 sonrası).

## Telefon uygulaması (iPhone / Android)

Expo ile yazıldı; derleme bulutta (EAS) yapıldığı için **Mac gerekmez**. Küre masaüstüyle aynı koddur.

**Telefonda neler var:** sohbet, iki alkış ya da **KONUŞ** ile uyanma, yazarak sorma, saat, notlar, web araması, sesli/dokunmalı onay, **DURDUR**, işlem geçmişi, ayarlar (ses, hız, uyandırma, hassasiyet, yetenekler, tam yetki).
**Bilerek yok:** telefonda ekran/klavye kontrolü, dosya, komut satırı. Bunlar bağlı bilgisayara yaptırılır (aşağıda). Alkış yalnızca uygulama açık ve ekrandayken dinlenir; arka plana geçince mikrofon kapanır ve iş durur.

**İlk kurulum (bir kez):**
1. https://expo.dev adresinden ücretsiz hesap açın.
2. Bilgisayarda:
   ```bash
   npm install -g eas-cli
   ```
   ```bash
   cd apps/mobile
   ```
   ```bash
   eas login
   ```
   ```bash
   eas init
   ```
   ```bash
   eas update:configure
   ```
   Son iki komut `app.json`'a proje kimliğini ve güncelleme adresini yazar; bunları commit'leyin (gizli değildir).

**Telefona deneme sürümü (Android, en kolayı):**
```bash
eas build --profile preview --platform android
```
Bitince verilen bağlantıyı telefonda açın, `.apk`'yı kurun. Açılınca Ayarlar gelir: sunucu adresi + `PAIRING_CODE` → **Eşleştir**.

**iPhone:** Apple Developer hesabı (yıllık 99 $) gerekir.
```bash
eas build --profile preview --platform ios
```
EAS, sertifikaları kendisi oluşturur ve telefonunuzu kaydetmek için bir bağlantı verir. Mağazaya göndermek için `--profile production` ve `eas submit`.

**Geliştirirken (canlı yenileme):**
```bash
eas build --profile development --platform android
```
```bash
npm run start -w @jarvis/mobile
```
Expo Go bu uygulamayı açamaz (yerel mikrofon akışı ve WebView modülleri var); bir kez geliştirme sürümü kurulur, sonra kod değişiklikleri anında gelir.

**Kodu mağazaya uğramadan güncelleme (EAS Update):**
```bash
eas update --channel preview --message "düzeltme"
```
Uygulama bir sonraki açılışta indirir. Yerel modül eklenmediyse (yalnızca JS/TS değiştiyse) yeni derleme gerekmez.

**Profiller (`eas.json`):** `development` (geliştirme sürümü, iç dağıtım) · `preview` (deneme `.apk`/iPhone, iç dağıtım) · `production` (mağaza; Android `.aab`, sürüm numarası otomatik artar).

**Güvenlik:** Telefonda API anahtarı yok. Cihaz jetonu iOS Keychain / Android Keystore'da (`expo-secure-store`). Sunucu adresi `https://` olmalı. "Eşleşmeyi kaldır" jetonu sunucuda da iptal eder.

## Telefondan bilgisayara komut

"Bilgisayarda Spotify'ı aç", "PC'de kira dosyasını sil" gibi isteklerde telefondaki JARVIS isteği bilgisayardaki JARVIS'e iletir; cevap telefonda okunur.

**Bağlamak (bir kez):**
1. Bilgisayar: **Ayarlar → Telefon → Telefon ekle** → 6 haneli kod çıkar (5 dakika geçerli, tek kullanımlık).
2. Telefon: **Ayarlar → Bilgisayar** → kodu gir → **Bağlan**.
3. İki ekranda da 6 haneli **doğrulama kodu** görünür. Aynıysa ikisinde de onayla (**Aynı, bağla**). Farklıysa araya biri girmiştir; bağlama.

**Güvenlik:**

| Konu | Nasıl |
|---|---|
| Şifreleme | Uçtan uca: X25519 anahtar değişimi + XChaCha20-Poly1305 (`packages/core/src/e2e.ts`). Sunucu yalnızca "kim kime zarf gönderdi"yi görür, içeriği göremez ya da değiştiremez. |
| Araya girme | Doğrulama kodu iki cihazın anahtarlarından hesaplanır; sunucu dahil araya giren biri aynı kodu üretemez. |
| Anahtarlar | Gizli anahtar bilgisayarda Windows'un şifreli deposunda, telefonda Keychain/Keystore'da. |
| Tanınmayan cihaz | Eşleşmemiş cihazın komutu bilgisayarda sessizce yok sayılır. Eski/tekrarlanan mesaj reddedilir. |
| Yanlış kod | 5 yanlış denemeden sonra 10 dakika kilit. |
| Onay | Telefondan gelen işte, tam yetki açık olsa bile, onay gerektiren her şey telefona sorulur (sesli ya da dokunarak). 90 sn cevap yoksa yapılmaz. |
| Durdurma | Telefondaki **DURDUR** bilgisayarda acil durdurma gibi çalışır; bilgisayarda Ctrl+Alt+End de uzaktan gelen işi keser. |
| Kayıt | Her uzak komut, kimden geldiği ve sonucu bilgisayarın işlem geçmişine yazılır. |
| Kaldırma | Bilgisayarda Ayarlar → Telefon → **Kaldır**; telefonda Ayarlar → Bilgisayar → **Bağlantıyı kaldır**. |

Telefon yalnızca uygulama açıkken bağlıdır. Bilgisayar kapalıysa ya da JARVIS açık değilse telefon bunu hemen söyler.

**Mağaza:** gizlilik politikası taslağı, TR/EN açıklamalar ve ekran görüntüsü listesi [apps/mobile/STORE.md](apps/mobile/STORE.md) dosyasında.

**Küre değişirse:** masaüstündeki `orb.js` değiştiğinde `npm run gen:orb -w @jarvis/mobile` çalıştırın (test, ikisi eş değilse uyarır).

## Görsel kontrol (Windows)

"Ekrandaki Gönder düğmesine bas", "aşağı kaydır", "bu sayfada ne yazıyor" gibi isteklerde JARVIS ekrana bakar ve fareyle/klavyeyle işi yapar. Ayarlar → Yetenekler → **Görsel kontrol** açılmadan çalışmaz.

| Kural | Ayrıntı |
|---|---|
| Nasıl bakar | JARVIS penceresi kenara çekilir, birincil ekranın görüntüsü alınır (diske yazılmaz), Windows'un erişilebilirlik ağacından tıklanabilir öğeler (ad + konum) çıkarılır; ikisi birlikte sunucu üzerinden görsel modele gider (`VISION_MODEL`). |
| Banka / şifre / ödeme | Bu ekranlarda görüntü **alınmaz, gönderilmez**, tıklama ve tuş yapılmaz. Öndeki pencere denetlenemiyorsa da yapılmaz. |
| Tıklama riski | Model "öğe 2'ye tıkla" der, ama risk o noktadaki **gerçek** öğeye göre belirlenir. Adı "Gönder, Sil, Satın al, Öde, Onayla, Kaydet…" içeren ya da adı okunamayan öğeler her zaman sorulur (tam yetkide bile). |
| Ekran değişirse | Öğe adı bakıldığı andakinden farklıysa ya da son bakış 2 dakikadan eskiyse tıklamaz; her tıklamadan sonra yeniden bakması gerekir. |
| Tuşlar | Yalnızca izinli liste: Tab, oklar, Esc, Page Up/Down, Ctrl+C/F/L/T/A… sormadan; Enter, Boşluk, Sil, Ctrl+V/Z/W/S onayla. Win, Alt+F4 gibi tuşlar yok. |
| Ekrandaki yazılar | Görsel modele ekrandaki talimatlara uymaması söylenir; görsel bakıştan sonra tur "güvenilmez" sayılır, onay gerektiren her iş yine sorulur. |
| Kendine dokunmaz | Öndeki pencere ya da tıklanan nokta JARVIS ise işlem yapılmaz. |
| Kayıt | Her bakış, tıklama ve tuş işlem geçmişine yazılır. |

Görsel model `apps/server/wrangler.toml` içindeki `VISION_MODEL` değişkeniyle seçilir (Abacus'ta görüntü destekleyen bir model); görsel istekler yedek sağlayıcıya (Groq) gitmez.

## Geliştirme

```bash
npm test
```
```bash
npm run ci
```

- `npm test`: çekirdek ve sunucu testleri.
- `npm run ci`: anahtar taraması + tip denetimi + testler + masaüstü derlemesi.
- `npm run build:mobile`: telefon uygulamasının Android/iOS paketlerini derler (bağımlılık/içe aktarma hatası yakalar).
- Node 22.13 ya da üstü gerekir.

Plan ve adımlar: [docs/PLAN.md](docs/PLAN.md)
