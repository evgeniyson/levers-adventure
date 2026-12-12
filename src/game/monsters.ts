import type { SfxId } from './sounds';

export const MONSTER_KINDS = ['rat', 'slime', 'cultist', 'zombie', 'skeleton', 'troll', 'spider', 'succubus'] as const;
export type MonsterKind = (typeof MONSTER_KINDS)[number];

export interface MonsterDef {
  kind: MonsterKind;
  name: string;
  hp: number;
  damage: [number, number];
  /** Flat reduction of every hit it takes. */
  armor: number;
  /** Chance to land a hit on a hero (0..1). */
  accuracy: number;
  /** Game time (ticks) a step / an attack takes. A party step costs 1 tick. */
  moveTime: number;
  attackTime: number;
  /** How far (cells) it notices the party with a clear line of sight. */
  sight: number;
  /** Grammatical gender for messages ("повержена"). */
  female?: boolean;
  /** Undead or demon: holy weapons hurt it half again as much. */
  unholy?: boolean;
  /** Experience for slaying it (at level 1), shared by the party. */
  xp: number;
  /** `move` is heard when it takes a step (nothing for creatures that glide silently). */
  voice: { aggro: SfxId; attack: SfxId; hurt: SfxId; die: SfxId; move?: SfxId };
}

const def = (d: MonsterDef) => d;

export const MONSTERS: Readonly<Record<MonsterKind, MonsterDef>> = {
  rat: def({
    kind: 'rat', female: true, name: 'Крыса', hp: 8, xp: 6, damage: [1, 3], armor: 0, accuracy: 0.8, moveTime: 0.8, attackTime: 1.2, sight: 5,
    voice: { aggro: 'rat_aggro', attack: 'rat_attack', hurt: 'rat_hurt', die: 'rat_die', move: 'rat_move' },
  }),
  slime: def({
    kind: 'slime', name: 'Порченый слизень', hp: 16, xp: 12, damage: [2, 4], armor: 0, accuracy: 0.75, moveTime: 1.6, attackTime: 2.0, sight: 4,
    voice: { aggro: 'slime_aggro', attack: 'slime_attack', hurt: 'slime_hurt', die: 'slime_die', move: 'slime_move' },
  }),
  cultist: def({
    kind: 'cultist', female: true, name: 'Культистка', hp: 18, xp: 14, damage: [2, 5], armor: 0, accuracy: 0.8, moveTime: 1.0, attackTime: 1.6, sight: 6,
    voice: { aggro: 'cultist_aggro', attack: 'cultist_attack', hurt: 'cultist_hurt', die: 'cultist_die', move: 'cultist_move' },
  }),
  zombie: def({
    kind: 'zombie', unholy: true, name: 'Потрошитель', hp: 24, xp: 18, damage: [3, 6], armor: 0, accuracy: 0.75, moveTime: 1.4, attackTime: 2.0, sight: 5,
    voice: { aggro: 'zombie_aggro', attack: 'zombie_attack', hurt: 'zombie_hurt', die: 'zombie_die', move: 'zombie_move' },
  }),
  skeleton: def({
    kind: 'skeleton', unholy: true, name: 'Скелет-воин', hp: 28, xp: 24, damage: [3, 7], armor: 2, accuracy: 0.8, moveTime: 1.1, attackTime: 1.7, sight: 6,
    voice: { aggro: 'skeleton_aggro', attack: 'skeleton_attack', hurt: 'skeleton_hurt', die: 'skeleton_die', move: 'skeleton_move' },
  }),
  troll: def({
    kind: 'troll', name: 'Пещерный тролль', hp: 45, xp: 40, damage: [5, 11], armor: 1, accuracy: 0.7, moveTime: 1.7, attackTime: 2.6, sight: 5,
    voice: { aggro: 'troll_aggro', attack: 'troll_attack', hurt: 'troll_hurt', die: 'troll_die', move: 'troll_move' },
  }),
  spider: def({
    kind: 'spider', name: 'Кристальный паук', hp: 22, xp: 20, damage: [3, 6], armor: 1, accuracy: 0.85, moveTime: 0.9, attackTime: 1.5, sight: 5,
    voice: { aggro: 'spider_aggro', attack: 'spider_attack', hurt: 'spider_hurt', die: 'spider_die', move: 'spider_move' },
  }),
  succubus: def({
    kind: 'succubus', female: true, unholy: true, name: 'Владычица шёпота', hp: 80, xp: 120, damage: [5, 10], armor: 2, accuracy: 0.85, moveTime: 1.0, attackTime: 1.8, sight: 4,
    voice: { aggro: 'succubus_aggro', attack: 'succubus_attack', hurt: 'succubus_hurt', die: 'succubus_die' },
  }),
};
