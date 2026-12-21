// Eski JARVIS ekranı: saat halkası, sistem, zamanlayıcı/kronometre, hava, döviz ve üst şerit göstergeleri.
interface SystemInfo { cpu: number | null; ramUsed: number; ramTotal: number; diskFree: number | null; diskTotal: number | null; os: string; uptimeH: number }
interface Weather { city: string; temp: number; min: number; max: number; desc: string; wind: number; humidity: number }
interface Rates { date: string; rates: { code: string; ad: string; tl: number }[]; usdSeries: number[] }
type Res<T> = T & { error?: string };
export interface HudApi {
  hudSistem(): Promise<Res<SystemInfo>>;
  hudHava(city: string): Promise<Res<Weather>>;
  hudDoviz(): Promise<Res<Rates>>;
}

const $ = (id: string) => document.getElementById(id)!;
const CIRC = 2 * Math.PI * 52;
const CIRC_S = 2 * Math.PI * 50;
const GB = 1024 ** 3;
const CITY_KEY = 'jarvis.hudCity';

function arc(id: string, frac: number, circ = CIRC) {
  const el = $(id) as unknown as SVGCircleElement;
  el.style.strokeDasharray = String(circ);
  el.style.strokeDashoffset = String(circ * (1 - Math.max(0, Math.min(1, frac))));
}
const pad = (n: number) => String(n).padStart(2, '0');
const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };

export function getCity(): string { try { return localStorage.getItem(CITY_KEY) || 'İstanbul'; } catch { return 'İstanbul'; } }
export function setCity(c: string) { try { localStorage.setItem(CITY_KEY, c.trim() || 'İstanbul'); } catch { /* yok say */ } }

/* ---------- Saat ---------- */
function tickClock() {
  const d = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  $('hud-time').textContent = hm;
  $('top-time').textContent = hm;
  $('hud-date').textContent = d.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' }).toLocaleUpperCase('tr-TR');
  arc('clock-arc', (d.getSeconds() + d.getMilliseconds() / 1000) / 60);
}

/* ---------- Sistem ---------- */
async function tickSystem(api: HudApi) {
  const s = await api.hudSistem().catch(() => null);
  if (!s || s.error) return;
  $('sys-cpu').textContent = s.cpu == null ? '–' : String(s.cpu);
  arc('sys-cpu-arc', (s.cpu ?? 0) / 100, CIRC_S);
  $('sys-ram').textContent = `${(s.ramUsed / GB).toFixed(1)} / ${Math.round(s.ramTotal / GB)} GB`;
  $('sys-disk').textContent = s.diskFree == null || !s.diskTotal ? '–' : `${Math.round(s.diskFree / GB)} GB BOŞ`;
  $('sys-os').textContent = `${s.os} · ${s.uptimeH} SA AÇIK`;
}

/* ---------- Zamanlayıcı / kronometre ---------- */
let timerEnd = 0, timerTotal = 0, swStart = 0;
let onTimerDone: (() => void) | null = null;
function tickTimer() {
  const now = Date.now();
  if (timerEnd) {
    const left = timerEnd - now;
    if (left <= 0) {
      timerEnd = 0; arc('timer-arc', 0);
      $('timer-main').textContent = '00:00'; $('timer-label').textContent = 'BİTTİ';
      onTimerDone?.();
      return;
    }
    $('timer-main').textContent = mmss(left); $('timer-label').textContent = 'KALAN';
    arc('timer-arc', left / timerTotal);
  } else if (swStart) {
    const el = now - swStart;
    $('timer-main').textContent = mmss(el); $('timer-label').textContent = 'KRONOMETRE';
    arc('timer-arc', (el % 60_000) / 60_000);
  }
}
export function startTimer(min: number) {
  swStart = 0; timerTotal = min * 60_000; timerEnd = Date.now() + timerTotal; tickTimer();
}
function resetTimer() { timerEnd = 0; swStart = 0; arc('timer-arc', 0); $('timer-main').textContent = '--:--'; $('timer-label').textContent = 'HAZIR'; }

/* ---------- Hava ---------- */
async function loadWeather(api: HudApi) {
  const w = await api.hudHava(getCity()).catch((e) => ({ error: String(e) }) as Res<Weather>);
  const err = $('w-error');
  if (!w || w.error) { err.hidden = false; err.textContent = `HAVA ALINAMADI: ${w?.error ?? ''}`.toLocaleUpperCase('tr-TR'); return; }
  err.hidden = true;
  $('w-temp').textContent = `${w.temp}°`;
  $('w-city').textContent = w.city.toLocaleUpperCase('tr-TR');
  $('w-desc').textContent = w.desc.toLocaleUpperCase('tr-TR');
  $('w-min').textContent = `${w.min}°`; $('w-max').textContent = `${w.max}°`;
  const span = w.max - w.min;
  ($('w-dot') as HTMLElement).style.left = `${span > 0 ? Math.round(((w.temp - w.min) / span) * 100) : 50}%`;
  $('w-details').textContent = `RÜZGÂR ${w.wind} KM/SA · NEM %${w.humidity}`;
}

/* ---------- Döviz ---------- */
async function loadRates(api: HudApi) {
  const r = await api.hudDoviz().catch((e) => ({ error: String(e) }) as Res<Rates>);
  const err = $('fx-error');
  if (!r || r.error) { err.hidden = false; err.textContent = `KUR ALINAMADI: ${r?.error ?? ''}`.toLocaleUpperCase('tr-TR'); return; }
  err.hidden = true;
  const list = $('fx-list');
  list.replaceChildren(...r.rates.map((x) => {
    const row = document.createElement('div'); row.className = 'fx-row';
    const n = document.createElement('span'); n.textContent = x.ad;
    const v = document.createElement('b'); v.textContent = `₺${x.tl.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    row.append(n, v); return row;
  }));
  const svg = $('fx-spark');
  const s = r.usdSeries;
  if (s.length > 1) {
    const lo = Math.min(...s), hi = Math.max(...s), span = hi - lo || 1;
    const pts = s.map((v, i) => `${((i / (s.length - 1)) * 200).toFixed(1)},${(38 - ((v - lo) / span) * 34).toFixed(1)}`);
    svg.innerHTML = `<polygon points="0,40 ${pts.join(' ')} 200,40"></polygon><polyline points="${pts.join(' ')}"></polyline>`;
  }
  $('fx-date').textContent = r.date ? `DOLAR · SON 30 GÜN · ${r.date}` : '';
}

/* ---------- Üst şerit göstergeleri ---------- */
function setInd(id: string, value: string, on: boolean) {
  const el = $(id);
  el.classList.toggle('on', on);
  el.querySelector('b')!.textContent = value;
}
export function hudState(state: string, clapOn: boolean) {
  setInd('ind-mic', state === 'dinliyor' ? 'DİNLİYOR' : clapOn ? 'ALKIŞ BEKLİYOR' : 'BEKLİYOR', state === 'dinliyor' || clapOn);
}
export function hudVoice(engine: string | undefined) {
  const names: Record<string, string> = { edge: 'AHMET', google: 'GOOGLE', sunucu: 'SUNUCU' };
  if (engine) setInd('ind-voice', names[engine] ?? engine.toLocaleUpperCase('tr-TR'), true);
}
export function hudBrain(paired: boolean) { setInd('ind-brain', paired ? 'BULUT' : 'BAĞLI DEĞİL', paired); }

export function startHud(api: HudApi, opts: { timerDone: () => void }) {
  onTimerDone = opts.timerDone;
  tickClock();
  setInterval(tickClock, 250);
  void tickSystem(api); setTimeout(() => void tickSystem(api), 1500);
  setInterval(() => void tickSystem(api), 3000);
  setInterval(tickTimer, 250);
  void loadWeather(api); setInterval(() => void loadWeather(api), 15 * 60_000);
  void loadRates(api); setInterval(() => void loadRates(api), 60 * 60_000);
  document.querySelectorAll<HTMLButtonElement>('.presets button').forEach((b) => b.addEventListener('click', () => startTimer(Number(b.dataset.min))));
  $('stopwatch-btn').addEventListener('click', () => { if (swStart) resetTimer(); else { timerEnd = 0; swStart = Date.now(); } });
  $('timer-ring').addEventListener('click', resetTimer);
  $('timer-ring').addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') resetTimer(); });
  resetTimer();
}
export function refreshWeather(api: HudApi) { void loadWeather(api); }
