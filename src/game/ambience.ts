import type { Cell, Dungeon } from '../world/Dungeon';
import { AMBIENCE_IDS, type AmbienceId } from './sounds';

/** How far around the party (cells) the surroundings are judged. */
const RADIUS = 4;
/**
 * A new zone must outvote the current one by this much, so the background does not flicker at
 * borders: it changes a couple of cells past a doorway, and changes back a couple of cells
 * before it on the way out (tuned on random walks through generated levels).
 */
const SWITCH_RATIO = 1.6;
const SWITCH_MARGIN = 4;

/** The ambience an open cell belongs to, by what it is built of. */
function floorZone(c: Cell): AmbienceId {
  if (c.ceil === 'cave') return 'amb_caves';
  if (c.ceil === 'beams') return 'amb_mine';
  if (c.floor === 'bones' || c.floor === 'cursed') return 'amb_crypt';
  return 'amb_dungeon';
}

/** The ambience a wall belongs to (walls take the theme of the floor they face). */
function wallZone(c: Cell): AmbienceId | null {
  switch (c.wall) {
    case 'cave':
      return 'amb_caves';
    case 'earth':
      return 'amb_mine';
    case 'skullwall':
    case 'cursed':
      return 'amb_crypt';
    case 'brick':
    case 'mossbrick':
      return 'amb_dungeon';
    default:
      return null;
  }
}

/**
 * The background ambience for the party at (x, y): open cells nearby vote twice, walls facing
 * them once. `current` wins near-ties, so walking along a border does not toggle it.
 */
export function ambienceAt(d: Dungeon, x: number, y: number, current: AmbienceId | null = null): AmbienceId {
  const votes: Record<AmbienceId, number> = { amb_dungeon: 0, amb_caves: 0, amb_mine: 0, amb_crypt: 0 };
  const open = (cx: number, cy: number) => d.inBounds(cx, cy) && d.cell(cx, cy).floor !== null;
  for (let cy = y - RADIUS; cy <= y + RADIUS; cy++) {
    for (let cx = x - RADIUS; cx <= x + RADIUS; cx++) {
      if (!d.inBounds(cx, cy)) continue;
      const c = d.cell(cx, cy);
      if (c.floor !== null) {
        votes[floorZone(c)] += 2;
      } else if (open(cx + 1, cy) || open(cx - 1, cy) || open(cx, cy + 1) || open(cx, cy - 1)) {
        const z = wallZone(c);
        if (z) votes[z] += 1;
      }
    }
  }
  let best: AmbienceId = current ?? 'amb_dungeon';
  for (const id of AMBIENCE_IDS) if (votes[id] > votes[best]) best = id;
  if (current && best !== current && votes[best] < votes[current] * SWITCH_RATIO + SWITCH_MARGIN) return current;
  return best;
}
