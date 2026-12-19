import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import type { SpeakerIO } from './speaker';

let n = 0;

/** Telefon ses ayarı: sessiz modda da konuşsun; mikrofon ile hoparlör birlikte çalışabilsin. */
export async function setupAudioMode() {
  await setAudioModeAsync({
    playsInSilentMode: true,
    allowsRecording: true,
    interruptionMode: 'doNotMix',
    shouldPlayInBackground: false,
    shouldRouteThroughEarpiece: false,
  });
}

/** Sunucudan gelen mp3'ü geçici dosyaya yazar, çalar, bitince siler. */
export function createPlaybackIO(fetchAudio: SpeakerIO['fetch']): SpeakerIO {
  return {
    fetch: fetchAudio,
    async play(audio, rate, signal) {
      if (signal.aborted) return;
      const file = new File(Paths.cache, `jarvis-${Date.now()}-${n++ % 1000}.mp3`);
      await file.write(audio);
      return new Promise<void>((resolve, reject) => {
        let player: AudioPlayer | null = null;
        const end = (err?: unknown) => {
          signal.removeEventListener('abort', onAbort);
          try { player?.remove(); } catch { /* zaten kapalı */ }
          player = null;
          try { file.delete(); } catch { /* geçici dosya */ }
          if (err) reject(err); else resolve();
        };
        const onAbort = () => { try { player?.pause(); } catch { /* */ } end(); };
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) return end();
        try {
          player = createAudioPlayer(file.uri);
          player.shouldCorrectPitch = true;
          player.playbackRate = rate;
          player.addListener('playbackStatusUpdate', (s) => { if (s.didJustFinish) end(); });
          player.play();
        } catch (e) { end(e); }
      });
    },
  };
}
