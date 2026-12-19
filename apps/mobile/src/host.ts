import * as Linking from 'expo-linking';
import type { Host } from '@jarvis/core';
import { kv } from './store';
import { pcRemote } from './remote';

/**
 * Telefonun yeteneklere sunduğu imkânlar. Bilerek dar tutuldu: ekran kontrolü, klavye, komut satırı,
 * dosya ve pano YOK (mobilde yapılmaz). Bu yüzden o yetenekler telefonda hiç görünmez.
 * Bunları bilgisayarda yaptırmak için "bilgisayar" yeteneği vardır (bilgisayar bağlıysa).
 */
export function createMobileHost(): Host {
  const host: Host = {
    platform: 'mobil',
    storage: kv,
    async openUrl(url: string) {
      if (!/^https?:\/\//i.test(url)) throw new Error('Yalnızca web adresleri açılabilir.');
      await Linking.openURL(url);
    },
  };
  // Bilgisayar bağlıysa "bilgisayara komut" yeteneği görünür
  Object.defineProperty(host, 'pc', { get: () => pcRemote.api, enumerable: true });
  return host;
}
