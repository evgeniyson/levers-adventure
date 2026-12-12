/**
 * Sound effect ids and how many variants each has (files `<id>_<n>.mp3` in
 * public/assets/audio, produced by scripts/process_audio.py — keep in sync; a test checks).
 */
export const SFX_VARIANTS = {
  // party movement
  step_stone: 4,
  step_dirt: 4,
  step_bones: 4,
  turn: 4,
  bump: 2,
  stairs: 1,
  // mechanisms
  lever: 1,
  button: 1,
  door_open: 4,
  door_close: 4,
  unlock: 3,
  locked: 1,
  gate_open: 1,
  gate_close: 1,
  secret: 1,
  plate: 1,
  spikes: 1,
  chest: 1,
  // items
  item_metal: 3,
  item_chain: 2,
  item_glass: 1,
  item_gem: 3,
  item_leather: 2,
  item_paper: 2,
  item_wood: 3,
  drink: 1,
  curse: 1,
  // heroes
  hurt_torvik: 1,
  hurt_isolde: 1,
  hurt_lioren: 1,
  hurt_aldric: 1,
  death_torvik: 1,
  death_isolde: 1,
  death_lioren: 1,
  death_aldric: 1,
  levelup: 1,
  gameover: 1,
  // interface
  ui_open: 1,
  ui_close: 1,
  ui_page: 1,
  ui_map: 1,
  // combat
  swing: 3,
  hit: 3,
  bow: 1,
  arrow_hit: 1,
  spell: 2,
  spell_hit: 1,
  block: 2,
  // monsters
  rat_aggro: 1,
  rat_attack: 2,
  rat_hurt: 1,
  rat_die: 1,
  rat_move: 1,
  slime_aggro: 1,
  slime_attack: 2,
  slime_hurt: 2,
  slime_die: 1,
  slime_move: 1,
  cultist_aggro: 1,
  cultist_attack: 1,
  cultist_hurt: 1,
  cultist_die: 1,
  cultist_move: 1,
  zombie_aggro: 2,
  zombie_attack: 2,
  zombie_hurt: 2,
  zombie_die: 1,
  zombie_move: 1,
  skeleton_aggro: 1,
  skeleton_attack: 1,
  skeleton_hurt: 2,
  skeleton_die: 1,
  skeleton_move: 1,
  troll_aggro: 1,
  troll_attack: 2,
  troll_hurt: 1,
  troll_die: 1,
  troll_move: 1,
  spider_aggro: 1,
  spider_attack: 2,
  spider_hurt: 1,
  spider_die: 1,
  spider_move: 1,
  succubus_aggro: 1,
  succubus_attack: 1,
  succubus_hurt: 1,
  succubus_die: 1,
} as const;

export type SfxId = keyof typeof SFX_VARIANTS;

/**
 * Per-sound loudness trim for the older, peak-normalised files. Sounds the pipeline levels
 * itself (manifest `levelled`) come at their final loudness and must not appear here.
 */
export const SFX_VOLUME: Partial<Record<SfxId, number>> = {
  turn: 0.18,
  bump: 0.7,
  secret: 0.55,
  curse: 0.8,
  gameover: 0.8,
  plate: 0.9,
  item_metal: 0.6,
  item_chain: 0.6,
  item_glass: 0.6,
  item_gem: 0.7,
  item_leather: 0.7,
  item_paper: 0.8,
  item_wood: 0.6,
  swing: 0.6,
  hit: 0.8,
  block: 0.6,
  spell: 0.8,
};

export type ItemSound = 'item_metal' | 'item_chain' | 'item_glass' | 'item_gem' | 'item_leather' | 'item_paper' | 'item_wood';

/** Whose recorded cries a hero uses (`hurt_<voice>`, `death_<voice>`). */
export type HeroVoice = 'torvik' | 'isolde' | 'lioren' | 'aldric';

/**
 * Seamless loops (`<id>.mp3`) and their period in seconds. Each file holds one period with
 * LOOP_PAD seconds of its own tail before it and its own head after it, so the player loops
 * [LOOP_PAD, LOOP_PAD + period] sample-exactly whatever padding the MP3 decoder adds.
 */
export const LOOP_PERIOD = {
  torch: 15,
  amb_dungeon: 20,
  amb_caves: 20,
  amb_mine: 20,
  amb_crypt: 20,
} as const;

export type LoopId = keyof typeof LOOP_PERIOD;
export type AmbienceId = Exclude<LoopId, 'torch'>;
export const AMBIENCE_IDS: readonly AmbienceId[] = ['amb_dungeon', 'amb_caves', 'amb_mine', 'amb_crypt'];
export const LOOP_PAD = 0.1;

/** How much of a sound feeds the shared dungeon echo (0 = dry). */
export function reverbSend(id: SfxId): number {
  if (id.startsWith('ui_') || id.startsWith('item_') || id === 'drink' || id === 'curse') return 0;
  if (id.startsWith('step_') || id === 'turn' || id === 'bump') return 0.1;
  if (id.startsWith('hurt_') || id.startsWith('death_') || id === 'stairs') return 0.15;
  if (id === 'levelup' || id === 'gameover') return 0.12;
  return 0.28;
}
