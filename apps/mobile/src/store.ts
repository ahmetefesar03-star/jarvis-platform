import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { parseSettings, type ActionEntry, type ActionLog, type KeyValueStore, type Settings } from '@jarvis/core';

/**
 * Telefonda saklanan her şey. Cihaz jetonu yalnızca işletim sisteminin güvenli deposunda (iOS Keychain /
 * Android Keystore) durur. API anahtarı uygulamada YOKTUR; onlar yalnızca sunucudadır.
 */
const K = { settings: 'jarvis.settings.v1', proxyUrl: 'jarvis.proxyUrl.v1', log: 'jarvis.actions.v1', kv: 'jarvis.kv.' };
const SECURE_SLOT = 'jarvis_device_token'; // güvenli depodaki kayıt adı (değer değil)
const LOG_MAX = 500;

export const kv: KeyValueStore = {
  get: (k) => AsyncStorage.getItem(K.kv + k),
  set: (k, v) => AsyncStorage.setItem(K.kv + k, v),
};

export async function loadSettings(): Promise<Settings> {
  try { return parseSettings(JSON.parse((await AsyncStorage.getItem(K.settings)) ?? '{}')); } catch { return parseSettings({}); }
}
export async function saveSettings(s: unknown): Promise<Settings> {
  const clean = parseSettings(s);
  await AsyncStorage.setItem(K.settings, JSON.stringify(clean));
  return clean;
}

export const getProxyUrl = () => AsyncStorage.getItem(K.proxyUrl);
export const getToken = () => SecureStore.getItemAsync(SECURE_SLOT);

export async function savePairing(url: string, token: string) {
  await SecureStore.setItemAsync(SECURE_SLOT, token, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  await AsyncStorage.setItem(K.proxyUrl, url);
}
export async function clearPairing() {
  await SecureStore.deleteItemAsync(SECURE_SLOT);
  await AsyncStorage.removeItem(K.proxyUrl);
}

/** İşlem geçmişi: her araç çağrısı zaman damgasıyla; son 500 kayıt telefonda tutulur. */
export class PhoneActionLog implements ActionLog {
  private entries: ActionEntry[] | null = null;
  private saving: Promise<void> = Promise.resolve();

  async recent(): Promise<ActionEntry[]> {
    if (!this.entries) {
      try {
        const v = JSON.parse((await AsyncStorage.getItem(K.log)) ?? '[]');
        this.entries = Array.isArray(v) ? v : [];
      } catch { this.entries = []; }
    }
    return [...this.entries].reverse();
  }

  async append(e: ActionEntry) {
    await this.recent();
    this.entries!.push(e);
    if (this.entries!.length > LOG_MAX) this.entries = this.entries!.slice(-LOG_MAX);
    const snapshot = JSON.stringify(this.entries);
    this.saving = this.saving.then(() => AsyncStorage.setItem(K.log, snapshot)).catch(() => {});
    await this.saving;
  }

  async clear() { this.entries = []; await AsyncStorage.removeItem(K.log); }
}

export { validProxyUrl } from './url';
