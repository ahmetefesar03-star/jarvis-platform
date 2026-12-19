import { SkillRegistry, type Skill } from '@jarvis/core';

/*
 * YETENEK KAYDI
 * Yeni yetenek eklemek: src/<ad>/index.ts dosyasını yazın (defineSkill ile), sonra aşağıya bir satır ekleyin.
 */
import saat from './saat/index.js';
import notlar from './notlar/index.js';
import web from './web/index.js';
import komut from './komut/index.js';

export const ALL_SKILLS: readonly Skill[] = [
  saat,
  notlar,
  web,
  komut,
];

export function createRegistry(skills: readonly Skill[] = ALL_SKILLS): SkillRegistry {
  return new SkillRegistry(skills);
}
