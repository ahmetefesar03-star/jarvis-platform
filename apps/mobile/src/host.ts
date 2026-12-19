import * as Linking from 'expo-linking';
import type { Host } from '@jarvis/core';
import { kv } from './store';

/**
 * Telefonun yeteneklere sunduğu imkânlar. Bilerek dar tutuldu: ekran kontrolü, klavye, komut satırı,
 * dosya ve pano YOK (mobilde yapılmaz). Bu yüzden o yetenekler telefonda hiç görünmez.
 */
export function createMobileHost(): Host {
  return {
    platform: 'mobil',
    storage: kv,
    async openUrl(url: string) {
      if (!/^https?:\/\//i.test(url)) throw new Error('Yalnızca web adresleri açılabilir.');
      await Linking.openURL(url);
    },
  };
}
