// Ses seçimi: önce seçili kaynak, o olmazsa anahtarsız ücretsiz ses. JARVIS asla sessiz kalmaz.
import type { VoiceProvider } from '@jarvis/core';
import { freeSpeak } from './free-tts.js';

export type Engine = 'sunucu' | 'edge' | 'google';
export interface SpeakDeps {
  provider: VoiceProvider;
  signal?: AbortSignal;
  /** Sunucudaki ses (ElevenLabs / Azure). */
  server: (text: string, signal?: AbortSignal) => Promise<Uint8Array>;
  /** Anahtarsız ses (testte değiştirilir). */
  free?: typeof freeSpeak;
  now?: () => number;
}

let serverDownUntil = 0;
export const _resetVoice = () => { serverDownUntil = 0; };

export async function speakText(text: string, d: SpeakDeps): Promise<{ audio: Uint8Array; engine: Engine }> {
  const free = d.free ?? freeSpeak;
  const now = d.now ?? Date.now;
  if (d.provider !== 'ucretsiz' && now() > serverDownUntil) {
    try {
      const audio = await d.server(text, d.signal);
      if (audio.byteLength > 0) return { audio, engine: 'sunucu' };
      throw new Error('sunucu boş ses döndürdü');
    } catch (err) {
      if (d.signal?.aborted) throw err;
      // Sunucu sesi (kota, anahtar, bölge...) olmadı: 10 dakika hiç bekletmeden ücretsiz sesle devam.
      serverDownUntil = now() + 10 * 60_000;
      console.error('Sunucu sesi olmadı, ücretsiz sese geçildi:', (err as Error).message);
    }
  }
  const r = await free(text, { signal: d.signal });
  return { audio: new Uint8Array(r.audio), engine: r.engine }; // kopya: IPC yalnızca bu sesi taşısın
}
