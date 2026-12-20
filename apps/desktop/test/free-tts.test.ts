import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import type { AddressInfo } from 'node:net';
import { secMsGecV2 } from '../src/main/edge-drm.js';

// Eski JARVIS'in (çalıştığı bilinen) kodunun aynı zamanlar için verdiği değerler.
describe('Sec-MS-GEC anahtarı', () => {
  it('eski JARVIS ile birebir aynı', () => {
    expect(secMsGecV2(1766000000)).toBe('1440210458CDAC90-E43109B802C1057B5276E6A8F6B216100B036D9DC967AD3953FBC37922E7A32E');
    expect(secMsGecV2(1798761600)).toBe('B1838611B8A4B007-929AC37669BE72A0012D6B88631034534A4CEE2D347BB68B74D7C64AC72C88B6');
    expect(secMsGecV2(1700000123)).toBe('0919602B5750900A-EC9DD394F23CB5635CF62A0E8E24136DCD32B26D10C543B10082E482D7516397');
  });
});

describe('ücretsiz ses (sahte Microsoft sunucusu)', () => {
  let wss: WebSocketServer;
  let mode: 'ok' | '403-once' | 'kapali' = 'ok';
  let rejected = 0;
  const seen: { url: string; origin?: string; ssml: string }[] = [];
  let mod: typeof import('../src/main/free-tts.js');

  beforeAll(async () => {
    wss = new WebSocketServer({
      port: 0,
      verifyClient: (info, cb) => {
        if (mode === 'kapali' || (mode === '403-once' && rejected++ === 0)) return cb(false, 403, 'Forbidden', { Date: new Date(Date.now() + 3600_000).toUTCString() });
        cb(true);
      },
    });
    wss.on('connection', (ws, req) => {
      const rec = { url: req.url ?? '', origin: req.headers.origin, ssml: '' };
      seen.push(rec);
      ws.on('message', (m) => {
        const t = String(m);
        if (!t.includes('Path:ssml')) return;
        rec.ssml = t;
        const head = Buffer.from('X-RequestId:x\r\nContent-Type:audio/mpeg\r\nPath:audio\r\n');
        const len = Buffer.alloc(2); len.writeUInt16BE(head.length);
        ws.send(Buffer.concat([len, head, Buffer.from([1, 2, 3])]));
        ws.send(Buffer.concat([len, head, Buffer.from([4, 5])]));
        ws.send('X-RequestId:x\r\nPath:turn.end\r\n\r\n{}');
      });
    });
    await new Promise((r) => wss.on('listening', r));
    process.env.JARVIS_TEST_EDGE_TTS_URL = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/edge/v1`;
    process.env.JARVIS_TEST_GOOGLE_TTS_URL = 'http://127.0.0.1:1/yok';
    mod = await import('../src/main/free-tts.js');
  });
  afterAll(() => wss.close());
  beforeEach(() => { mode = 'ok'; rejected = 0; seen.length = 0; mod._resetFree(); });

  it('Ahmet sesiyle MP3 parçalarını birleştirir', async () => {
    const r = await mod.freeSpeak('Merhaba <efendim> & hoş geldiniz');
    expect(r.engine).toBe('edge');
    expect([...r.audio]).toEqual([1, 2, 3, 4, 5]);
    expect(seen[0]!.url).toMatch(/TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&Sec-MS-GEC=[0-9A-F]{16}-[0-9A-F]{64}&Sec-MS-GEC-Version=2-/);
    expect(seen[0]!.origin).toBe('chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold');
    expect(seen[0]!.ssml).toContain('Microsoft Server Speech Text to Speech Voice (tr-TR, AhmetNeural)');
    expect(seen[0]!.ssml).toContain('Merhaba &lt;efendim&gt; &amp; hoş geldiniz');
  });

  it('saat yanlışsa (403) Microsoft saatine göre düzeltip yeniden dener', async () => {
    mode = '403-once';
    const r = await mod.freeSpeak('Saat');
    expect(r.engine).toBe('edge');
    expect(rejected).toBe(2);
  });

  it('Microsoft da Google da olmazsa hata verir (sessizce yutmaz)', async () => {
    mode = 'kapali';
    await expect(mod.freeSpeak('a')).rejects.toThrow(/Microsoft sesi reddedildi/);
  });
});
