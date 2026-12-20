import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { requestRecordingPermissionsAsync, useAudioStream } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  DEFAULT_SETTINGS, parseYesNo, ProxyError, SentenceSplitter, StateMachine,
  type AssistantState, type ConfirmRequest, type Settings,
} from '@jarvis/core';
import { Assistant } from './assistant';
import { MicEngine } from './mic';
import { Speaker } from './speaker';
import { createPlaybackIO, setupAudioMode } from './playback';
import { getProxyUrl, getToken, loadSettings } from './store';
import { Orb } from './Orb';
import { pcRemote } from './remote';
import { ConfirmSheet, HistorySheet, SettingsSheet, type ConfirmView } from './sheets';
import { C } from './theme';

const STATUS: Record<AssistantState, string> = { uyku: 'Uykuda', dinliyor: 'Dinliyorum', dusunuyor: 'Düşünüyorum', konusuyor: 'Konuşuyorum' };
const BYE = /^(teşekkürler|sağ ol|tamam(dır)?|bu kadar|uyu|görüşürüz)[.!]?$/i;
const KEEP_AWAKE = 'jarvis-oturum';

// Uygulama boyunca tek örnek: React yeniden çizimlerinden etkilenmesinler.
const sm = new StateMachine();
const mic = new MicEngine();
const assistant = new Assistant();
let current: Settings = { ...DEFAULT_SETTINGS, skills: {} };
const speaker = new Speaker(
  createPlaybackIO(async (text, signal) => {
    const r = await (await assistant.proxy()).tts(text, current.voiceId, signal, current.voiceProvider);
    return new Uint8Array(await r.arrayBuffer());
  }),
  (e) => console.warn('ses', e),
);

export default function App() {
  const [state, setState] = useState<AssistantState>('uyku');
  const [settings, setSettings] = useState<Settings>(current);
  const [paired, setPaired] = useState<boolean | null>(null);
  const [proxyUrl, setProxyUrl] = useState<string | null>(null);
  const [you, setYou] = useState('');
  const [bot, setBot] = useState('');
  const [notice, setNoticeText] = useState('');
  const [sheet, setSheet] = useState<'ayarlar' | 'gecmis' | null>(null);
  const [confirmView, setConfirmView] = useState<ConfirmView | null>(null);
  const [typedText, setTypedText] = useState('');
  const [foreground, setForeground] = useState(AppState.currentState === 'active');

  const session = useRef<AbortController | null>(null);
  const confirmRef = useRef<{ resolve(ok: boolean): void; ctl: AbortController } | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;

  const { stream } = useAudioStream({
    sampleRate: 16000, channels: 1, encoding: 'float32',
    onBuffer: (b) => mic.feed(b.data, b.sampleRate, b.channels),
  });

  const notify = useCallback((t: string, ms = 5000) => {
    setNoticeText(t);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNoticeText(''), ms);
  }, []);

  /* ---------- Mikrofon ---------- */

  const micOn = useCallback(async () => {
    if (stream.isStreaming) return;
    const p = await requestRecordingPermissionsAsync();
    if (!p.granted) throw new Error('Mikrofon izni verilmedi. Telefon Ayarları → JARVIS → Mikrofon.');
    await setupAudioMode();
    await stream.start();
  }, [stream]);

  // Alkışla uyanma yalnızca uygulama açık ve öndeyken. Arka plana geçince mikrofon kapanır (iOS/Android kuralı ve gizlilik).
  const clapWanted = foreground && paired === true && settings.wakeMethod === 'alkis' && sheet === null;
  useEffect(() => {
    mic.setClap(clapWanted, settings.clapSensitivity);
    if (clapWanted) micOn().catch((e) => notify(String((e as Error).message ?? e)));
    else if (!session.current) stream.stop();
  }, [clapWanted, settings.clapSensitivity, micOn, notify, stream]);

  // Bilgisayar bağlantısı: yalnızca uygulama öndeyken ve sunucuyla eşleşmişken
  useEffect(() => {
    if (foreground && paired) void pcRemote.start();
    else pcRemote.stop();
  }, [foreground, paired]);
  const [pcState, setPcState] = useState({ linked: false, online: false });
  useEffect(() => pcRemote.subscribe(() => setPcState({ linked: Boolean(pcRemote.link), online: pcRemote.connected })), []);
  pcRemote.confirm = (req) => askConfirm(req);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      setForeground(s === 'active');
      if (s !== 'active') stopAll(); // arka planda dinleme/konuşma yok
    });
    return () => sub.remove();
  }, []);

  /* ---------- Başlangıç ---------- */

  const refresh = useCallback(async () => {
    const [s, url, tok] = await Promise.all([loadSettings(), getProxyUrl(), getToken()]);
    current = s;
    speaker.rate = s.speechRate;
    setSettings(s);
    setProxyUrl(url);
    setPaired(Boolean(url && tok));
    return Boolean(url && tok);
  }, []);

  useEffect(() => {
    const off = sm.on((s) => setState(s));
    void refresh().then((ok) => { if (!ok) setSheet('ayarlar'); });
    return () => { off(); };
  }, [refresh]);

  /* ---------- Konuşma ---------- */

  const ask = useCallback(async (text: string, signal: AbortSignal): Promise<boolean> => {
    setYou(text);
    setBot('');
    const splitter = new SentenceSplitter();
    let spoken = false;
    sm.set('dusunuyor');
    let full: string;
    try {
      full = await assistant.ask(text, current, {
        text: (d) => {
          if (signal.aborted) return;
          setBot((b) => b + d);
          for (const s of splitter.push(d)) { spoken = true; speaker.say(s); sm.set('konusuyor'); }
        },
        confirm: (req) => askConfirm(req),
      });
    } catch (err) {
      if (signal.aborted || (err as Error)?.name === 'AbortError') return false;
      notify(err instanceof ProxyError && err.kind === 'auth' ? 'Sunucu eşleşmesi geçersiz; Ayarlar’dan yeniden eşleştirin.' : String((err as Error).message ?? err));
      return false;
    }
    if (signal.aborted) return false;
    setBot((b) => b || full);
    for (const s of splitter.flush()) { spoken = true; speaker.say(s); }
    if (!spoken && full) speaker.say(full);
    sm.set('konusuyor');
    await speaker.done();
    return !signal.aborted;
  }, [notify]);

  const wake = useCallback(async () => {
    if (session.current) return;
    if (!paired) { setSheet('ayarlar'); notify('Önce sunucuyla eşleştirin.'); return; }
    const ctl = new AbortController();
    session.current = ctl;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    void activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
    try {
      await micOn();
      for (let turn = 0; turn < 8 && !ctl.signal.aborted; turn++) {
        sm.set('dinliyor');
        const rec = await mic.record(ctl.signal, { noSpeechMs: turn === 0 ? 6000 : 5000 });
        if (!rec || ctl.signal.aborted) break;
        sm.set('dusunuyor');
        const heard = (await (await assistant.proxy()).stt(rec.wav, 'audio/wav', ctl.signal)).trim();
        if (ctl.signal.aborted) break;
        if (!heard) { notify('Anlayamadım, tekrar söyler misiniz?', 3000); continue; }
        if (BYE.test(heard)) { setYou(heard); break; }
        if (!(await ask(heard, ctl.signal))) break;
      }
    } catch (err) {
      if (!ctl.signal.aborted && (err as Error)?.name !== 'AbortError') notify(String((err as Error).message ?? err));
    } finally {
      if (session.current === ctl) session.current = null;
      sm.reset();
      deactivateKeepAwake(KEEP_AWAKE);
    }
  }, [paired, micOn, ask, notify]);

  mic.onDoubleClap = () => { if (!session.current && sheetRef.current === null && !confirmRef.current) void wake(); };

  const typed = useCallback(async (text: string) => {
    if (!paired) { setSheet('ayarlar'); notify('Önce sunucuyla eşleştirin.'); return; }
    stopAll();
    const ctl = new AbortController();
    session.current = ctl;
    try { await ask(text, ctl.signal); } finally { if (session.current === ctl) session.current = null; sm.reset(); }
  }, [paired, ask, notify]);

  /** Acil durdurma: konuşma, kayıt, ses, onay ve çekirdekteki araç çağrıları anında kesilir. */
  function stopAll() {
    session.current?.abort();
    session.current = null;
    assistant.stop.stopAll();
    mic.cancel();
    speaker.stop();
    answerConfirm(false);
    sm.reset();
    deactivateKeepAwake(KEEP_AWAKE);
  }

  /* ---------- Onay (tıklama ya da sesli "evet/hayır") ---------- */

  function askConfirm(req: ConfirmRequest): Promise<boolean> {
    answerConfirm(false);
    return new Promise<boolean>((resolve) => {
      const ctl = new AbortController();
      confirmRef.current = { resolve, ctl };
      setConfirmView({ title: req.title, detail: req.detail, hint: '' });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      void listenForAnswer(req.title, ctl.signal);
    });
  }

  async function listenForAnswer(title: string, signal: AbortSignal) {
    const hint = (h: string) => { if (!signal.aborted) setConfirmView((v) => (v ? { ...v, hint: h } : v)); };
    try {
      speaker.say(`${title} Evet mi, hayır mı?`);
      await speaker.done();
      await micOn();
      for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
        hint('Dinliyorum: "evet" ya da "hayır" deyin, ya da dokunun.');
        const prev = sm.state;
        sm.set('dinliyor');
        const rec = await mic.record(signal, { noSpeechMs: 7000, silenceMs: 700, maxMs: 6000 });
        if (sm.state === 'dinliyor') sm.set(prev === 'uyku' ? 'dusunuyor' : prev);
        if (!rec || signal.aborted) break;
        const heard = (await (await assistant.proxy()).stt(rec.wav, 'audio/wav', signal)).trim();
        if (signal.aborted) return;
        const ans = parseYesNo(heard);
        if (ans) { notify(ans === 'evet' ? 'Onaylandı.' : 'İptal edildi.', 2000); answerConfirm(ans === 'evet'); return; }
        if (attempt === 0) {
          hint(heard ? `Duyduğum: "${heard}" — emin olamadım.` : 'Duyamadım.');
          speaker.say('Emin olamadım. Evet ya da hayır der misiniz?');
          await speaker.done();
        }
      }
      hint('Sesli cevap anlaşılamadı; lütfen dokunarak cevaplayın.');
    } catch (err) {
      hint(`Sesle cevap alınamadı (${String((err as Error)?.message ?? err)}); dokunarak cevaplayın.`);
    }
  }

  function answerConfirm(ok: boolean) {
    const c = confirmRef.current;
    if (!c) return;
    confirmRef.current = null;
    c.ctl.abort();
    setConfirmView(null);
    c.resolve(ok);
  }

  /* ---------- Ekran ---------- */

  const getLevel = useCallback(() => (sm.state === 'konusuyor' ? speaker.level : mic.level), []);
  const active = state !== 'uyku';
  const hint = paired
    ? settings.wakeMethod === 'alkis' ? 'İki kez alkışlayın ya da KONUŞ’a dokunun' : 'KONUŞ’a dokunun'
    : 'Ayarlar’dan sunucuyla eşleştirin';

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <Orb state={state} getLevel={getLevel} />
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.top}>
          <Pressable accessibilityRole="button" onPress={() => setSheet('gecmis')} style={styles.chip}><Text style={styles.chipText}>Geçmiş</Text></Pressable>
          <Text style={styles.brand}>JARVIS</Text>
          <Pressable accessibilityRole="button" onPress={() => setSheet('ayarlar')} style={styles.chip}><Text style={styles.chipText}>Ayarlar</Text></Pressable>
        </View>

        <View style={styles.middle}>
          {pcState.linked && <Text style={styles.pc}>{pcState.online ? '● Bilgisayara bağlı' : '○ Bilgisayar bağlantısı bekleniyor'}</Text>}
          <Text style={styles.status} accessibilityLiveRegion="polite">{STATUS[state]}</Text>
        </View>

        <View style={styles.bottom}>
          {!!you && <Text style={styles.you} numberOfLines={2}>{you}</Text>}
          {!!bot && <Text style={styles.bot} numberOfLines={6}>{bot}</Text>}
          {!!notice && <Text style={styles.notice}>{notice}</Text>}
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={active ? 'Durdur' : 'Konuş'}
              onPress={() => (active ? stopAll() : void wake())}
              style={({ pressed }) => [styles.talk, active && styles.stop, pressed && { opacity: 0.8 }]}
            >
              <Text style={styles.talkText}>{active ? 'DURDUR' : 'KONUŞ'}</Text>
            </Pressable>
          </View>
          <TextInput
            value={typedText}
            onChangeText={setTypedText}
            placeholder="ya da yazın…"
            placeholderTextColor={C.muted}
            style={styles.input}
            returnKeyType="send"
            onSubmitEditing={() => { const t = typedText.trim(); if (t) { setTypedText(''); void typed(t); } }}
          />
          <Text style={styles.hint}>{hint}</Text>
        </View>
      </KeyboardAvoidingView>

      <SettingsSheet
        visible={sheet === 'ayarlar'}
        onClose={() => setSheet(null)}
        settings={settings}
        paired={Boolean(paired)}
        proxyUrl={proxyUrl}
        skills={assistant.skills(settings)}
        onChanged={async () => { await refresh(); await pcRemote.restart(); }}
        notify={notify}
      />
      <HistorySheet visible={sheet === 'gecmis'} onClose={() => setSheet(null)} log={assistant.log} />
      <ConfirmSheet view={confirmView} onAnswer={answerConfirm} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  overlay: { flex: 1, paddingHorizontal: 20, paddingTop: 56, paddingBottom: 28 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { color: C.fg, letterSpacing: 6, fontSize: 15, fontWeight: '600' },
  chip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: C.line },
  chipText: { color: C.fg, fontSize: 14 },
  middle: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 8 },
  pc: { color: C.muted, fontSize: 12, marginBottom: 6 },
  status: { color: C.muted, fontSize: 14, letterSpacing: 2, textTransform: 'uppercase' },
  bottom: { gap: 10 },
  you: { color: C.muted, fontSize: 15, textAlign: 'center' },
  bot: { color: C.fg, fontSize: 17, lineHeight: 24, textAlign: 'center' },
  notice: { color: C.warm, fontSize: 14, textAlign: 'center' },
  row: { alignItems: 'center', marginTop: 6 },
  talk: { minWidth: 180, paddingVertical: 16, borderRadius: 32, alignItems: 'center', backgroundColor: C.accentDim, borderWidth: 1, borderColor: C.accent },
  stop: { backgroundColor: C.dangerDim, borderColor: C.danger },
  talkText: { color: C.fg, fontSize: 17, fontWeight: '700', letterSpacing: 3 },
  input: { color: C.fg, borderWidth: 1, borderColor: C.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  hint: { color: C.muted, fontSize: 12, textAlign: 'center' },
});
