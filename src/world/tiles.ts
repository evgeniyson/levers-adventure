/** Texture ids — file names in public/assets/textures (plus `_n` normal maps). */
export const TEXTURE_IDS = [
  'brick',
  'cobble',
  'darkstone',
  'mossbrick',
  'earth',
  'dirt',
  'beams',
  'cave',
  'skullwall',
  'bones',
  'cursed',
] as const;

export type TextureId = (typeof TEXTURE_IDS)[number];

export interface WallDef {
  tex: TextureId;
}

export interface FloorDef {
  floor: TextureId;
  ceil: TextureId;
}

/** ASCII legend: solid wall characters. */
export const WALLS: Readonly<Record<string, WallDef>> = {
  '#': { tex: 'brick' },
  M: { tex: 'mossbrick' },
  K: { tex: 'skullwall' },
  R: { tex: 'cave' },
  E: { tex: 'earth' },
  X: { tex: 'cursed' },
};

export interface SecretDef extends FloorDef {
  /** Texture of the fake wall that hides this cell until it is opened. */
  wall: TextureId;
}

/**
 * ASCII legend: secret walls. They look like walls but are open cells underneath;
 * a `secret` object in the level decides when they open.
 */
export const SECRETS: Readonly<Record<string, SecretDef>> = {
  S: { wall: 'brick', floor: 'cobble', ceil: 'darkstone' },
  Z: { wall: 'skullwall', floor: 'bones', ceil: 'darkstone' },
  Q: { wall: 'cave', floor: 'dirt', ceil: 'cave' },
  W: { wall: 'earth', floor: 'dirt', ceil: 'beams' },
  V: { wall: 'mossbrick', floor: 'cobble', ceil: 'darkstone' },
  Y: { wall: 'cursed', floor: 'cursed', ceil: 'cursed' },
};

/** ASCII legend: walkable floor characters (each brings its own ceiling). */
export const FLOORS: Readonly<Record<string, FloorDef>> = {
  '.': { floor: 'cobble', ceil: 'darkstone' },
  _: { floor: 'darkstone', ceil: 'darkstone' },
  b: { floor: 'bones', ceil: 'darkstone' },
  ',': { floor: 'dirt', ceil: 'beams' },
  ':': { floor: 'dirt', ceil: 'cave' },
  '~': { floor: 'cursed', ceil: 'cursed' },
};
