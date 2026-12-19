import { SkillRegistry, type Skill } from '@jarvis/core';

/*
 * YETENEK KAYDI
 * Yeni yetenek eklemek: src/<ad>/index.ts dosyasını yazın (defineSkill ile), sonra aşağıya bir satır ekleyin.
 */
import saat from './saat/index.js';
import notlar from './notlar/index.js';
import web from './web/index.js';
import komut from './komut/index.js';
import uygulama from './uygulama/index.js';
import pencere from './pencere/index.js';
import ses from './ses/index.js';
import muzik from './muzik/index.js';
import dosya from './dosya/index.js';
import pano from './pano/index.js';
import ekranGoruntusu from './ekran-goruntusu/index.js';
import klavye from './klavye/index.js';
import bilgisayar from './bilgisayar/index.js';
import gorsel from './gorsel/index.js';
import google from './google/index.js';

export const ALL_SKILLS: readonly Skill[] = [
  saat,
  notlar,
  google,
  web,
  uygulama,
  pencere,
  ses,
  muzik,
  dosya,
  pano,
  ekranGoruntusu,
  klavye,
  bilgisayar,
  gorsel,
  komut,
];

export function createRegistry(skills: readonly Skill[] = ALL_SKILLS): SkillRegistry {
  return new SkillRegistry(skills);
}
