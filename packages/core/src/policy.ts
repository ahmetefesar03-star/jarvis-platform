import type { Risk } from './types.js';
import type { Settings } from './settings.js';

export type Decision = 'calistir' | 'onay' | 'reddet';

/**
 * Bir aracın çalışıp çalışmayacağına karar verir.
 * - yasak: her zaman reddedilir (tam yetki dahil).
 * - onay: kullanıcıya sorulur; tam yetkide sorulmaz, ANCAK komut internetten okunan içerik ya da
 *   ekran görüntüsünden sonra geldiyse (içinde gizli talimat olabilir) yine sorulur.
 * - guvenli: doğrudan çalışır; aynı "kirli içerik" durumunda da çalışır (zararsız olduğu için).
 */
export function decide(risk: Risk, settings: Pick<Settings, 'fullAccess'>, tainted: boolean): Decision {
  if (risk === 'yasak') return 'reddet';
  if (risk === 'onay') return settings.fullAccess && !tainted ? 'calistir' : 'onay';
  return 'calistir';
}
