import { Vector3 } from 'three';
import type { Element } from '../game/items';
import { CELL } from '../game/PartyMover';

/**
 * Glowing spell projectiles, seen from the camera behind the party: a clump of pixel squares
 * (a white-hot core in a coloured shell) with a soft halo, a trail laid down by distance, a few
 * dark chips that fall away, and a moving point light that tints the stone around it.
 *
 * This file holds the preset and the parts that must not depend on the frame rate: the lifted
 * path measured by arc length, the trail sampled by distance, a seeded visual random source
 * (apart from the combat dice) and how far a spell's light may reach without shining through
 * walls. No WebGL here, so it is unit-tested; Particles draws it.
 */

/** The grid cell (metres): every size below is a share of it. */
const C = CELL;

/** Colours of the projectile by element (the hot core is `white`). */
export const SPELL_PALETTE: Readonly<Record<Element, number>> = {
  arcane: 0xd68aff,
  frost: 0x71e5f0,
  fire: 0xff8357,
  shock: 0xffe67c,
  holy: 0xfff0ab,
  poison: 0x91d875,
};

/** The whole look in one preset (lengths in metres, times in seconds). */
export const SPELL_FX = {
  /** White-hot core of the head. */
  white: 0xfff8f3,
  /** Spells without an element look arcane. */
  fallback: 'arcane' as Element,
  /** Extra colour for the demo scenes (opposing streams). */
  pink: 0xff9bba,
  head: {
    /** Fixed squares per projectile (normal profile; see SPELL_PROFILES). */
    white: 20,
    colored: 10,
    /** Radius of the clump. */
    radius: 0.12 * C,
    /** Side of a square: white ones are the smaller. */
    side: [0.02 * C, 0.043 * C] as const,
    /** How far each square drifts from its place (share of the radius) and how fast (rad/s). */
    wobble: 0.22,
    wobbleSpeed: [4, 8] as const,
    /** The clump is drawn out along the flight, the coloured shell trailing a little. */
    stretch: 0.35,
    lag: 0.35,
    /** Grows in over this long at launch. */
    grow: 0.035,
  },
  trail: {
    /** One coloured square every `spacing` of path; every `sparkEvery`-th adds a smaller spark. */
    spacing: 0.045 * C,
    sparkEvery: 2,
    size: [0.026 * C, 0.04 * C] as const,
    spark: 0.03,
    /** Life: the bright part of the trail is about 0.75 C long (3–4 head diameters). */
    reach: 0.75 * C,
    life: [0.045, 0.18] as const,
    /** Sideways scatter of the squares (m) and their drift (m/s). */
    jitter: 0.04 * C,
    drift: 0.18,
    /**
     * The sparse tail left once the clump has gone by: every `tailEvery`-th sample also leaves a
     * smaller square that lives `tail` seconds, sinking slowly as it fades.
     */
    tailEvery: 3,
    tail: [0.4, 0.75] as const,
    tailSize: 0.7,
    tailAlpha: 0.7,
    tailFall: 0.35,
  },
  debris: {
    /** A dark chip every 2 or 3 trail squares (alpha-blended, so it shows on light stone). */
    every: [2, 3] as const,
    size: [0.02 * C, 0.05 * C] as const,
    life: [0.16, 0.32] as const,
    spread: 0.025 * C,
    speed: 0.5,
    fall: 3,
    /** How much of the element's colour is left in the dark chips (of its sRGB value: as seen). */
    tint: 0.22,
  },
  halo: { diameter: 0.44 * C, opacity: 0.24 },
  light: {
    /**
     * Share of the party's light (its nominal intensity). Tuned up from the suggested 15–35%:
     * below about half, the tint is lost on stone a torch already lights.
     */
    share: 0.5,
    /** Range (cut-off) of the light and its fall-off exponent. */
    distance: 1.45 * C,
    decay: 2,
    /** Light up over this long at launch. */
    rampIn: 0.04,
    /** On a hit: brighter by `boost` for `hold`, then out over `fade`. A miss just goes out. */
    boost: 1.8,
    hold: 0.055,
    fade: 0.16,
    missFade: 0.12,
    /** Pulled back from the impact towards the caster, so the flash lights the target's front. */
    pullBack: 0.18 * C,
    /** Stays this far short of any cell it cannot see. */
    margin: 0.05 * C,
  },
  /** Back-row shots arc over the front row: y += 4u(1-u)·lift. */
  lift: {
    /** The most a back-row shot may arc (it arcs only as much as the front row asks for). */
    back: 0.45 * C,
    /** Paths shorter than `full` may arc less, down to `short` of that. */
    full: 2 * C,
    short: 0.35,
    /** How far over an ally's top the clump's centre passes (its white core clears the head). */
    clear: 0.09 * C,
    /** The top of the arc stays under the wall tops. */
    maxY: 0.93 * C,
    /** In a doorway the clump's centre keeps this far inside the opening: under its top, in from its sides. */
    inside: 0.09 * C,
  },
  /**
   * Doorways a shot may fly through, measured on the scaled frame models: the opening's top and
   * half its width (a wooden door's frame; a portcullis, raised or between its bars).
   */
  doorway: {
    wood: { top: 0.9 * C, half: 0.2165 * C },
    gate: { top: 0.845 * C, half: 0.2 * C },
  },
  /** A miss flies past the body: off to the side and a little beyond. */
  miss: { side: 0.27 * C, beyond: 0.15 * C },
  /** Projectiles in flight at once (fixed slots); a further one takes over the oldest. */
  maxSpells: 8,
} as const;

/** Lights and head squares per quality profile. */
export const SPELL_PROFILES = {
  normal: { lights: 2, white: SPELL_FX.head.white, colored: SPELL_FX.head.colored },
  low: { lights: 1, white: 12, colored: 6 },
} as const;
export type SpellProfile = keyof typeof SPELL_PROFILES;

/** Squares in the biggest head (the slots each projectile keeps). */
export const HEAD_MAX = SPELL_FX.head.white + SPELL_FX.head.colored;

export function spellColor(element: Element | null | undefined): number {
  return SPELL_PALETTE[element ?? SPELL_FX.fallback];
}

/**
 * Seeded visual random number in [0, 1) for (seed, index, channel). A hash rather than a stream:
 * sample 17 of a projectile gets the same jitter at 30, 60 or 120 fps, and the combat dice never
 * see it.
 */
export function vrand(seed: number, i: number, k = 0): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(k + 0x27d4eb2f, 0x165667b1);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** How long a trail square lives at a given speed (m/s): the bright tail stays about `reach` long. */
export function trailLife(speed: number): number {
  const [lo, hi] = SPELL_FX.trail.life;
  if (!(speed > 0)) return hi;
  return Math.min(hi, Math.max(lo, SPELL_FX.trail.reach / speed));
}

/** Segments of the arc-length table. */
export const ARC_SEGMENTS = 16;

/** Most doorways one path is threaded through (any further ones are left as they are). */
const BEND_MAX = 4;

/**
 * A sideways correction of a path so it passes through the doorways on its way: offsets along a
 * world axis (`axis`, across the line of flight) at points u of the path, eased in and out
 * between them (zero at both ends, level at each doorway). Empty (n = 0) for a plain path.
 */
export class Bend {
  axis: 'x' | 'z' = 'z';
  /** Points in use: u[0] = 0 … u[n - 1] = 1. */
  n = 0;
  readonly u = new Float64Array(BEND_MAX + 2);
  readonly c = new Float64Array(BEND_MAX + 2);

  copy(b: Bend): this {
    this.axis = b.axis;
    this.n = b.n;
    this.u.set(b.u);
    this.c.set(b.c);
    return this;
  }

  private span(u: number): number {
    let k = 1;
    while (k < this.n - 1 && this.u[k] < u) k++;
    return k;
  }

  /** The offset at u. */
  at(u: number): number {
    if (this.n < 2 || u <= 0 || u >= 1) return 0;
    const k = this.span(u);
    const u0 = this.u[k - 1];
    const w = this.u[k] - u0;
    const t = w > 0 ? (u - u0) / w : 1;
    return this.c[k - 1] + (this.c[k] - this.c[k - 1]) * t * t * (3 - 2 * t);
  }

  /** How fast the offset changes with u (for the direction of flight). */
  slope(u: number): number {
    if (this.n < 2 || u <= 0 || u >= 1) return 0;
    const k = this.span(u);
    const u0 = this.u[k - 1];
    const w = this.u[k] - u0;
    if (w <= 0) return 0;
    const t = (u - u0) / w;
    return ((this.c[k] - this.c[k - 1]) * 6 * t * (1 - t)) / w;
  }
}

/**
 * A doorway on the line of fire: its frame is the plane x = at (`plane` 'x', passed by shots
 * along x) or z = at; the opening is centred on `mid` along the other horizontal axis.
 */
export interface Opening {
  plane: 'x' | 'z';
  at: number;
  mid: number;
  half: number;
  top: number;
}

/** Where (u, 0..1) the flat path from `from` to `to` crosses an opening's frame; NaN if it does not. */
function crossing(from: Vector3, to: Vector3, o: Opening): number {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const alongX = Math.abs(dx) >= Math.abs(dz);
  if (o.plane !== (alongX ? 'x' : 'z')) return Number.NaN;
  const span = alongX ? dx : dz;
  if (Math.abs(span) < 1e-6) return Number.NaN;
  const u = (o.at - (alongX ? from.x : from.z)) / span;
  return u > 0 && u < 1 ? u : Number.NaN;
}

/**
 * The sideways correction for a path from `from` to `to`: at every doorway it crosses, the
 * clump's centre is brought within the opening, `lift.inside` in from its sides (no further:
 * a path already inside stays as it is). A staff held out to the side would otherwise fly into
 * the door frame when the party stands right in front of a door.
 */
export function threadOpenings(from: Vector3, to: Vector3, openings: readonly Opening[], out: Bend): Bend {
  out.n = 0;
  const alongX = Math.abs(to.x - from.x) >= Math.abs(to.z - from.z);
  out.axis = alongX ? 'z' : 'x';
  const inside = SPELL_FX.lift.inside;
  let m = 0;
  let moved = false;
  for (const o of openings) {
    const u = crossing(from, to, o);
    if (Number.isNaN(u) || m >= BEND_MAX) continue;
    const lat = (alongX ? from.z + (to.z - from.z) * u : from.x + (to.x - from.x) * u) - o.mid;
    const lim = Math.max(0, o.half - inside);
    const c = Math.max(-lim, Math.min(lim, lat)) - lat;
    if (c !== 0) moved = true;
    // Kept in order along the path (slots 1..m; 0 and m + 1 are the ends).
    let k = m + 1;
    while (k > 1 && out.u[k - 1] > u) {
      out.u[k] = out.u[k - 1];
      out.c[k] = out.c[k - 1];
      k--;
    }
    out.u[k] = u;
    out.c[k] = c;
    m++;
  }
  if (!moved) return out;
  out.u[0] = 0;
  out.c[0] = 0;
  out.u[m + 1] = 1;
  out.c[m + 1] = 0;
  out.n = m + 2;
  return out;
}

/**
 * A path from `from` to `to`, lifted in the middle by `lift` and bent sideways through doorways
 * (see Bend), measured by arc length.
 */
export class SpellPath {
  readonly from = new Vector3();
  readonly to = new Vector3();
  lift = 0;
  readonly bend = new Bend();
  /** Total length (m). */
  length = 0;
  /** Arc length at u = k / ARC_SEGMENTS. */
  private readonly acc = new Float64Array(ARC_SEGMENTS + 1);
  private readonly a = new Vector3();
  private readonly b = new Vector3();

  set(from: Vector3, to: Vector3, lift: number, bend: Bend | null = null): this {
    this.from.copy(from);
    this.to.copy(to);
    this.lift = lift;
    if (bend) this.bend.copy(bend);
    else this.bend.n = 0;
    this.acc[0] = 0;
    this.at(0, this.a);
    for (let k = 1; k <= ARC_SEGMENTS; k++) {
      this.at(k / ARC_SEGMENTS, this.b);
      this.acc[k] = this.acc[k - 1] + this.a.distanceTo(this.b);
      this.a.copy(this.b);
    }
    this.length = this.acc[ARC_SEGMENTS];
    return this;
  }

  /** Point at parameter u (0..1). */
  at(u: number, out: Vector3): Vector3 {
    out.lerpVectors(this.from, this.to, u);
    out.y += 4 * u * (1 - u) * this.lift;
    if (this.bend.n) {
      const c = this.bend.at(u);
      if (this.bend.axis === 'x') out.x += c;
      else out.z += c;
    }
    return out;
  }

  /** Parameter u at arc length d (clamped to the path). */
  uAt(d: number): number {
    if (this.length <= 1e-6) return d > 0 ? 1 : 0;
    if (d <= 0) return 0;
    if (d >= this.length) return 1;
    let k = 1;
    while (k < ARC_SEGMENTS && this.acc[k] < d) k++;
    const lo = this.acc[k - 1];
    const span = this.acc[k] - lo;
    return (k - 1 + (span > 1e-9 ? (d - lo) / span : 0)) / ARC_SEGMENTS;
  }

  /** Point at arc length d. */
  pointAt(d: number, out: Vector3): Vector3 {
    return this.at(this.uAt(d), out);
  }

  /** Unit direction of travel at arc length d (straight down the line for a zero-length path). */
  directionAt(d: number, out: Vector3): Vector3 {
    const u = this.uAt(d);
    out.subVectors(this.to, this.from);
    out.y += 4 * (1 - 2 * u) * this.lift;
    if (this.bend.n) {
      const k = this.bend.slope(u);
      if (this.bend.axis === 'x') out.x += k;
      else out.z += k;
    }
    const len = out.length();
    return len > 1e-9 ? out.divideScalar(len) : out.set(0, 0, 1);
  }
}

/** Receives the trail samples a projectile passes. */
export interface TrailSink {
  /** Sample `index` sits `d` metres along the path and is `age` seconds old by now. */
  trail(index: number, d: number, age: number): void;
}

/**
 * One projectile's flight. Its own clock (`elapsed`) moves by the frame's dt; every trail sample
 * passed is handed out with its exact age, so the same samples come out at any frame rate and the
 * flight ends on the frame its time is up.
 */
export class SpellFlight {
  readonly path = new SpellPath();
  flight = 0.05;
  elapsed = 0;
  /** Metres per second along the path. */
  speed = 0;
  /** Index of the next trail sample: sample i sits (i + 1) · spacing along the path. */
  next = 0;
  done = false;

  start(from: Vector3, to: Vector3, flight: number, lift: number, bend: Bend | null = null): this {
    this.path.set(from, to, lift, bend);
    this.flight = flight;
    this.elapsed = 0;
    this.speed = this.path.length / Math.max(flight, 0.001);
    this.next = 0;
    this.done = false;
    return this;
  }

  /** Distance flown. */
  get travelled(): number {
    return this.done || this.elapsed >= this.flight ? this.path.length : Math.min(this.path.length, this.speed * this.elapsed);
  }

  /** Advance by dt, handing every trail sample passed to `sink`. True on the frame the flight ends. */
  step(dt: number, sink: TrailSink): boolean {
    if (this.done) return false;
    this.elapsed += dt;
    const ended = this.elapsed >= this.flight;
    const reach = ended ? this.path.length : Math.min(this.path.length, this.speed * this.elapsed);
    const spacing = SPELL_FX.trail.spacing;
    for (;;) {
      const d = (this.next + 1) * spacing;
      if (d > reach + 1e-9) break;
      const age = this.speed > 0 ? Math.max(0, this.elapsed - d / this.speed) : 0;
      sink.trail(this.next, d, age);
      this.next++;
    }
    if (ended) this.done = true;
    return ended;
  }
}

/** An ally a back-row shot may pass through: where it stands (x, z), its top and half-width (m). */
export interface Column {
  x: number;
  z: number;
  top: number;
  r: number;
}

/**
 * Lift for a back-row shot from `from` to `to` (y += 4u(1-u)·lift). The path (bent through the
 * doorways as `bend` says) is tested against the allies' columns, widened by the clump's radius:
 * where it would pass through one, the arc rises to carry the clump over its top. It is capped:
 * less on short shots, the arc's top under the wall tops, under the top of every doorway on the
 * way (where the path crosses its frame). Where it cannot clear an ally within that, it flies as
 * high as allowed and the ally hides part of it (no drawing over the model).
 */
export function backRowLift(from: Vector3, to: Vector3, allies: readonly Column[] = [], openings: readonly Opening[] = [], bend: Bend | null = null): number {
  const L = SPELL_FX.lift;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const flat2 = dx * dx + dz * dz;
  if (flat2 < 1e-8) return 0;
  const reach = SPELL_FX.head.radius;
  let want = 0;
  for (const a of allies) {
    const ax = a.x - from.x;
    const az = a.z - from.z;
    const u = (ax * dx + az * dz) / flat2;
    if (u <= 0 || u >= 1) continue;
    // Where the path passes it, sideways correction included.
    const c = bend ? bend.at(u) : 0;
    const px = dx * u + (bend?.axis === 'x' ? c : 0);
    const pz = dz * u + (bend?.axis === 'z' ? c : 0);
    if (Math.hypot(ax - px, az - pz) >= a.r + reach) continue;
    const base = from.y + (to.y - from.y) * u;
    want = Math.max(want, (a.top + L.clear - base) / (4 * u * (1 - u)));
  }
  if (want <= 0) return 0;
  const len = Math.hypot(Math.sqrt(flat2), to.y - from.y);
  let lift = Math.min(want, L.back * Math.min(1, Math.max(L.short, len / L.full)), L.maxY - (from.y + to.y) / 2);
  for (const o of openings) {
    const u = crossing(from, to, o);
    if (Number.isNaN(u)) continue;
    lift = Math.min(lift, (o.top - L.inside - (from.y + (to.y - from.y) * u)) / (4 * u * (1 - u)));
  }
  return Math.max(0, lift);
}

/**
 * Head layout of a projectile: for each square, an offset in the unit ball (x, y, z), its side
 * (m), and three wobble phases and a speed. White squares sit inside, the coloured shell around.
 */
export const HEAD_STRIDE = 8;
export function headLayout(seed: number, white: number, colored: number, out: Float32Array): void {
  const H = SPELL_FX.head;
  for (let j = 0; j < white + colored; j++) {
    const hot = j < white;
    // A point in the ball: direction from three normals-ish, radius by the cube root.
    const u = vrand(seed, j, 1) * 2 - 1;
    const a = vrand(seed, j, 2) * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const r = hot ? 0.15 + 0.6 * Math.cbrt(vrand(seed, j, 3)) : 0.55 + 0.45 * vrand(seed, j, 3);
    const o = j * HEAD_STRIDE;
    out[o] = s * Math.cos(a) * r;
    out[o + 1] = u * r;
    out[o + 2] = s * Math.sin(a) * r;
    const side = H.side[0] + (H.side[1] - H.side[0]) * vrand(seed, j, 4);
    out[o + 3] = hot ? side * 0.85 : side;
    out[o + 4] = vrand(seed, j, 5) * Math.PI * 2;
    out[o + 5] = vrand(seed, j, 6) * Math.PI * 2;
    out[o + 6] = vrand(seed, j, 7) * Math.PI * 2;
    out[o + 7] = H.wobbleSpeed[0] + (H.wobbleSpeed[1] - H.wobbleSpeed[0]) * vrand(seed, j, 8);
  }
}

/** Is a grid cell open to light (a floor without a closed door or a hidden wall)? */
export type OpenFn = (x: number, y: number) => boolean;

/** Window of cells (around the light's cell) a light can reach: ±2 cells for a 3.4 m light. */
const REACH_R = 2;
const REACH_W = REACH_R * 2 + 1;

/**
 * How far (metres, measured flat) a light at (px, pz) may shine before it would reach a cell it
 * cannot see — the next corridor through a shared wall, the room behind a closed door. Point
 * lights cast no shadows here, so their range is cut short instead. `home` is the cell to look
 * from when the light sits inside a wall (a staff tip against the stone).
 */
export class LightReach {
  /** Openness of the cells in the window: -1 not asked yet, 0 closed, 1 open. */
  private readonly cache = new Int8Array(REACH_W * REACH_W);
  private ox = 0;
  private oy = 0;
  private open: OpenFn = () => true;

  measure(px: number, pz: number, homeX: number, homeY: number, open: OpenFn, max: number): number {
    this.open = open;
    let cx = Math.floor(px / C);
    let cy = Math.floor(pz / C);
    this.ox = cx - REACH_R;
    this.oy = cy - REACH_R;
    this.cache.fill(-1);
    if (!this.isOpen(cx, cy)) {
      // Inside the stone: look from the home cell (if it is close), else give no light at all.
      if (Math.abs(homeX - cx) > 1 || Math.abs(homeY - cy) > 1 || !open(homeX, homeY)) return 0;
      cx = homeX;
      cy = homeY;
    }
    let best = max;
    for (let qy = cy - REACH_R; qy <= cy + REACH_R; qy++) {
      for (let qx = cx - REACH_R; qx <= cx + REACH_R; qx++) {
        if (qx === cx && qy === cy) continue;
        if (!this.isOpen(qx, qy)) continue;
        const dx = Math.max(qx * C - px, 0, px - (qx + 1) * C);
        const dz = Math.max(qy * C - pz, 0, pz - (qy + 1) * C);
        const d = Math.hypot(dx, dz);
        if (d >= best) continue;
        if (this.sees(px, pz, cx, cy, qx, qy)) continue;
        best = d;
      }
    }
    return best;
  }

  private isOpen(x: number, y: number): boolean {
    const ix = x - this.ox;
    const iy = y - this.oy;
    if (ix < 0 || iy < 0 || ix >= REACH_W || iy >= REACH_W) return this.open(x, y);
    const k = iy * REACH_W + ix;
    let v = this.cache[k];
    if (v < 0) v = this.cache[k] = this.open(x, y) ? 1 : 0;
    return v === 1;
  }

  /** Does any of five points of cell q (its middle and four inner corners) have a clear ray from p? */
  private sees(px: number, pz: number, cx: number, cy: number, qx: number, qy: number): boolean {
    for (let s = 0; s < 5; s++) {
      const fx = s === 0 ? 0.5 : s === 1 || s === 3 ? 0.15 : 0.85;
      const fz = s === 0 ? 0.5 : s === 1 || s === 2 ? 0.15 : 0.85;
      if (this.ray(px, pz, cx, cy, (qx + fx) * C, (qy + fz) * C, qx, qy)) return true;
    }
    return false;
  }

  /**
   * Walk the cells a flat ray from (px, pz) to (tx, tz) crosses (from cell c to cell q): every cell
   * between must be open. Passing exactly through a corner needs one of the two side cells open.
   */
  private ray(px: number, pz: number, cx: number, cy: number, tx: number, tz: number, qx: number, qy: number): boolean {
    const dx = tx - px;
    const dz = tz - pz;
    const stepX = dx > 0 ? 1 : -1;
    const stepY = dz > 0 ? 1 : -1;
    const invX = Math.abs(dx) > 1e-9 ? 1 / Math.abs(dx) : Infinity;
    const invZ = Math.abs(dz) > 1e-9 ? 1 / Math.abs(dz) : Infinity;
    // Start from the light's own cell (its position may lie a hair outside it when it was moved home).
    const sx = Math.min(Math.max(px, cx * C), (cx + 1) * C);
    const sz = Math.min(Math.max(pz, cy * C), (cy + 1) * C);
    let tMaxX = invX === Infinity ? Infinity : (stepX > 0 ? (cx + 1) * C - sx : sx - cx * C) * invX;
    let tMaxZ = invZ === Infinity ? Infinity : (stepY > 0 ? (cy + 1) * C - sz : sz - cy * C) * invZ;
    const tDX = C * invX;
    const tDZ = C * invZ;
    let x = cx;
    let y = cy;
    for (let guard = 0; guard < 16; guard++) {
      if (x === qx && y === qy) return true;
      if (Math.abs(tMaxX - tMaxZ) < 1e-6) {
        // Through a corner: blocked only if both side cells are closed.
        if (!this.isOpen(x + stepX, y) && !this.isOpen(x, y + stepY)) return false;
        x += stepX;
        y += stepY;
        tMaxX += tDX;
        tMaxZ += tDZ;
      } else if (tMaxX < tMaxZ) {
        x += stepX;
        tMaxX += tDX;
      } else {
        y += stepY;
        tMaxZ += tDZ;
      }
      if (x === qx && y === qy) return true;
      if (tMaxX > 1 + 1e-6 && tMaxZ > 1 + 1e-6 && (x !== qx || y !== qy)) {
        // Ran past the target point without entering q (the point sits on q's border).
        return this.isOpen(x, y);
      }
      if (!this.isOpen(x, y)) return false;
    }
    return false;
  }
}
