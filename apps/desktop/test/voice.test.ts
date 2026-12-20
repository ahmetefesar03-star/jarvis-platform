import { beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetVoice, speakText } from '../src/main/voice.js';

const free = vi.fn(async () => ({ audio: Buffer.from([7, 7]), engine: 'edge' as const }));
beforeEach(() => { _resetVoice(); free.mockClear(); });

describe('ses seçimi', () => {
  it('ücretsiz seçiliyse sunucuya hiç gitmez', async () => {
    const server = vi.fn();
    const r = await speakText('a', { provider: 'ucretsiz', server, free });
    expect(r.engine).toBe('edge');
    expect(server).not.toHaveBeenCalled();
  });

  it('sunucu sesi çalışıyorsa onu kullanır', async () => {
    const r = await speakText('a', { provider: 'elevenlabs', server: async () => new Uint8Array([1]), free });
    expect(r).toEqual({ audio: new Uint8Array([1]), engine: 'sunucu' });
    expect(free).not.toHaveBeenCalled();
  });

  it('sunucu hata verirse ücretsiz sese düşer ve 10 dakika sunucuyu beklemez', async () => {
    let t = 1_000;
    const server = vi.fn(async () => { throw new Error('AZURE_SPEECH_REGION geçersiz'); });
    expect((await speakText('a', { provider: 'azure', server, free, now: () => t })).engine).toBe('edge');
    expect((await speakText('b', { provider: 'azure', server, free, now: () => t })).engine).toBe('edge');
    expect(server).toHaveBeenCalledTimes(1);
    t += 11 * 60_000;
    await speakText('c', { provider: 'azure', server, free, now: () => t });
    expect(server).toHaveBeenCalledTimes(2);
  });

  it('kullanıcı durdurduysa yedeğe geçmez', async () => {
    const ac = new AbortController(); ac.abort();
    await expect(speakText('a', { provider: 'azure', signal: ac.signal, server: async () => { throw new Error('durdu'); }, free })).rejects.toThrow('durdu');
    expect(free).not.toHaveBeenCalled();
  });
});
