import { useCallback, useEffect, useRef, useState } from 'react';
import * as Linking from 'expo-linking';
import { Alert, AppState, FlatList, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { ProxyClient, ProxyError, type ActionEntry, type GoogleStatus, type PairSas, type Settings, type WakeMethod } from '@jarvis/core';
import { pcRemote } from './remote';
import type { SkillInfo } from './assistant';
import { netFetch } from './assistant';
import { clearPairing, getProxyUrl, getToken, PhoneActionLog, saveSettings, savePairing, validProxyUrl } from './store';
import { C } from './theme';

const RISK: Record<string, string> = { guvenli: 'güvenli', onay: 'onay gerekir', yasak: 'yasak' };

/* ---------- Ayarlar ---------- */

export function SettingsSheet(p: {
  visible: boolean; onClose(): void; settings: Settings; paired: boolean; proxyUrl: string | null;
  skills: SkillInfo[]; onChanged(): Promise<void>; notify(t: string, ms?: number): void;
}) {
  const [url, setUrl] = useState(p.proxyUrl ?? '');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [voiceId, setVoiceId] = useState(p.settings.voiceId);
  const [provider, setProvider] = useState(p.settings.voiceProvider);
  const [wake, setWake] = useState<WakeMethod>(p.settings.wakeMethod);
  const [sens, setSens] = useState(p.settings.clapSensitivity);
  const [rate, setRate] = useState(p.settings.speechRate);
  const [full, setFull] = useState(p.settings.fullAccess);
  const [skills, setSkills] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!p.visible) return;
    if (p.proxyUrl) setUrl(p.proxyUrl); // başarısız denemede yazılan adres silinmesin
    setVoiceId(p.settings.voiceId); setProvider(p.settings.voiceProvider); setWake(p.settings.wakeMethod); setSens(p.settings.clapSensitivity);
    setRate(p.settings.speechRate); setFull(p.settings.fullAccess);
    setSkills(Object.fromEntries(p.skills.map((s) => [s.id, s.acik])));
  }, [p.visible]); // eslint-disable-line react-hooks/exhaustive-deps

  async function pair() {
    const u = validProxyUrl(url, __DEV__);
    if (!u) { p.notify('Sunucu adresi https:// ile başlamalı.'); return; }
    if (code.trim().length < 16) { p.notify('Eşleştirme kodu en az 16 karakter olmalı.'); return; }
    setBusy(true);
    try {
      const token = await ProxyClient.pair(u, code.trim(), 'Telefon', netFetch);
      await savePairing(u, token);
      setCode('');
      await p.onChanged();
      p.notify('Eşleşme tamam. Artık konuşabilirsiniz.', 3000);
    } catch (e) {
      p.notify(`Eşleşme olmadı: ${String((e as Error).message ?? e)}`);
    } finally { setBusy(false); }
  }

  async function unpair() {
    // Önce sunucudaki jetonu iptal et (çalınmış telefon senaryosu); sunucuya ulaşılamasa da telefondan silinir.
    try {
      const tok = await getToken();
      if (p.proxyUrl && tok) await netFetch(`${p.proxyUrl}/v1/devices/self`, { method: 'DELETE', headers: { Authorization: `Bearer ${tok}` } });
    } catch { /* çevrimdışı */ }
    await clearPairing();
    await p.onChanged();
  }

  function toggleFull(v: boolean) {
    if (!v) { setFull(false); return; }
    Alert.alert('Tam yetki açılsın mı?', 'Onay gerektiren işler sormadan yapılacak. Yasak işler ve banka/şifre kuralı yine geçerli.', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Aç', style: 'destructive', onPress: () => setFull(true) },
    ]);
  }

  async function save() {
    await saveSettings({ voiceId: voiceId.trim(), voiceProvider: provider, wakeMethod: wake, clapSensitivity: sens, speechRate: rate, fullAccess: full, skills });
    await p.onChanged();
    p.onClose();
    p.notify('Ayarlar kaydedildi.', 2000);
  }

  return (
    <Modal visible={p.visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={p.onClose}>
      <View style={s.sheet}>
        <Header title="Ayarlar" onClose={p.onClose} />
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          <Section title="Sunucu">
            <Text style={s.muted}>{p.paired ? `Eşleşmiş: ${p.proxyUrl}` : 'Eşleşmemiş. Sunucu adresini ve eşleştirme kodunu girin.'}</Text>
            <TextInput style={s.input} value={url} onChangeText={setUrl} placeholder="https://jarvis-proxy.….workers.dev" placeholderTextColor={C.muted} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
            <TextInput style={s.input} value={code} onChangeText={setCode} placeholder="Eşleştirme kodu" placeholderTextColor={C.muted} autoCapitalize="none" autoCorrect={false} secureTextEntry />
            <View style={s.row}>
              <Btn label={busy ? 'Eşleştiriliyor…' : 'Eşleştir'} onPress={pair} disabled={busy} primary />
              {p.paired && <Btn label="Eşleşmeyi kaldır" onPress={unpair} />}
            </View>
            <Text style={s.small}>Anahtarlar telefonda değil, sunucuda durur. Telefon yalnızca cihaz jetonunu güvenli depoda saklar.</Text>
          </Section>

          <GoogleSection paired={p.paired} notify={p.notify} />

          <PcSection paired={p.paired} notify={p.notify} />

          <Section title="Ses">
            <View style={s.row}>
              <Btn label="Ahmet" onPress={() => setProvider('ucretsiz')} primary={provider === 'ucretsiz' || provider === 'azure'} />
              <Btn label="ElevenLabs" onPress={() => setProvider('elevenlabs')} primary={provider === 'elevenlabs'} />
            </View>
            <Text style={s.small}>ElevenLabs seçiliyken kredisi biterse JARVIS kendiliğinden Ahmet sesine geçer.</Text>
            <Text style={s.label}>ElevenLabs ses kimliği</Text>
            <TextInput style={s.input} value={voiceId} onChangeText={setVoiceId} autoCapitalize="none" autoCorrect={false} />
            <Stepper label="Konuşma hızı" value={rate} min={0.8} max={1.4} step={0.05} fmt={(v) => v.toFixed(2)} onChange={setRate} />
          </Section>

          <Section title="Uyandırma">
            <View style={s.row}>
              <Btn label="Alkış" onPress={() => setWake('alkis')} primary={wake === 'alkis'} />
              <Btn label="Yalnızca buton" onPress={() => setWake('buton')} primary={wake === 'buton'} />
            </View>
            {wake === 'alkis' && <Stepper label="Alkış hassasiyeti" value={sens} min={1} max={10} step={1} fmt={String} onChange={setSens} />}
            <Text style={s.small}>Alkış yalnızca uygulama açık ve ekrandayken dinlenir; arka planda mikrofon kapalıdır.</Text>
          </Section>

          <Section title="Yetenekler">
            {p.skills.map((sk) => (
              <View key={sk.id} style={s.skill}>
                <View style={{ flex: 1 }}>
                  <Text style={s.fg}>{sk.ad} <Text style={[s.badge, sk.risk === 'onay' && { color: C.warm }, sk.risk === 'yasak' && { color: C.danger }]}>{RISK[sk.risk] ?? sk.risk}</Text></Text>
                  <Text style={s.small}>{sk.aciklama}</Text>
                </View>
                <Switch value={skills[sk.id] ?? sk.acik} onValueChange={(v) => setSkills((x) => ({ ...x, [sk.id]: v }))} />
              </View>
            ))}
            <Text style={s.small}>Bilgisayar araçları (uygulama, pencere, dosya, klavye, komut) telefonda yoktur.</Text>
          </Section>

          <Section title="Güvenlik">
            <View style={s.skill}>
              <View style={{ flex: 1 }}>
                <Text style={s.fg}>Tam yetki</Text>
                <Text style={s.small}>Kapalıyken silme, gönderme, satın alma, komut ve ayar değiştirme gibi işler önce sorulur.</Text>
              </View>
              <Switch value={full} onValueChange={toggleFull} />
            </View>
          </Section>

          <Btn label="Kaydet" onPress={save} primary />
        </ScrollView>
      </View>
    </Modal>
  );
}

/* ---------- Google hesabı ---------- */

async function proxyClient(): Promise<ProxyClient> {
  const url = await getProxyUrl();
  if (!url) throw new ProxyError('Sunucu adresi ayarlı değil.', 'auth');
  return new ProxyClient({ baseUrl: url, token: getToken, fetch: netFetch });
}

function GoogleSection({ paired, notify }: { paired: boolean; notify(t: string, ms?: number): void }) {
  const [st, setSt] = useState<GoogleStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = useRef(false);
  const note = useRef(notify);
  note.current = notify;
  const refresh = useCallback(async () => {
    if (!paired) return;
    try { const g = await (await proxyClient()).googleStatus(); setSt(g); if (g.bagli && waiting.current) { waiting.current = false; note.current(`Google bağlandı: ${g.email ?? ''}`, 3500); } }
    catch (e) { note.current(String((e as Error).message ?? e)); }
  }, [paired]);
  useEffect(() => { void refresh(); }, [refresh]);
  // Tarayıcıdan uygulamaya dönünce durumu yenile
  useEffect(() => { const sub = AppState.addEventListener('change', (a) => { if (a === 'active' && waiting.current) void refresh(); }); return () => sub.remove(); }, [refresh]);

  async function connect() {
    setBusy(true);
    try {
      const url = await (await proxyClient()).googleConnectUrl(); // yalnızca accounts.google.com
      waiting.current = true;
      await Linking.openURL(url);
    } catch (e) { notify(String((e as Error).message ?? e)); } finally { setBusy(false); }
  }
  function disconnect() {
    Alert.alert('Google bağlantısı kesilsin mi?', 'JARVIS takvim, görev ve maillerinize erişemez.', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Kes', style: 'destructive', onPress: async () => { try { await (await proxyClient()).googleDisconnect(); await refresh(); } catch (e) { notify(String((e as Error).message ?? e)); } } },
    ]);
  }
  return (
    <Section title="Google hesabı">
      {!paired ? <Text style={s.muted}>Önce yukarıdan sunucuyla eşleştirin.</Text> : (
        <>
          <Text style={s.fg}>{st?.bagli ? `Bağlı: ${st.email || 'Google hesabı'}` : 'Bağlı değil.'}</Text>
          <View style={s.row}>
            <Btn label={busy ? 'Açılıyor…' : st?.bagli ? 'Yeniden bağla' : 'Bağla'} onPress={connect} disabled={busy} primary={!st?.bagli} />
            {st?.bagli && <Btn label="Bağlantıyı kes" onPress={disconnect} />}
          </View>
        </>
      )}
      <Text style={s.small}>Takvim, Google Görevler ve Gmail için. İzin sunucuda saklanır; telefonda Google şifresi ya da anahtarı tutulmaz. Mail göndermek her zaman sorulur.</Text>
    </Section>
  );
}

/* ---------- Bilgisayar bağlantısı ---------- */

function PcSection({ paired, notify }: { paired: boolean; notify(t: string, ms?: number): void }) {
  const [, force] = useState(0);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [sas, setSas] = useState<PairSas | null>(null);
  const [waitingPc, setWaitingPc] = useState(false);
  useEffect(() => pcRemote.subscribe(() => force((n) => n + 1)), []);
  useEffect(() => { pcRemote.onPairSas = (s) => setSas(s); return () => { pcRemote.onPairSas = () => {}; }; }, []);

  async function connect() {
    if (!/^\d{6}$/.test(code.trim())) { notify('Bilgisayarda görünen 6 haneli kodu girin.'); return; }
    setBusy(true);
    try {
      const link = await pcRemote.pair(code.trim());
      setCode('');
      notify(`${link.name} bağlandı. Artık "bilgisayarda …" diyebilirsiniz.`, 4000);
    } catch (e) {
      notify(String((e as Error).message ?? e));
    } finally { setBusy(false); setSas(null); setWaitingPc(false); }
  }

  function unlink() {
    Alert.alert('Bilgisayar bağlantısı kaldırılsın mı?', 'Yeniden bağlamak için bilgisayarda yeni kod almanız gerekir.', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Kaldır', style: 'destructive', onPress: () => void pcRemote.unlink() },
    ]);
  }

  const link = pcRemote.link;
  return (
    <Section title="Bilgisayar">
      {!paired ? <Text style={s.muted}>Önce yukarıdan sunucuyla eşleştirin.</Text> : link ? (
        <>
          <Text style={s.fg}>{link.name} {pcRemote.connected ? '· bağlantı hazır' : '· bağlanılıyor…'}</Text>
          <Text style={s.small}>"Bilgisayarda Spotify’ı aç" gibi söyleyin. Bilgisayardaki onay gerektiren işler burada sorulur.</Text>
          <View style={s.row}><Btn label="Bağlantıyı kaldır" onPress={unlink} /></View>
        </>
      ) : sas ? (
        <>
          <Text style={s.fg}>{sas.pcName} ile doğrulama kodu:</Text>
          <Text style={s.bigCode}>{sas.sas}</Text>
          <Text style={s.small}>{waitingPc ? 'Bilgisayarda "Aynı, bağla"ya basın…' : 'Bilgisayardaki kodla aynı mı? Farklıysa bağlanmayın.'}</Text>
          {!waitingPc && (
            <View style={s.row}>
              <Btn label="Farklı" onPress={() => { sas.cancel(); setSas(null); }} />
              <Btn label="Aynı, bağla" primary onPress={() => { setWaitingPc(true); sas.confirm(); }} />
            </View>
          )}
        </>
      ) : (
        <>
          <Text style={s.small}>Bilgisayardaki JARVIS’te Ayarlar → Telefon → "Telefon ekle"ye basın, çıkan 6 haneli kodu girin.</Text>
          <TextInput style={s.input} value={code} onChangeText={setCode} placeholder="6 haneli kod" placeholderTextColor={C.muted} keyboardType="number-pad" maxLength={6} />
          <View style={s.row}><Btn label={busy ? 'Bağlanıyor…' : 'Bağlan'} onPress={connect} disabled={busy} primary /></View>
        </>
      )}
      <Text style={s.small}>Komutlar uçtan uca şifrelidir; sunucu içeriği göremez.</Text>
    </Section>
  );
}

/* ---------- Geçmiş ---------- */

const DEC: Record<string, string> = { calistir: 'yapıldı', onay: 'onaylı', reddet: 'reddedildi', durduruldu: 'durduruldu' };

export function HistorySheet(p: { visible: boolean; onClose(): void; log: PhoneActionLog }) {
  const [entries, setEntries] = useState<ActionEntry[]>([]);
  const [q, setQ] = useState('');
  useEffect(() => { if (p.visible) void p.log.recent().then(setEntries); }, [p.visible, p.log]);
  const ql = q.trim().toLocaleLowerCase('tr-TR');
  const shown = entries.filter((e) => !ql || `${e.skill} ${e.tool} ${e.args} ${e.result ?? ''}`.toLocaleLowerCase('tr-TR').includes(ql));
  return (
    <Modal visible={p.visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={p.onClose}>
      <View style={s.sheet}>
        <Header title="İşlem geçmişi" onClose={p.onClose} />
        <View style={{ paddingHorizontal: 18 }}>
          <TextInput style={s.input} value={q} onChangeText={setQ} placeholder="Ara…" placeholderTextColor={C.muted} />
        </View>
        <FlatList
          data={shown}
          keyExtractor={(e, i) => `${e.ts}-${i}`}
          contentContainerStyle={s.body}
          ListEmptyComponent={<Text style={s.muted}>{entries.length ? 'Aramaya uyan kayıt yok.' : 'Henüz kayıtlı işlem yok.'}</Text>}
          renderItem={({ item: e }) => {
            const st = e.decision === 'onay' ? (e.approved ? 'onaylandı' : 'onaylanmadı') : (DEC[e.decision] ?? e.decision);
            const bad = e.ok === false || e.decision === 'reddet';
            return (
              <View style={s.entry}>
                <Text style={s.small}>{new Date(e.ts).toLocaleString('tr-TR')} · {st}{e.ok === false ? ' · hata' : ''}</Text>
                <Text style={[s.fg, bad && { color: C.danger }]}>{e.skill}/{e.tool}</Text>
                <Text style={s.small} numberOfLines={3}>{e.args}{e.result && e.ok === false ? ` → ${e.result}` : ''}</Text>
              </View>
            );
          }}
        />
      </View>
    </Modal>
  );
}

/* ---------- Onay ---------- */

export interface ConfirmView { title: string; detail: string; hint: string }

export function ConfirmSheet({ view, onAnswer }: { view: ConfirmView | null; onAnswer(ok: boolean): void }) {
  return (
    <Modal visible={view !== null} transparent animationType="fade" onRequestClose={() => onAnswer(false)}>
      <View style={s.dim}>
        <View style={s.card} accessibilityViewIsModal>
          <Text style={s.cardTitle}>{view?.title}</Text>
          {!!view?.detail && <Text style={s.muted}>{view.detail}</Text>}
          {!!view?.hint && <Text style={s.small}>{view.hint}</Text>}
          <View style={[s.row, { justifyContent: 'flex-end' }]}>
            <Btn label="Hayır" onPress={() => onAnswer(false)} />
            <Btn label="Evet, yap" onPress={() => onAnswer(true)} primary />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/* ---------- Küçük parçalar ---------- */

function Header({ title, onClose }: { title: string; onClose(): void }) {
  return (
    <View style={s.header}>
      <Text style={s.title}>{title}</Text>
      <Pressable accessibilityRole="button" onPress={onClose} hitSlop={12}><Text style={s.close}>Kapat</Text></Pressable>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <View style={s.section}><Text style={s.sectionTitle}>{title}</Text>{children}</View>;
}

function Btn({ label, onPress, primary, disabled }: { label: string; onPress(): void; primary?: boolean; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.btn, primary && s.btnPrimary, (pressed || disabled) && { opacity: 0.6 }]}>
      <Text style={s.btnText}>{label}</Text>
    </Pressable>
  );
}

function Stepper(p: { label: string; value: number; min: number; max: number; step: number; fmt(v: number): string; onChange(v: number): void }) {
  const set = (v: number) => p.onChange(Math.min(p.max, Math.max(p.min, Math.round(v / p.step) * p.step)));
  return (
    <View style={[s.row, { alignItems: 'center' }]}>
      <Text style={[s.fg, { flex: 1 }]}>{p.label}</Text>
      <Btn label="−" onPress={() => set(p.value - p.step)} />
      <Text style={[s.fg, { minWidth: 44, textAlign: 'center' }]}>{p.fmt(p.value)}</Text>
      <Btn label="+" onPress={() => set(p.value + p.step)} />
    </View>
  );
}

const s = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: C.panel },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 18, borderBottomWidth: 1, borderBottomColor: C.line },
  title: { color: C.fg, fontSize: 18, fontWeight: '600' },
  close: { color: C.accent, fontSize: 16 },
  body: { padding: 18, gap: 18, paddingBottom: 48 },
  section: { gap: 10 },
  sectionTitle: { color: C.accent, fontSize: 13, letterSpacing: 1.5, textTransform: 'uppercase' },
  label: { color: C.muted, fontSize: 13 },
  fg: { color: C.fg, fontSize: 15 },
  muted: { color: C.muted, fontSize: 14 },
  small: { color: C.muted, fontSize: 12, lineHeight: 17 },
  badge: { color: C.muted, fontSize: 12 },
  input: { color: C.fg, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, backgroundColor: C.bg },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  btn: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 10, borderWidth: 1, borderColor: C.line, alignItems: 'center' },
  btnPrimary: { backgroundColor: C.accentDim, borderColor: C.accent },
  btnText: { color: C.fg, fontSize: 15 },
  skill: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  entry: { gap: 2, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 20 },
  card: { backgroundColor: C.panel, borderRadius: 16, padding: 20, gap: 12, borderWidth: 1, borderColor: C.warm },
  bigCode: { color: C.accent, fontSize: 34, letterSpacing: 8, textAlign: 'center', fontWeight: '600', marginVertical: 4 },
  cardTitle: { color: C.fg, fontSize: 18, fontWeight: '600', lineHeight: 25 },
});
