# JARVIS — Mağaza hazırlığı

Bu dosya App Store ve Google Play başvurusu için taslaktır. Yayından önce `[köşeli parantez]` içindeki yerleri doldurun.

## 1. Kimlik bilgileri

| Alan | Değer |
|---|---|
| Uygulama adı | JARVIS |
| Paket / Bundle ID | `com.efe.asistan` (iOS ve Android aynı) |
| Kategori | Verimlilik (Productivity) |
| Yaş sınırı | 4+ / Herkes (PEGI 3) |
| Fiyat | Ücretsiz, uygulama içi satın alma yok, reklam yok |
| İzinler | Yalnızca mikrofon |
| Destek e-postası | `[destek e-postası]` |
| Gizlilik politikası adresi | `[https://… /gizlilik]` (aşağıdaki metni bir sayfaya koyun, ör. GitHub Pages) |

## 2. Gizlilik politikası (taslak)

**JARVIS Gizlilik Politikası** — Son güncelleme: `[tarih]`

JARVIS, `[ad soyad]` tarafından geliştirilen kişisel bir sesli asistandır.

**Topladığımız veriler**
- **Ses:** Mikrofon yalnızca uygulama açık ve ekrandayken çalışır. Alkış algılama tamamen telefonda yapılır; bu ses hiçbir yere gönderilmez. Siz konuşmaya başladıktan sonraki kayıt, yazıya çevrilmesi için sunucumuza ve oradan konuşma tanıma hizmetine (Groq) gönderilir. Ses kayıtları telefonda ya da sunucuda saklanmaz.
- **Yazılı istekler ve cevaplar:** Söylediğiniz ya da yazdığınız metin cevap üretilmesi için yapay zekâ hizmetine (Abacus.AI, yedek olarak Groq) gönderilir. Cevap metni seslendirilmek için ElevenLabs'e gönderilir.
- **Telefonda kalanlar:** Ayarlarınız, notlarınız, son konuşma bağlamı ve işlem geçmişiniz yalnızca telefonunuzda saklanır. Cihaz jetonu işletim sisteminin güvenli deposunda (iOS Keychain / Android Keystore) durur.

**Bilgisayar bağlantısı (isteğe bağlı):** Telefonu kendi bilgisayarınıza bağlarsanız, "bilgisayarda …" istekleri uçtan uca şifreli olarak bilgisayarınıza iletilir. Sunucu bu mesajların içeriğini göremez; yalnızca iki cihazınız arasında taşır ve saklamaz.

**Google hesabı (isteğe bağlı):** Ayarlar → Google hesabı → "Bağla" ile izin verirseniz JARVIS, siz istediğinizde Google Takvim etkinliklerinizi, Google Görevler listenizi ve Gmail maillerinizi okur; etkinlik/görev ekler ve **yalnızca sizin onayınızla** mail gönderir. Google'ın verdiği yenileme jetonu sunucumuzda şifreli saklanır; mail ve takvim içerikleri sunucuda saklanmaz, yalnızca o anki isteği yanıtlamak için yapay zekâ hizmetine gönderilir. Google verileri reklam için kullanılmaz, satılmaz ve yapay zekâ modellerini eğitmek için kullanılmaz. JARVIS'in Google API'lerinden aldığı verileri kullanması [Google API Hizmetleri Kullanıcı Verileri Politikası](https://developers.google.com/terms/api-services-user-data-policy)'na (Sınırlı Kullanım şartları dahil) uyar. Bağlantıyı Ayarlar → Google hesabı → "Bağlantıyı kes" ile ya da Google hesabınızın güvenlik sayfasından istediğiniz an kaldırabilirsiniz; kesildiğinde jeton sunucudan silinir ve Google'da iptal edilir.

**Toplamadıklarımız:** Konum, rehber, fotoğraflar, reklam kimliği, analiz/izleme verisi. Hesap açmanız gerekmez.

**Üçüncü taraflar:** Abacus.AI, Groq, ElevenLabs ve (bağlarsanız) Google, yalnızca isteğinizi işlemek için veriyi alır; kendi gizlilik politikaları geçerlidir. Verileriniz satılmaz ve reklam için kullanılmaz.

**Güvenlik:** Tüm bağlantılar HTTPS ile şifrelidir. API anahtarları uygulamada bulunmaz. Kart numarası, IBAN ve şifre gibi bilgiler işlem geçmişinde maskelenir.

**Silme:** Ayarlar → Sunucu → "Eşleşmeyi kaldır" cihaz jetonunu sunucuda iptal eder. Uygulamayı silmek telefondaki tüm verileri siler.

**Çocuklar:** Uygulama 13 yaş altına yönelik değildir ve bilerek çocuklardan veri toplamaz.

**İletişim:** `[destek e-postası]`

## 3. Mağaza açıklamaları

### Türkçe

**Alt başlık (30 karakter):** Türkçe kişisel sesli asistan

**Kısa açıklama (80 karakter, Play):** İki alkışla uyanan, Türkçe konuşan, bilgisayarınızla çalışan sesli asistan.

**Açıklama:**
> JARVIS, Türkçe konuşan kişisel sesli asistanınız. Uygulamayı açın, iki kez alkışlayın ya da KONUŞ'a dokunun, sorunuzu sorun; JARVIS doğal bir sesle cevap versin.
>
> • Doğal Türkçe sohbet ve hızlı cevaplar
> • İki alkışla ya da tek dokunuşla uyanma
> • Sesli not alma, okuma, silme
> • Saat, tarih ve web araması
> • Kendi bilgisayarınıza uçtan uca şifreli komut: "bilgisayarda Spotify'ı aç"
> • Önemli işlerden önce ne yapacağını söyler ve sesli ya da dokunarak onay ister
> • Tek dokunuşla acil durdurma
> • Her işlem zaman damgasıyla geçmişte
> • Şifre, kart ve banka bilgilerine asla dokunmaz
>
> Gizlilik: Hesap gerekmez, reklam yok, izleme yok. Alkış algılama telefonda yapılır; notlarınız telefonunuzda kalır.

**Anahtar kelimeler (iOS, 100 karakter):** asistan,sesli asistan,türkçe,jarvis,yapay zeka,not,sesli komut,alkış,ses,verimlilik

### English

**Subtitle (30 chars):** Your Turkish voice assistant

**Short description (80 chars, Play):** A Turkish-speaking voice assistant that wakes with a double clap.

**Description:**
> JARVIS is a personal voice assistant that speaks Turkish. Open the app, clap twice or tap TALK, ask your question, and JARVIS answers in a natural voice.
>
> • Natural Turkish conversation and quick answers
> • Wake with a double clap or a single tap
> • Take, read and delete voice notes
> • End-to-end encrypted commands to your own computer: "open Spotify on my PC"
> • Says what it will do and asks for voice or tap confirmation before important actions
> • One-tap emergency stop
> • Every action is logged with a timestamp
> • Never types into password, card or banking pages
>
> Privacy: no account, no ads, no tracking. Clap detection runs on the device; your notes stay on your phone.

**Keywords (iOS, 100 chars):** assistant,voice assistant,turkish,jarvis,ai,notes,voice commands,clap,productivity

## 4. Ekran görüntüleri listesi

Boyutlar: iPhone 6,9" (1320×2868) ve 6,5" (1284×2778); Android telefon 1080×1920 ya da üstü. Her biri için 5 görüntü:

| # | Ekran | Ne görünsün | Üst yazı (TR / EN) |
|---|---|---|---|
| 1 | Ana ekran, uyku | Mavi-gri küre, "İki kez alkışlayın" ipucu | İki alkışla uyanır / Wakes with a double clap |
| 2 | Dinliyor | Parlak mavi küre, "Dinliyorum" | Türkçe anlar / Understands Turkish |
| 3 | Konuşuyor | Turuncu küre, cevap metni ("Yarın saat 9'da toplantınız var efendim.") | Doğal sesle cevap verir / Answers in a natural voice |
| 4 | Onay penceresi | "‘Market listesi’ notu silinsin mi?" + Evet/Hayır | Önemli işlerde önce sorar / Asks before important actions |
| 5 | Ayarlar | Ses, uyandırma, yetenek anahtarları | Her şey sizin kontrolünüzde / You stay in control |

Ekran görüntülerinde gerçek kişisel bilgi (ad, numara, e-posta) olmasın.

## 5. Mağaza formlarında dikkat

| Form | Cevap |
|---|---|
| Apple "App Privacy" | Ses verisi ve kullanıcı içeriği: **toplanır, kimliğe bağlanmaz, izleme için kullanılmaz**, amaç "Uygulama işlevi" |
| Google "Data safety" | Ses ve kullanıcı içeriği: aktarılır (şifreli), saklanmaz, paylaşılmaz (yalnızca hizmet sağlayıcılar), silme talebi: uygulama içinden |
| Şifreleme (ITSAppUsesNonExemptEncryption) | Hayır — yalnızca standart HTTPS (app.json'da ayarlı) |
| Apple inceleme notu | "Uygulama sahibinin kendi sunucusuna eşleştirme koduyla bağlanır. İnceleme için eşleştirme kodu: `[geçici kod]`" — inceleme süresince sunucuda geçici bir `PAIRING_CODE` açın, sonra değiştirin |
| Arka plan | Arka planda mikrofon kullanılmaz (UIBackgroundModes audio kapalı) |
