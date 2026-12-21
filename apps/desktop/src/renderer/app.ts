import { parseYesNo, SentenceSplitter, StateMachine, type AssistantState, type ActionEntry } from '@jarvis/core';
import { Orb } from './orb.js';
import { Microphone, Speaker } from './audio.js';
import { getCity, hudBrain, hudState, hudVoice, refreshWeather, setCity, startHud, type HudApi } from './hud.js';

type Res<T> = T & { error?: string; stopped?: boolean; kind?: string };
interface SkillInfo { id: string; ad: string; aciklama: string; risk: string; acik: boolean }
interface Durum { paired: boolean; proxyUrl: string | null; settings: any; stopShortcut: string; skills: SkillInfo[] }
interface JarvisApi extends HudApi {
  durum(): Promise<Durum>;
  eslestir(url: string, code: string): Promise<Res<{ ok?: boolean }>>;
  eslesmeyiKaldir(): Promise<unknown>;
  ayarKaydet(s: unknown): Promise<Res<{ settings: any }>>;
  sor(text: string): Promise<Res<{ text?: string }>>;
  ses(text: string): Promise<Res<{ audio?: Uint8Array; engine?: string }>>;
  yaziyaCevir(audio: Uint8Array, mime: string): Promise<Res<{ text?: string }>>;
  onayCevap(id: string, ok: boolean): Promise<unknown>;
  durdur(): Promise<unknown>;
  unut(): Promise<unknown>;
  gecmis(): Promise<{ entries: ActionEntry[] }>;
  gecmisKlasoru(): Promise<unknown>;
  onMetin(cb: (d: string) => void): () => void;
  onOnay(cb: (p: { id: string; title: string; detail?: string }) => void): () => void;
  onOnayKapat(cb: (p: { id: string }) => void): () => void;
  onDurduruldu(cb: (p: { source: string }) => void): () => void;
  googleDurum(): Promise<Res<GoogleDurum>>;
  googleBaglan(): Promise<Res<{ ok?: boolean }>>;
  googleKes(): Promise<Res<{ ok?: boolean }>>;
  telefonDurum(): Promise<TelefonDurum>;
  telefonEkle(): Promise<Res<{ ok?: boolean }>>;
  telefonOnay(ok: boolean): Promise<unknown>;
  telefonKaldir(id: string): Promise<unknown>;
  onTelefonDurum(cb: (p: TelefonDurum) => void): () => void;
  onTelefonKod(cb: (p: { code: string; exp: number }) => void): () => void;
  onTelefonIstek(cb: (p: { name: string; sas: string }) => void): () => void;
  onTelefonHata(cb: (p: { msg: string }) => void): () => void;
  onUzak(cb: (p: { tur: 'komut' | 'sonuc' | 'hata'; kimden: string; metin: string }) => void): () => void;
}
interface GoogleDurum { bagli?: boolean; esli?: boolean; email?: string }
interface TelefonDurum { bagli: boolean; esli: boolean; telefonlar: { id: string; name: string; created: string }[] }
const api = (window as unknown as { jarvis: JarvisApi }).jarvis;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const STATUS: Record<AssistantState, string> = { uyku: 'Uykuda', dinliyor: 'Dinliyorum', dusunuyor: 'Düşünüyorum', konusuyor: 'Konuşuyorum' };
const sm = new StateMachine();
const mic = new Microphone();
const speaker = new Speaker(() => mic.ensure(), async (text) => {
  const r = await api.ses(text);
  if (r.error || !r.audio) { if (!r.stopped) notice(r.error ?? 'Ses alınamadı'); return null; }
  hudVoice(r.engine);
  return r.audio.buffer.slice(r.audio.byteOffset, r.audio.byteOffset + r.audio.byteLength) as ArrayBuffer;
});
const orb = new Orb($('orb') as HTMLCanvasElement, () => (sm.state === 'konusuyor' ? speaker.level : mic.level));
orb.start();

let durum: Durum | null = null;
let session: AbortController | null = null; // şu anki konuşma turu

let clapActive = false;
sm.on((s) => {
  document.body.dataset.state = s;
  hudState(s, clapActive);
  $('status').textContent = STATUS[s];
  orb.setState(s);
  $('btn-stop').hidden = s === 'uyku';
});

let noticeTimer = 0;
function notice(text: string, ms = 6000) {
  const n = $('notice');
  n.textContent = text;
  n.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => { n.hidden = true; }, ms);
}

/* ---------- Konuşma akışı ---------- */

/** Ekranda o anki adım ve geçen süre: takılırsa nerede takıldığı görünür. */
let stepTimer = 0;
function step(label: string | null) {
  window.clearInterval(stepTimer);
  const el = $('activity');
  if (!label) { el.textContent = ''; return; }
  const t0 = Date.now();
  const draw = () => { const sec = Math.floor((Date.now() - t0) / 1000); el.textContent = sec >= 2 ? `${label} · ${sec} SN` : label; };
  draw();
  stepTimer = window.setInterval(draw, 500);
}

let splitter = new SentenceSplitter();
let spoken = false;
api.onMetin((d) => {
  if (!session) return;
  $('bot').textContent += d;
  for (const s of splitter.push(d)) { if (!spoken) step('KONUŞUYOR'); spoken = true; speaker.say(s); sm.set('konusuyor'); }
});

/** Bir soruyu sunucuya gönderir, cevabı yazar ve cümle cümle seslendirir. */
async function ask(text: string, signal: AbortSignal): Promise<boolean> {
  $('you').textContent = text;
  $('bot').textContent = '';
  splitter = new SentenceSplitter();
  spoken = false;
  sm.set('dusunuyor');
  step('DÜŞÜNÜYOR');
  const r = await api.sor(text);
  step(spoken ? 'KONUŞUYOR' : null);
  if (signal.aborted) return false;
  if (r.error) {
    if (!r.stopped) { notice(r.kind === 'auth' ? 'Sunucu eşleşmesi geçersiz; Ayarlar’dan yeniden eşleştirin.' : r.error); }
    return false;
  }
  // Akışta parça gelmediyse (ör. yalnızca araç sonucu) tam cevabı kullan
  if (!$('bot').textContent && r.text) $('bot').textContent = r.text;
  for (const s of splitter.flush()) { spoken = true; speaker.say(s); }
  if (!spoken && r.text) speaker.say(r.text);
  sm.set('konusuyor');
  await speaker.done();
  step(null);
  return !signal.aborted;
}

/** Uyanınca: dinle → yazıya çevir → sor → konuş; cevaptan sonra bir kez daha dinler, ses yoksa uyur. */
async function wake() {
  if (session) return;
  if (!durum?.paired) { openSettings(); notice('Önce sunucuyla eşleştirin.'); return; }
  const ctl = new AbortController();
  session = ctl;
  try {
    for (let turn = 0; turn < 8 && !ctl.signal.aborted; turn++) {
      sm.set('dinliyor');
      step('DİNLİYORUM');
      const rec = await mic.record(ctl.signal, { noSpeechMs: turn === 0 ? 6000 : 5000 });
      if (!rec || ctl.signal.aborted) break;
      sm.set('dusunuyor');
      step('YAZIYA ÇEVRİLİYOR');
      const stt = await api.yaziyaCevir(rec.audio, rec.mime);
      if (ctl.signal.aborted) break;
      if (stt.error) { if (!stt.stopped) notice(stt.error); break; }
      const text = (stt.text ?? '').trim();
      if (!text) { notice('Anlayamadım, tekrar söyler misiniz?', 3000); continue; }
      if (/^(teşekkürler|sağ ol|tamam(dır)?|bu kadar|uyu|görüşürüz)[.!]?$/i.test(text)) { $('you').textContent = text; break; }
      if (!(await ask(text, ctl.signal))) break;
    }
  } catch (err) {
    notice(micError(err));
  } finally {
    if (session === ctl) session = null;
    sm.reset();
    step(null);
    mic.level = 0;
  }
}

function micError(err: unknown): string {
  const name = (err as Error)?.name;
  if (name === 'NotAllowedError') return 'Mikrofon izni verilmedi.';
  if (name === 'NotFoundError') return 'Mikrofon bulunamadı.';
  return String((err as Error)?.message ?? err);
}

async function typed(text: string) {
  if (!durum?.paired) { openSettings(); notice('Önce sunucuyla eşleştirin.'); return; }
  stopLocal();
  const ctl = new AbortController();
  session = ctl;
  try { await ask(text, ctl.signal); } finally { if (session === ctl) session = null; sm.reset(); step(null); }
}

/** Arayüzdeki her şeyi keser (ses, kayıt). Ana süreçteki işleri api.durdur keser. */
function stopLocal() {
  session?.abort();
  session = null;
  speaker.stop();
  closeConfirm();
  sm.reset();
  step(null);
}

api.onDurduruldu(() => { stopLocal(); notice('Durduruldu.', 2500); });
$('btn-stop').addEventListener('click', () => { stopLocal(); void api.durdur(); });
$('btn-talk').addEventListener('click', () => { if (session) { stopLocal(); void api.durdur(); } else void wake(); });
$('ask').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('ask-text');
  const t = input.value.trim();
  if (!t) return;
  input.value = '';
  input.blur();
  void typed(t);
});
document.addEventListener('keydown', (e) => {
  const inField = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement;
  if (e.code === 'Space' && !inField && !anyModalOpen()) { e.preventDefault(); if (!session) void wake(); }
  if (e.key === 'Escape') { if (!$('confirm').hidden) answerConfirm(false); else closeModals(); }
});
mic.onDoubleClap = () => { if (!session && !anyModalOpen()) void wake(); };

/* ---------- Onay penceresi (tıklama ya da sesle "evet/hayır") ---------- */

let confirmId: string | null = null;
let confirmCtl: AbortController | null = null;
const confirmHint = (t: string) => { $('confirm-hint').textContent = t; };

api.onOnay((p) => {
  confirmCtl?.abort();
  confirmId = p.id;
  $('confirm-title').textContent = p.title;
  $('confirm-detail').textContent = p.detail ?? '';
  $('confirm-detail').hidden = !p.detail;
  confirmHint('');
  $('confirm').hidden = false;
  $('confirm-no').focus();
  const ctl = new AbortController();
  confirmCtl = ctl;
  void listenForAnswer(p.id, p.title, ctl.signal);
});

/** Soruyu sesli okur, sonra sesli cevabı dinler. Emin olamazsa bir kez daha sorar; yine olmazsa tıklama bekler. */
async function listenForAnswer(id: string, title: string, signal: AbortSignal) {
  const still = () => !signal.aborted && confirmId === id;
  try {
    speaker.say(`${title} Evet mi, hayır mı?`);
    await speaker.done();
    for (let attempt = 0; attempt < 2 && still(); attempt++) {
      confirmHint('Dinliyorum: "evet" ya da "hayır" deyin, ya da tıklayın.');
      const prev = sm.state;
      sm.set('dinliyor');
      const rec = await mic.record(signal, { noSpeechMs: 7000, silenceMs: 700, maxMs: 6000 });
      if (sm.state === 'dinliyor') sm.set(prev === 'uyku' ? 'dusunuyor' : prev);
      if (!rec || !still()) break;
      const r = await api.yaziyaCevir(rec.audio, rec.mime);
      if (!still()) return;
      const heard = (r.text ?? '').trim();
      const ans = parseYesNo(heard);
      if (ans) { confirmHint(`Duyduğum: "${heard}"`); answerConfirm(ans === 'evet', 'ses'); return; }
      if (attempt === 0) {
        confirmHint(heard ? `Duyduğum: "${heard}" — emin olamadım.` : 'Duyamadım.');
        speaker.say('Emin olamadım. Evet ya da hayır der misiniz?');
        await speaker.done();
      }
    }
    if (still()) confirmHint('Sesli cevap anlaşılamadı; lütfen tıklayarak cevaplayın.');
  } catch (err) {
    if (still()) confirmHint(`Sesle cevap alınamadı (${micError(err)}); tıklayarak cevaplayın.`);
  }
}

api.onOnayKapat((p) => { if (p.id === confirmId) closeConfirm(); });
function closeConfirm() { confirmCtl?.abort(); confirmCtl = null; $('confirm').hidden = true; confirmId = null; }
function answerConfirm(ok: boolean, how: 'tık' | 'ses' = 'tık') {
  if (!confirmId) return;
  void api.onayCevap(confirmId, ok);
  closeConfirm();
  if (how === 'ses') notice(ok ? 'Onaylandı.' : 'İptal edildi.', 2000);
}
$('confirm-yes').addEventListener('click', () => answerConfirm(true));
$('confirm-no').addEventListener('click', () => answerConfirm(false));

/* ---------- Ayarlar ---------- */

const anyModalOpen = () => !$('settings').hidden || !$('history').hidden || !$('confirm').hidden;
function closeModals() { $('settings').hidden = true; $('history').hidden = true; }

function renderSettings() {
  if (!durum) return;
  const s = durum.settings;
  $('pair-status').textContent = durum.paired ? `Eşleşmiş: ${durum.proxyUrl}` : 'Eşleşmemiş. Sunucu adresini ve eşleştirme kodunu girin.';
  const urlInput = $<HTMLInputElement>('proxy-url');
  if (durum.proxyUrl) urlInput.value = durum.proxyUrl; // başarısız denemede yazılan adres silinmesin
  $('unpair-btn').hidden = !durum.paired;
  $<HTMLInputElement>('voice-id').value = s.voiceId;
  $<HTMLSelectElement>('voice-provider').value = s.voiceProvider ?? 'ucretsiz';
  $<HTMLSelectElement>('wake-method').value = s.wakeMethod;
  $<HTMLInputElement>('sens').value = String(s.clapSensitivity);
  $('sens-val').textContent = String(s.clapSensitivity);
  $<HTMLInputElement>('rate').value = String(s.speechRate);
  $('rate-val').textContent = Number(s.speechRate).toFixed(2);
  $<HTMLInputElement>('full-access').checked = Boolean(s.fullAccess);
  $<HTMLInputElement>('hud-city').value = getCity();
  const box = $('skills');
  box.replaceChildren();
  const RISK: Record<string, string> = { guvenli: 'güvenli', onay: 'onay gerekir', yasak: 'yasak' };
  for (const sk of durum.skills) {
    const label = document.createElement('label');
    label.className = 'check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.skill = sk.id;
    cb.checked = sk.acik;
    const name = document.createElement('span');
    name.textContent = ` ${sk.ad} — ${sk.aciklama} `;
    const badge = document.createElement('small');
    badge.className = `risk ${sk.risk}`;
    badge.textContent = RISK[sk.risk] ?? sk.risk;
    label.append(cb, name, badge);
    box.append(label);
  }
}

function openSettings() { renderSettings(); void api.telefonDurum().then(renderPhones); void refreshGoogle(); $('settings').hidden = false; }
$('btn-settings').addEventListener('click', openSettings);
$('settings-close').addEventListener('click', () => { $('settings').hidden = true; });
$('sens').addEventListener('input', () => { $('sens-val').textContent = $<HTMLInputElement>('sens').value; });
$('rate').addEventListener('input', () => { $('rate-val').textContent = Number($<HTMLInputElement>('rate').value).toFixed(2); });

$('pair-btn').addEventListener('click', async () => {
  const btn = $<HTMLButtonElement>('pair-btn');
  btn.disabled = true;
  try {
    const r = await api.eslestir($<HTMLInputElement>('proxy-url').value.trim(), $<HTMLInputElement>('pair-code').value);
    $<HTMLInputElement>('pair-code').value = '';
    if (r.error) notice(`Eşleşme olmadı: ${r.error}`);
    else notice('Eşleşme tamam. Artık konuşabilirsiniz.', 3000);
    await refresh();
    renderSettings();
  } finally { btn.disabled = false; }
});
$('unpair-btn').addEventListener('click', async () => { await api.eslesmeyiKaldir(); await refresh(); renderSettings(); });

$('settings-save').addEventListener('click', async () => {
  if (!durum) return;
  const skills: Record<string, boolean> = {};
  for (const cb of $('skills').querySelectorAll<HTMLInputElement>('input[data-skill]')) skills[cb.dataset.skill!] = cb.checked;
  const fullAccess = $<HTMLInputElement>('full-access').checked;
  if (fullAccess && !durum.settings.fullAccess && !window.confirm('Tam yetki açılsın mı? Onay gerektiren işler (komut çalıştırma, silme vb.) sormadan yapılacak.')) return;
  const r = await api.ayarKaydet({
    voiceId: $<HTMLInputElement>('voice-id').value.trim(),
    voiceProvider: $<HTMLSelectElement>('voice-provider').value,
    wakeMethod: $<HTMLSelectElement>('wake-method').value,
    clapSensitivity: Number($<HTMLInputElement>('sens').value),
    speechRate: Number($<HTMLInputElement>('rate').value),
    fullAccess,
    skills,
  });
  if (r.error) { notice(r.error); return; }
  const city = $<HTMLInputElement>('hud-city').value.trim();
  if (city && city !== getCity()) { setCity(city); refreshWeather(api); }
  await refresh();
  $('settings').hidden = true;
  notice('Ayarlar kaydedildi.', 2000);
});

/* ---------- Telefon bağlantısı ---------- */

let codeTimer = 0;
function renderPhones(d: TelefonDurum) {
  $('phone-status').textContent = !d.esli ? 'Önce yukarıdan sunucuyla eşleştirin.' : d.bagli ? 'Röleye bağlı: telefon komutları alınabilir.' : 'Röleye bağlanılıyor…';
  const list = $('phone-list');
  list.replaceChildren();
  for (const p of d.telefonlar) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = `${p.name} · ${new Date(p.created).toLocaleDateString('tr-TR')}`;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = 'Kaldır';
    rm.addEventListener('click', () => { if (window.confirm(`${p.name} bağlantısı kaldırılsın mı? Bu telefon artık komut gönderemez.`)) void api.telefonKaldir(p.id); });
    li.append(name, rm);
    list.append(li);
  }
  $<HTMLButtonElement>('phone-add').disabled = !d.bagli;
}
api.onTelefonDurum(renderPhones);
$('phone-add').addEventListener('click', async () => {
  const r = await api.telefonEkle();
  if (r.error) notice(r.error);
});
api.onTelefonKod(({ code, exp }) => {
  $('phone-code').textContent = code;
  $('phone-pair').hidden = false;
  $('phone-sas').hidden = true;
  clearTimeout(codeTimer);
  codeTimer = window.setTimeout(() => { $('phone-pair').hidden = true; }, Math.max(1000, exp - Date.now()));
});
api.onTelefonIstek(({ name, sas }) => {
  clearTimeout(codeTimer);
  $('phone-pair').hidden = true;
  $('phone-sas-name').textContent = name;
  $('phone-sas-code').textContent = sas;
  $('phone-sas').hidden = false;
  if ($('settings').hidden) openSettings();
});
api.onTelefonHata(({ msg }) => notice(msg));
const answerPhone = async (ok: boolean) => {
  $('phone-sas').hidden = true;
  await api.telefonOnay(ok);
  notice(ok ? 'Telefon bağlandı. Telefonda da onaylayın.' : 'Telefon bağlanmadı.', 4000);
};
$('phone-sas-yes').addEventListener('click', () => void answerPhone(true));
$('phone-sas-no').addEventListener('click', () => void answerPhone(false));
api.onUzak((p) => {
  if (p.tur === 'komut') { $('you').textContent = `📱 ${p.kimden}: ${p.metin}`; $('bot').textContent = ''; notice('Telefondan komut geldi.', 3000); }
  else if (p.tur === 'sonuc') $('bot').textContent = p.metin;
  else notice(`Telefon komutu: ${p.metin}`);
});

/* ---------- Geçmiş ---------- */

let historyEntries: ActionEntry[] = [];
const DEC: Record<string, string> = { calistir: 'yapıldı', onay: 'onaylı', reddet: 'reddedildi', durduruldu: 'durduruldu' };

function renderHistory() {
  const filter = $<HTMLSelectElement>('history-filter').value;
  const q = $<HTMLInputElement>('history-search').value.trim().toLocaleLowerCase('tr-TR');
  const list = $('history-list');
  list.replaceChildren();
  const shown = historyEntries.filter((e) => {
    if (filter === 'onay' && e.decision !== 'onay') return false;
    if (filter === 'red' && !(e.decision === 'reddet' || e.decision === 'durduruldu' || e.approved === false)) return false;
    if (filter === 'hata' && e.ok !== false) return false;
    return !q || `${e.skill} ${e.tool} ${e.args} ${e.result ?? ''}`.toLocaleLowerCase('tr-TR').includes(q);
  });
  for (const e of shown) { // en yenisi üstte
    const li = document.createElement('li');
    const t = new Date(e.ts).toLocaleString('tr-TR');
    const state = e.decision === 'onay' ? (e.approved ? 'onaylandı' : 'onaylanmadı') : (DEC[e.decision] ?? e.decision);
    li.textContent = `${t} · ${e.skill}/${e.tool} · ${state}${e.ok === false ? ' · hata' : ''} · ${e.args}${e.result && e.ok === false ? ` → ${e.result}` : ''}`;
    if (e.ok === false || e.decision === 'reddet') li.className = 'bad';
    list.append(li);
  }
  if (!shown.length) list.textContent = historyEntries.length ? 'Süzgece uyan kayıt yok.' : 'Henüz kayıtlı işlem yok.';
}

$('btn-history').addEventListener('click', async () => {
  historyEntries = (await api.gecmis()).entries;
  renderHistory();
  $('history').hidden = false;
});
$('history-filter').addEventListener('change', renderHistory);
$('history-search').addEventListener('input', renderHistory);
$('history-folder').addEventListener('click', () => { void api.gecmisKlasoru(); });
$('history-close').addEventListener('click', () => { $('history').hidden = true; });

/* ---------- Başlangıç ---------- */

async function applyWake() {
  const s = durum?.settings;
  speaker.rate = s?.speechRate ?? 1.1;
  if (s?.wakeMethod === 'alkis') {
    try { await mic.startClap(s.clapSensitivity); clapActive = true; $('wake-hint').textContent = 'İKİ ALKIŞ / BOŞLUK'; }
    catch (err) { clapActive = false; $('wake-hint').textContent = 'Alkış dinlenemiyor: ' + micError(err); }
  } else {
    mic.stopClap();
    clapActive = false;
    $('wake-hint').textContent = 'BOŞLUK / YAZ';
  }
}

async function refresh() {
  durum = await api.durum();
  await applyWake();
  hudBrain(durum.paired);
  hudState(sm.state, clapActive);
}

startHud(api, {
  timerDone: () => { notice('Süre doldu.', 8000); if (!session) { speaker.say('Süre doldu efendim.'); } },
});
$('btn-new').addEventListener('click', async () => {
  await api.unut();
  $('you').textContent = ''; $('bot').textContent = '';
  notice('Yeni sohbet başladı.', 2000);
});

void refresh().then(() => { if (!durum?.paired) openSettings(); });

// ---------- Google hesabı ----------
let googlePoll = 0;
async function refreshGoogle(): Promise<GoogleDurum> {
  const d = await api.googleDurum();
  const st = $('google-status');
  if ('error' in d && d.error) st.textContent = d.error;
  else if (d.esli === false) st.textContent = 'Önce yukarıdan sunucuyla eşleştirin.';
  else st.textContent = d.bagli ? `Bağlı: ${d.email || 'Google hesabı'}` : 'Bağlı değil.';
  $('google-disconnect').hidden = !d.bagli;
  $<HTMLButtonElement>('google-connect').textContent = d.bagli ? 'Yeniden bağla' : 'Bağla';
  $<HTMLButtonElement>('google-connect').disabled = d.esli === false;
  return d;
}
$('google-connect').addEventListener('click', async () => {
  const r = await api.googleBaglan();
  if ('error' in r && r.error) { $('google-status').textContent = r.error; return; }
  $('google-status').textContent = 'Tarayıcıda Google izin sayfası açıldı; izin verdikten sonra burası kendiliğinden güncellenir…';
  window.clearInterval(googlePoll);
  const until = Date.now() + 5 * 60_000;
  googlePoll = window.setInterval(async () => {
    const d = await refreshGoogle().catch(() => ({} as GoogleDurum));
    if (d.bagli || Date.now() > until) window.clearInterval(googlePoll);
  }, 2500);
});
$('google-disconnect').addEventListener('click', async () => {
  if (!window.confirm('Google bağlantısı kesilsin mi? JARVIS takvim, görev ve maillerinize erişemez.')) return;
  const r = await api.googleKes();
  if ('error' in r && r.error) { $('google-status').textContent = r.error; return; }
  await refreshGoogle();
});
