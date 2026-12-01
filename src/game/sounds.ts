/**
 * Sound effect ids and how many variants each has (files `<id>_<n>.mp3` in
 * public/assets/audio, produced by scripts/process_audio.py — keep in sync; a test checks).
 */
export const SFX_VARIANTS = {
  step_stone: 6,
  step_dirt: 6,
  turn: 4,
  bump: 2,
  lever: 1,
  button: 1,
  door_open: 4,
  door_close: 4,
  unlock: 3,
  locked: 1,
  gate: 1,
  secret: 1,
  plate: 1,
  spikes: 1,
  chest: 1,
  item_metal: 3,
  item_chain: 2,
  item_glass: 1,
  item_gem: 3,
  item_leather: 2,
  item_paper: 2,
  item_wood: 3,
  drink: 1,
  curse: 1,
  hurt_m: 5,
  death_m: 1,
  hurt_f: 4,
  death_f: 1,
  gameover: 1,
} as const;

export type SfxId = keyof typeof SFX_VARIANTS;

/** Per-sound loudness trim (files are peak-normalised; some are much denser than others). */
export const SFX_VOLUME: Partial<Record<SfxId, number>> = {
  step_stone: 0.45,
  step_dirt: 0.5,
  turn: 0.18,
  bump: 0.7,
  secret: 0.55,
  hurt_m: 0.55,
  hurt_f: 0.55,
  death_m: 0.7,
  death_f: 0.7,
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
};

export type ItemSound = 'item_metal' | 'item_chain' | 'item_glass' | 'item_gem' | 'item_leather' | 'item_paper' | 'item_wood';
