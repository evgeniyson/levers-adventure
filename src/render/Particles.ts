import {
  AdditiveBlending,
  type Blending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DataTexture,
  Group,
  Mesh,
  NearestFilter,
  NormalBlending,
  type Object3D,
  type PerspectiveCamera,
  PointLight,
  Points,
  ShaderMaterial,
  type Texture,
  Vector3,
} from 'three';
import { dirDx, dirDy, type Dir } from '../core/grid';
import type { Element } from '../game/items';
import { CELL } from '../game/PartyMover';
import type { FxKind, ShotKind } from '../game/World';
import { voxelGeometry, voxelMat } from './decorModels';
import {
  Bend,
  backRowLift,
  type Column,
  HEAD_MAX,
  HEAD_STRIDE,
  headLayout,
  LightReach,
  type OpenFn,
  type Opening,
  SPELL_FX,
  SPELL_PROFILES,
  SpellFlight,
  type SpellProfile,
  spellColor,
  type TrailSink,
  threadOpenings,
  trailLife,
  vrand,
} from './spellFx';
import { PARTY_LIGHT } from './View';

/**
 * Particle effects: sparks and blood on hits, projectiles with trails, bursts, death smoke,
 * status auras (burning, poisoned, chilled), sparkles for potions, level-ups and chests, chips
 * when searching and gathering, dust when walls move, glowing workstations and drifting motes.
 *
 * Four pooled point clouds (one draw call each): additive light, soft smoke, square chips and
 * additive squares (the pixel clumps and trails of spells, see spellFx). Spells also carry one
 * or two point lights of their own, always in the scene, dark while no spell flies.
 */

const ELEMENT_COLOR: Readonly<Record<Element, number>> = {
  fire: 0xff7a24,
  frost: 0x8fd8ff,
  shock: 0xfff27a,
  poison: 0x6fe04a,
  holy: 0xffe6a0,
  arcane: 0xb47aff,
};

/** What a monster bleeds. */
const BLOOD: Readonly<Record<string, number>> = {
  rat: 0x6a0d0a,
  slime: 0x4f7a1c,
  cultist: 0x6a0d0a,
  zombie: 0x3a4a18,
  skeleton: 0xd8cfb4,
  troll: 0x4a1a0a,
  spider: 0x7ab0c0,
  succubus: 0x5a0a3a,
};

/** Debris when a container is searched or a resource gathered. */
const CHIPS: Readonly<Record<string, readonly number[]>> = {
  barrel: [0x6e4627, 0x8c5c34, 0x4a2e18],
  crate: [0x8c5c34, 0x6e4627, 0xb07a44],
  sack: [0x8c7550, 0xc9b27a, 0x6b5a3c],
  urn: [0x9a5a34, 0x6e3c22, 0x6a665e],
  coffin: [0x4a2e18, 0x2e1c10, 0xd8cfb4],
  bookshelf: [0xd9cfa8, 0xe8e0c0, 0x8c5c34],
  iron_vein: [0x7a5a48, 0x5d5850, 0x9aa0a8],
  coal_vein: [0x1a1a1c, 0x2e2e30, 0x5d5850],
  silver_vein: [0xd0d6e0, 0x9aa0a8, 0x5d5850],
  deep_vein: [0x3050a0, 0x4070d0, 0x2a2a30],
  sulfur_vein: [0xe0c840, 0xb0a030, 0x5d5850],
  crystal: [0x9070ff, 0xc0a8ff, 0x6050c0],
  mushrooms: [0x8a6a4a, 0xc0a080, 0x5a4030],
  glowcaps: [0x40e0d0, 0x2a8a80, 0x80fff0],
  herbs: [0x4a8a2a, 0x6aa83a, 0x2e5a1a],
  bones: [0xd8cfb4, 0xa89c80, 0xe8e0c8],
  webs: [0xe0e0d8, 0xc9c7bd, 0xffffff],
};

/** Things that sparkle when broken open. */
const GLITTER: Readonly<Record<string, number>> = { crystal: 0xb090ff, glowcaps: 0x60fff0, deep_vein: 0x60a0ff, silver_vein: 0xffffff, urn: 0xffd070, coffin: 0xa0ff90 };

/** Workstation ambience: what rises from it. */
export type StationFx = 'forge' | 'alchemy' | 'altar';

interface PoolSpec {
  blending: Blending;
  map: Texture;
  capacity: number;
  /** Alpha cut for hard-edged chips. */
  cut: number;
  /** Scales every particle of the pool: what reads at the game's low resolution. */
  sizeMul: number;
  /** Scales opacity (smoke needs more to show against dark stone). */
  alphaMul: number;
  /** Slots at the start kept apart for particles placed every frame by hand (spell heads, halos). */
  fixed?: number;
}

interface SpawnOptions {
  grav?: number;
  drag?: number;
  grow?: number;
  alpha?: number;
  fadeIn?: number;
  /** Seconds of its life already gone (a trail square laid down part-way through the frame). */
  age?: number;
  /** 1: part of the dev test effect, which ages on its own clock (and can be frozen). */
  group?: number;
}

/** A pooled point cloud with simple physics per particle. */
class Pool {
  readonly points: Points;
  private readonly geo = new BufferGeometry();
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly max: Float32Array;
  /** Per particle: gravity, drag, growth, start alpha, start size, fade-in share. */
  private readonly phys: Float32Array;
  private readonly group: Uint8Array;
  /** Reserved slots [0, fixed): never spawned into, set with place(). */
  readonly fixed: number;
  private next: number;
  /** Ring particles alive (after the last update, plus those spawned since). */
  private count = 0;
  /** A reserved slot changed since the last upload. */
  private dirty = false;
  readonly material: ShaderMaterial;

  constructor(private readonly spec: PoolSpec) {
    const n = spec.capacity;
    this.fixed = spec.fixed ?? 0;
    this.next = this.fixed;
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n).fill(1);
    this.phys = new Float32Array(n * 6);
    this.group = new Uint8Array(n);
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3));
    this.geo.setAttribute('aColor', new BufferAttribute(this.col, 3));
    this.geo.setAttribute('aSize', new BufferAttribute(this.size, 1));
    this.geo.setAttribute('aAlpha', new BufferAttribute(this.alpha, 1));
    this.material = new ShaderMaterial({
      uniforms: {
        uMap: { value: spec.map },
        uScale: { value: 300 },
        uFog: { value: new Vector3(8.5, 22, 0) },
        uCut: { value: spec.cut },
        uSizeMul: { value: spec.sizeMul },
        uAlphaMul: { value: spec.alphaMul },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        uniform vec3 uFog;
        uniform float uSizeMul;
        uniform float uAlphaMul;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float depth = -mv.z;
          vColor = aColor;
          vAlpha = min(1.0, aAlpha * uAlphaMul) * (1.0 - smoothstep(uFog.x, uFog.y, depth));
          gl_PointSize = aAlpha > 0.0 ? max(1.0, aSize * uSizeMul * uScale / max(depth, 0.1)) : 0.0;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform float uCut;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 t = texture2D(uMap, gl_PointCoord);
          float a = t.a * vAlpha;
          if (a < 0.003 || vAlpha < 0.003) discard;
          if (uCut > 0.0 && t.a < uCut) discard;
          gl_FragColor = vec4(vColor * t.rgb, uCut > 0.0 ? vAlpha : a);
          #include <colorspace_fragment>
        }`,
      blending: spec.blending,
      transparent: true,
      depthWrite: false,
    });
    this.points = new Points(this.geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = spec.blending === AdditiveBlending ? 3 : 2;
  }

  /** Share of the ring in use: decorative extras are dropped first as it fills up. */
  get load(): number {
    return this.count / (this.spec.capacity - this.fixed);
  }

  /** Particles alive in the ring (for the debug overlay and benchmarks). */
  get active(): number {
    return this.count;
  }

  /**
   * A new particle. When the ring is full it takes the oldest one's place. A particle `age`
   * seconds into its life is placed by the caller where it would be by then (minus this frame's
   * step, which update() still adds) and skipped if that life is already over.
   */
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: Color, size: number, life: number, o: SpawnOptions = {}): void {
    const left = life - (o.age ?? 0);
    if (left <= 0) return;
    const i = this.next;
    this.next = i + 1 < this.spec.capacity ? i + 1 : this.fixed;
    if (this.life[i] <= 0) this.count++;
    const k = i * 3;
    this.pos[k] = x;
    this.pos[k + 1] = y;
    this.pos[k + 2] = z;
    this.vel[k] = vx;
    this.vel[k + 1] = vy;
    this.vel[k + 2] = vz;
    this.col[k] = color.r;
    this.col[k + 1] = color.g;
    this.col[k + 2] = color.b;
    this.life[i] = left;
    this.max[i] = life;
    this.group[i] = o.group ?? 0;
    const p = i * 6;
    this.phys[p] = o.grav ?? 0;
    this.phys[p + 1] = o.drag ?? 0;
    this.phys[p + 2] = o.grow ?? 0;
    this.phys[p + 3] = o.alpha ?? 1;
    this.phys[p + 4] = size;
    this.phys[p + 5] = o.fadeIn ?? 0.1;
    this.size[i] = size;
    this.alpha[i] = 0;
  }

  /** Put reserved slot `i` at (x, y, z) for this frame (alpha 0 hides it). */
  place(i: number, x: number, y: number, z: number, color: Color, size: number, alpha: number): void {
    const k = i * 3;
    this.pos[k] = x;
    this.pos[k + 1] = y;
    this.pos[k + 2] = z;
    this.col[k] = color.r;
    this.col[k + 1] = color.g;
    this.col[k + 2] = color.b;
    this.size[i] = size;
    this.alpha[i] = alpha;
    this.dirty = true;
  }

  hide(i: number): void {
    if (this.alpha[i] === 0) return;
    this.alpha[i] = 0;
    this.dirty = true;
  }

  /** Drop every particle (a new floor) and hide the reserved slots. */
  clear(): void {
    this.life.fill(0);
    this.alpha.fill(0);
    this.count = 0;
    this.next = this.fixed;
    this.dirty = true;
  }

  /** Age and move the ring's particles; those of the dev test effect move by `testDt` instead. */
  update(dt: number, testDt = dt): void {
    if (!this.count && !this.dirty) return;
    this.dirty = false;
    let alive = 0;
    const n = this.spec.capacity;
    for (let i = this.fixed; i < n; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      alive++;
      const step = this.group[i] === 1 ? testDt : dt;
      if (step <= 0) continue;
      this.life[i] -= step;
      const k = i * 3;
      const p = i * 6;
      const drag = Math.max(0, 1 - this.phys[p + 1] * step);
      this.vel[k] *= drag;
      this.vel[k + 1] = this.vel[k + 1] * drag - this.phys[p] * step;
      this.vel[k + 2] *= drag;
      this.pos[k] += this.vel[k] * step;
      this.pos[k + 1] += this.vel[k + 1] * step;
      this.pos[k + 2] += this.vel[k + 2] * step;
      // Settle on the floor rather than sink through it.
      if (this.pos[k + 1] < 0.02) {
        this.pos[k + 1] = 0.02;
        this.vel[k + 1] = Math.abs(this.vel[k + 1]) * 0.25;
        this.vel[k] *= 0.6;
        this.vel[k + 2] *= 0.6;
      }
      const t = 1 - Math.max(0, this.life[i]) / this.max[i];
      const fadeIn = this.phys[p + 5];
      const a = t < fadeIn ? t / fadeIn : 1 - (t - fadeIn) / (1 - fadeIn);
      this.alpha[i] = this.life[i] > 0 ? this.phys[p + 3] * Math.max(0, a) : 0;
      this.size[i] = this.phys[p + 4] * (1 + this.phys[p + 2] * t);
    }
    this.count = alive;
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha']) this.geo.getAttribute(name).needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.material.dispose();
  }
}

/**
 * The spell squares' texture: solid, sampled without smoothing or mipmaps, so a square two
 * pixels across keeps its full colour and hard edges (the chips' texture greys out that small).
 */
function solidTexture(): DataTexture {
  const t = new DataTexture(new Uint8Array(16).fill(255), 2, 2);
  t.magFilter = NearestFilter;
  t.minFilter = NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

function squareTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(1, 1, 6, 6);
  return new CanvasTexture(c);
}

/** A hot point: a solid core with a short halo, so small sparks still read as light. */
function sparkTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.5)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.14)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  return new CanvasTexture(c);
}

function smokeTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  return new CanvasTexture(c);
}

interface Shot {
  kind: ShotKind;
  from: Vector3;
  to: Vector3;
  t: number;
  flight: number;
  color: Color;
  /** What flies: a pooled voxel shape, or the thrown item's own model (removed on landing). */
  mesh: Object3D | null;
  model: boolean;
  arc: number;
}

/** A delayed effect (it waits for a projectile to land). */
interface Pending {
  at: number;
  run: () => void;
}

/** How a spell flies (all optional: a plain shot goes straight at `to` and lands). */
export interface SpellOptions {
  /** The blow missed: fly past the body and fizzle out, no flash. */
  miss?: boolean;
  /** Allies a back-row shot must clear (the front row): the path arcs over them (see backRowLift). */
  allies?: readonly Column[];
  /** Doorways on the line of fire: the path bends through them and arcs under their tops. */
  openings?: readonly Opening[];
  /** An arc of exactly this much instead (metres at the middle of the path; dev test shots). */
  lift?: number;
  /** Cell the caster stands in: the light looks from there while the shot starts inside stone. */
  home?: { x: number; y: number };
  /** A colour instead of the element's (the demo's pink). */
  color?: number;
  /** Dev test effect: runs on its own clock, which can be stopped (see freezeTest). */
  test?: boolean;
  /** Called when the flight ends: dev test shots stand in for the game's hit event with it. */
  onEnd?: (at: Vector3) => void;
}

/** A spell in flight. The objects and their slots are kept and reused (SPELL_FX.maxSpells). */
interface Spell {
  /** Index of its reserved slots: head squares and halo. */
  readonly slot: number;
  live: boolean;
  readonly flight: SpellFlight;
  seed: number;
  readonly color: Color;
  readonly dark: Color;
  /** Squares in the head: white ones first, then coloured. */
  white: number;
  heads: number;
  readonly layout: Float32Array;
  /** Where the head is now and where it is heading. */
  readonly head: Vector3;
  readonly dir: Vector3;
  trailLife: number;
  /** Next trail sample that drops a dark chip. */
  nextChip: number;
  miss: boolean;
  test: boolean;
  /** Test clock at launch (dev freeze points are measured from it). */
  testBorn: number;
  readonly home: { x: number; y: number };
  light: SpellLight | null;
  /** Launch order: when all are flying, a new one takes over the oldest. */
  born: number;
  onEnd: ((at: Vector3) => void) | null;
}

/** One of the spells' own point lights. */
interface SpellLight {
  readonly light: PointLight;
  owner: Spell | null;
  /** Following its spell, flaring at the impact, or going out (a miss, a cancelled shot). */
  state: 'idle' | 'follow' | 'flash' | 'fade';
  t: number;
  /** Intensity when a fade began, and how long the fade takes. */
  from: number;
  span: number;
  /** Runs on the dev test clock. */
  test: boolean;
  /** Allowed range (smoothed: it shrinks at once, grows back gently). */
  reach: number;
  readonly home: { x: number; y: number };
}

const tmp = new Vector3();
const tmpColor = new Color();
const tmpA = new Vector3();
/** Shared empty list (no allies, no doorways). */
const NONE: readonly never[] = [];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const spread = (r: number) => (Math.random() - 0.5) * 2 * r;

/** Centre of a grid cell at height `y`. */
export function cellPoint(x: number, y: number, h: number, out = new Vector3()): Vector3 {
  return out.set((x + 0.5) * CELL, h, (y + 0.5) * CELL);
}

/** The light pool's size multiplier (halo sizes are given as seen). */
const LIGHT_SIZE_MUL = 2;
/** Additive spell squares: a borderless texture, so a size is the square's side as seen. */
const GLOW_SIZE_MUL = 1;
/**
 * Dark spell chips go to the chip pool, which draws everything 1.8× and whose square texture
 * fills 6 of its 8 pixels: this turns a side as seen into the size to spawn with.
 */
const CHIP_SIZE = 1 / (1.8 * 0.75);

export class Particles {
  readonly group = new Group();
  private readonly light: Pool;
  private readonly smoke: Pool;
  private readonly chips: Pool;
  /** Additive pixel squares: spell heads (reserved slots) and their trails. */
  private readonly glow: Pool;
  private readonly pools: Pool[];
  private readonly shots: Shot[] = [];
  private readonly pending: Pending[] = [];
  private readonly ownTextures: Texture[] = [];
  private readonly shotMeshes = new Map<ShotKind, Mesh[]>();
  private time = 0;
  /** Workstations and their ambience. */
  private stations: { pos: Vector3; kind: StationFx }[] = [];
  /** Torch flames that throw the odd ember. */
  private flames: Vector3[] = [];
  private moteAcc = 0;
  private ambientAcc = 0;

  // ------------------------------------------------------------------ spells
  private readonly spells: Spell[] = [];
  private readonly spellLights: SpellLight[] = [];
  private readonly profile: (typeof SPELL_PROFILES)[SpellProfile];
  /** Which cells light can see (walls, closed doors); set per floor. */
  private open: OpenFn | null = null;
  private readonly reach = new LightReach();
  private readonly white = new Color(SPELL_FX.white);
  private readonly lightBase = SPELL_FX.light.share * PARTY_LIGHT;
  private launches = 0;
  /** Base of the visual seeds (the dev mode can set it for repeatable pictures). */
  seed = 0x5eed;
  /** The dev test effect's own clock and where it stops (null: it runs). */
  private testTime = 0;
  private testStop: number | null = null;
  private testStep = 0;
  /** Trail samples go to the spell being stepped (no closure per frame). */
  private stepping: Spell | null = null;
  private stepDt = 0;
  private readonly sink: TrailSink = { trail: (i, d, age) => this.trailSample(i, d, age) };
  /** Scratch for planning a path's way through doorways (copied into the flight). */
  private readonly bend = new Bend();

  constructor(profile: SpellProfile = 'normal') {
    const square = squareTexture();
    const soft = smokeTexture();
    const spark = sparkTexture();
    const solid = solidTexture();
    this.ownTextures.push(square, soft, spark, solid);
    this.profile = SPELL_PROFILES[profile];
    const maxSpells = SPELL_FX.maxSpells;
    // Sizes below are in metres as a person would judge them; the multipliers make them read
    // on a 360-pixel-high picture, where a 6 cm chip would otherwise be a single pixel.
    this.light = new Pool({ blending: AdditiveBlending, map: spark, capacity: 1400 + maxSpells, cut: 0, sizeMul: LIGHT_SIZE_MUL, alphaMul: 1, fixed: maxSpells });
    this.smoke = new Pool({ blending: NormalBlending, map: soft, capacity: 500, cut: 0, sizeMul: 1.15, alphaMul: 1.5 });
    this.chips = new Pool({ blending: NormalBlending, map: square, capacity: 700, cut: 0.5, sizeMul: 1.8, alphaMul: 1 });
    this.glow = new Pool({
      blending: AdditiveBlending,
      map: solid,
      capacity: maxSpells * HEAD_MAX + 640,
      cut: 0,
      sizeMul: GLOW_SIZE_MUL,
      alphaMul: 1,
      fixed: maxSpells * HEAD_MAX,
    });
    this.pools = [this.light, this.smoke, this.chips, this.glow];
    this.group.add(this.smoke.points, this.chips.points, this.light.points, this.glow.points);
    this.group.name = 'particles';
    for (let i = 0; i < maxSpells; i++) {
      this.spells.push({
        slot: i,
        live: false,
        flight: new SpellFlight(),
        seed: 0,
        color: new Color(),
        dark: new Color(),
        white: 0,
        heads: 0,
        layout: new Float32Array(HEAD_MAX * HEAD_STRIDE),
        head: new Vector3(),
        dir: new Vector3(),
        trailLife: 0.1,
        nextChip: 0,
        miss: false,
        test: false,
        testBorn: 0,
        home: { x: 0, y: 0 },
        light: null,
        born: 0,
        onEnd: null,
      });
    }
    // Always in the scene (a fixed light count: no shader rebuilds), dark until a spell flies.
    for (let i = 0; i < this.profile.lights; i++) {
      const light = new PointLight(0xffffff, 0, SPELL_FX.light.distance, SPELL_FX.light.decay);
      light.name = `spell-light-${i}`;
      this.group.add(light);
      this.spellLights.push({ light, owner: null, state: 'idle', t: 0, from: 0, span: 1, test: false, reach: SPELL_FX.light.distance, home: { x: 0, y: 0 } });
    }
  }

  /**
   * Per floor: where the workstations and torches are, and which cells light passes (to keep
   * the spells' lights out of rooms they cannot see). Everything still flying or waiting from
   * the floor before is dropped: shots, delayed effects, particles, lights.
   */
  setScene(stations: { pos: Vector3; kind: StationFx }[], flames: Vector3[], open: OpenFn | null = null): void {
    this.stations = stations;
    this.flames = flames;
    this.open = open;
    for (const s of this.shots) if (s.model) s.mesh?.removeFromParent();
    this.shots.length = 0;
    this.pending.length = 0;
    for (const list of this.shotMeshes.values()) for (const m of list) m.visible = false;
    for (const sp of this.spells) if (sp.live) this.dropSpell(sp);
    for (const l of this.spellLights) this.releaseLight(l);
    for (const pool of this.pools) pool.clear();
    this.testStop = null;
  }

  /** Particles alive, reserved slots lit, spell lights on: for the debug overlay and benchmarks. */
  stats(): { particles: number; heads: number; lights: number; spells: number } {
    return {
      particles: this.light.active + this.smoke.active + this.chips.active + this.glow.active,
      heads: this.spells.reduce((n, s) => n + (s.live ? s.heads + 1 : 0), 0),
      lights: this.spellLights.filter((l) => l.light.intensity > 0).length,
      spells: this.spells.filter((s) => s.live).length,
    };
  }

  /** Run `fn` after `delay` seconds (0: now). */
  later(delay: number | undefined, fn: () => void): void {
    if (!delay || delay <= 0) fn();
    else this.pending.push({ at: this.time + delay, run: fn });
  }

  // --------------------------------------------------------------- primitives

  private sparks(at: Vector3, color: number, n: number, speed: number, o: { up?: number; size?: number; life?: number; grav?: number } = {}): void {
    const c = tmpColor.setHex(color);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const e = rnd(-0.3, 1);
      const s = speed * rnd(0.4, 1);
      this.light.spawn(
        at.x + spread(0.08),
        at.y + spread(0.08),
        at.z + spread(0.08),
        Math.cos(a) * s * Math.cos(e),
        Math.sin(e) * s + (o.up ?? 0),
        Math.sin(a) * s * Math.cos(e),
        c,
        (o.size ?? 0.09) * rnd(0.7, 1.3),
        (o.life ?? 0.45) * rnd(0.6, 1.2),
        { grav: o.grav ?? 6, drag: 2.5, grow: -0.6, fadeIn: 0.02 },
      );
    }
  }

  private debris(at: Vector3, colors: readonly number[], n: number, speed: number, o: { up?: number; size?: number; life?: number; r?: number } = {}): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * rnd(0.3, 1);
      this.chips.spawn(
        at.x + spread(o.r ?? 0.15),
        at.y + spread(o.r ?? 0.15),
        at.z + spread(o.r ?? 0.15),
        Math.cos(a) * s,
        rnd(0.5, 1) * (o.up ?? 2.2),
        Math.sin(a) * s,
        tmpColor.setHex(colors[i % colors.length]),
        (o.size ?? 0.07) * rnd(0.7, 1.3),
        (o.life ?? 0.9) * rnd(0.7, 1.2),
        { grav: 9, drag: 0.8, fadeIn: 0.02 },
      );
    }
  }

  private puff(at: Vector3, color: number, n: number, o: { r?: number; size?: number; life?: number; rise?: number; alpha?: number; speed?: number } = {}): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = (o.speed ?? 0.5) * rnd(0.3, 1);
      this.smoke.spawn(
        at.x + spread(o.r ?? 0.3),
        at.y + spread((o.r ?? 0.3) * 0.6),
        at.z + spread(o.r ?? 0.3),
        Math.cos(a) * s,
        (o.rise ?? 0.35) * rnd(0.5, 1.2),
        Math.sin(a) * s,
        tmpColor.setHex(color),
        (o.size ?? 0.5) * rnd(0.7, 1.3),
        (o.life ?? 1.2) * rnd(0.7, 1.2),
        { drag: 1.6, grow: 1.4, alpha: o.alpha ?? 0.55, fadeIn: 0.15 },
      );
    }
  }

  /** Motes rising around a point (healing, level-up, workstation magic). */
  private rise(at: Vector3, color: number, n: number, o: { r?: number; speed?: number; size?: number; life?: number; alpha?: number } = {}): void {
    const c = tmpColor.setHex(color);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = (o.r ?? 0.35) * Math.sqrt(Math.random());
      this.light.spawn(
        at.x + Math.cos(a) * r,
        at.y + spread(0.15),
        at.z + Math.sin(a) * r,
        spread(0.08),
        (o.speed ?? 1.2) * rnd(0.5, 1.2),
        spread(0.08),
        c,
        (o.size ?? 0.08) * rnd(0.7, 1.3),
        (o.life ?? 1.1) * rnd(0.7, 1.2),
        { drag: 0.6, grow: -0.4, alpha: o.alpha ?? 1, fadeIn: 0.2 },
      );
    }
  }

  // ------------------------------------------------------------------ effects

  /** A blow landed on (or missed) a monster at `at` (its chest). */
  hit(at: Vector3, amount: number, kind: string, element: Element | null | undefined, cause?: string): void {
    if (amount <= 0) {
      this.puff(at.clone().setY(0.3), 0x5a5550, 4, { r: 0.25, size: 0.3, life: 0.7, alpha: 0.4 });
      return;
    }
    if (cause === 'burn') {
      this.sparks(at, ELEMENT_COLOR.fire, 8, 1.2, { up: 1.5, grav: -1, life: 0.6 });
      return;
    }
    if (cause === 'poison') {
      this.rise(at, ELEMENT_COLOR.poison, 8, { r: 0.3, speed: 0.8, size: 0.1 });
      return;
    }
    const strong = Math.min(1, amount / 12);
    if (element) this.sparks(at, ELEMENT_COLOR[element], 10 + Math.round(strong * 10), 3.2, { size: 0.11 });
    else this.sparks(at, 0xffe0a0, 6 + Math.round(strong * 8), 3.6, { size: 0.07, life: 0.3 });
    this.debris(at, [BLOOD[kind] ?? 0x6a0d0a], 4 + Math.round(strong * 8), 1.6, { up: 1.6, size: 0.06, life: 0.8, r: 0.12 });
    if (element === 'frost') this.puff(at, 0xcfefff, 3, { r: 0.2, size: 0.4, life: 0.8, alpha: 0.35 });
    if (element === 'fire') this.puff(at, 0x2a2420, 2, { r: 0.2, size: 0.4, life: 1, alpha: 0.4, rise: 0.8 });
  }

  /** A hero took a blow: a few drops at the hero's chest. */
  heroHurt(at: Vector3): void {
    this.debris(at, [0x7a0c0a, 0x5a0806], 6, 1.2, { up: 1.2, size: 0.05, life: 0.7, r: 0.1 });
  }

  /** A potion drunk, a meal eaten. */
  drink(at: Vector3, heal: boolean, mana: boolean, perm: boolean): void {
    if (heal) this.rise(at, 0xff5a6a, 14, { r: 0.35 });
    if (mana) this.rise(at, 0x5aa0ff, 14, { r: 0.35 });
    if (perm) this.rise(at, 0xffd860, 20, { r: 0.4, speed: 1.6 });
    if (!heal && !mana && !perm) this.rise(at, 0xffffff, 6, { r: 0.3 });
  }

  /** A hero reached a new level: a golden column. */
  levelUp(at: Vector3): void {
    const c = tmpColor.setHex(0xffd36a);
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 6;
      const r = 0.32 + spread(0.05);
      this.light.spawn(at.x + Math.cos(a) * r, 0.05 + i * 0.012, at.z + Math.sin(a) * r, -Math.sin(a) * 0.4, rnd(1.4, 2.4), Math.cos(a) * 0.4, c, rnd(0.07, 0.12), rnd(1, 1.5), {
        drag: 0.5,
        grow: -0.5,
        fadeIn: 0.1,
      });
    }
    this.rise(at.clone().setY(0.2), 0xfff0c0, 14, { r: 0.45, speed: 2.2, life: 0.9 });
  }

  /** Something was made (at a workstation or in the field). */
  crafted(at: Vector3, station: StationFx | null): void {
    if (station === 'forge') {
      this.sparks(at, 0xffa040, 26, 3.4, { up: 1, size: 0.08, life: 0.6 });
      this.puff(at, 0x3a3430, 4, { r: 0.2, size: 0.5, rise: 0.8, alpha: 0.4 });
    } else if (station === 'alchemy') {
      this.rise(at, 0x7aff7a, 18, { r: 0.3, speed: 1.4 });
      this.puff(at, 0x9ad89a, 5, { r: 0.25, size: 0.45, rise: 0.6, alpha: 0.35 });
    } else if (station === 'altar') {
      this.rise(at, 0xc08aff, 24, { r: 0.5, speed: 1.6, size: 0.1 });
      this.sparks(at, 0xe0c8ff, 10, 2, { up: 1, size: 0.08 });
    } else {
      this.rise(at, 0xfff0c0, 12, { r: 0.4, speed: 1.0 });
    }
  }

  /** A world effect at a cell (see FxKind). */
  fx(kind: FxKind, x: number, y: number, o: { element?: Element | null; what?: string; side?: Dir } = {}): void {
    const at = cellPoint(x, y, 0.6);
    switch (kind) {
      case 'burst': {
        const col = o.element ? ELEMENT_COLOR[o.element] : 0xff8a30;
        this.sparks(at, col, 44, 5, { size: 0.14, life: 0.55, up: 0.5 });
        this.sparks(at, 0xfff0c0, 12, 2.5, { size: 0.2, life: 0.3, grav: 0 });
        this.puff(at, 0x2a2622, 10, { r: 0.6, size: 0.8, life: 1.4, rise: 0.6, speed: 1.6, alpha: 0.5 });
        for (const d of [0, 1, 2, 3] as Dir[]) {
          tmp.set(at.x + dirDx(d) * CELL, at.y, at.z + dirDy(d) * CELL);
          this.sparks(tmp, col, 10, 2.5, { size: 0.12, life: 0.4 });
        }
        break;
      }
      case 'death': {
        const blood = BLOOD[o.what ?? ''] ?? 0x6a0d0a;
        this.puff(cellPoint(x, y, 0.4), 0x1e1a1c, 12, { r: 0.5, size: 0.7, life: 1.8, rise: 0.5, speed: 0.8, alpha: 0.6 });
        this.debris(at, [blood, 0x2a2420], 12, 2.2, { up: 2, size: 0.07, life: 1.1, r: 0.25 });
        const soul = o.what === 'skeleton' || o.what === 'zombie' || o.what === 'succubus' ? 0x9a7aff : 0xffc080;
        this.rise(at, soul, 12, { r: 0.4, speed: 1.6, size: 0.09, life: 1.3 });
        break;
      }
      case 'search': {
        const cols = CHIPS[o.what ?? ''] ?? CHIPS.crate;
        this.debris(cellPoint(x, y, 0.8), cols, 12, 1.4, { up: 2, size: 0.06, r: 0.3 });
        this.puff(cellPoint(x, y, 0.5), 0x6a5a48, 6, { r: 0.4, size: 0.45, life: 1.2, alpha: 0.4 });
        const glitter = GLITTER[o.what ?? ''];
        if (glitter) this.rise(cellPoint(x, y, 0.7), glitter, 12, { r: 0.4, speed: 1 });
        break;
      }
      case 'gather': {
        const cols = CHIPS[o.what ?? ''] ?? CHIPS.iron_vein;
        // On the wall face, a step up from the floor, or low on the floor by the wall.
        const wall = o.side !== undefined;
        const out = wall ? 0.15 : 0.5;
        const nx = o.side !== undefined ? dirDx(o.side) : 0;
        const nz = o.side !== undefined ? dirDy(o.side) : 0;
        const h = o.what && ['mushrooms', 'glowcaps', 'herbs', 'bones', 'webs'].includes(o.what) ? 0.35 : 1.0;
        const p = cellPoint(x, y, h).add(tmp.set(nx * (CELL / 2 - out), 0, nz * (CELL / 2 - out)));
        this.debris(p, cols, 14, 1.4, { up: 1.6, size: 0.065, r: 0.15 });
        if (h > 0.5) this.sparks(p, 0xffe0a0, 8, 2.4, { size: 0.06, life: 0.3 });
        this.puff(p, 0x5a544c, 4, { r: 0.2, size: 0.4, life: 1, alpha: 0.35 });
        const glitter = GLITTER[o.what ?? ''];
        if (glitter) this.rise(p, glitter, 14, { r: 0.3, speed: 0.9 });
        break;
      }
      case 'dust': {
        const p = cellPoint(x, y, 0.2);
        this.puff(p, 0x6a6258, 26, { r: 0.9, size: 0.9, life: 2.4, rise: 0.4, speed: 1.2, alpha: 0.55 });
        this.debris(cellPoint(x, y, 1.6), [0x6a665e, 0x45423d, 0x8a857a], 16, 0.8, { up: 0.5, size: 0.08, life: 1.2, r: 0.8 });
        break;
      }
      case 'sparkle': {
        this.rise(cellPoint(x, y, 0.6), 0xffd36a, 22, { r: 0.45, speed: 1.3 });
        this.sparks(cellPoint(x, y, 0.7), 0xfff0c0, 8, 1.6, { size: 0.07, life: 0.5, up: 0.8 });
        break;
      }
    }
  }

  /**
   * A projectile from the party to its target, landing after `flight` seconds. A spell flies as
   * a glowing clump (see spellFx; `spell` tunes it); other shots as their voxel shape or the
   * thrown item's own model.
   */
  shoot(kind: ShotKind, from: Vector3, to: Vector3, flight: number, element: Element | null, model: Object3D | null = null, spell: SpellOptions = {}): void {
    if (kind === 'spell') {
      this.castSpell(from, to, flight, element, spell);
      return;
    }
    const color = new Color(element ? ELEMENT_COLOR[element] : kind === 'bomb' ? 0xffa040 : 0xfff0c0);
    if (model) {
      model.traverse((o) => (o.frustumCulled = false));
      this.group.add(model);
    }
    const mesh = model ?? this.shotMesh(kind);
    const arc = kind === 'bomb' ? 0.9 : kind === 'axe' || kind === 'knife' ? 0.25 : 0.08;
    this.shots.push({ kind, from: from.clone(), to: to.clone(), t: 0, flight: Math.max(0.05, flight), color, mesh, model: !!model, arc });
  }

  // ------------------------------------------------------------------ spells

  private castSpell(from: Vector3, to: Vector3, flight: number, element: Element | null, o: SpellOptions): void {
    let sp = this.spells.find((s) => !s.live);
    if (!sp) {
      // Every slot is flying: the oldest gives way.
      sp = this.spells.reduce((a, b) => (b.born < a.born ? b : a));
      this.dropSpell(sp);
    }
    this.launches++;
    sp.live = true;
    sp.born = this.launches;
    sp.seed = (this.seed + Math.imul(this.launches, 0x9e3779b9)) >>> 0;
    sp.color.setHex(o.color ?? spellColor(element));
    // Darkened as seen (in sRGB): a linear 20% would still read as a mid tone.
    sp.dark.copy(sp.color).convertLinearToSRGB().multiplyScalar(SPELL_FX.debris.tint).convertSRGBToLinear();
    sp.white = this.profile.white;
    sp.heads = this.profile.white + this.profile.colored;
    headLayout(sp.seed, sp.white, this.profile.colored, sp.layout);
    sp.miss = !!o.miss;
    sp.test = !!o.test;
    sp.testBorn = this.testTime;
    sp.onEnd = o.onEnd ?? null;
    sp.home.x = o.home?.x ?? Math.floor(from.x / CELL);
    sp.home.y = o.home?.y ?? Math.floor(from.z / CELL);
    // The path is planned for where it really ends (beside the body on a miss): through the
    // doorways on the way, then over the front row and under the doorways' tops.
    const end = sp.miss ? this.missPoint(from, to, sp.seed, tmpA) : to;
    const openings = o.openings ?? NONE;
    threadOpenings(from, end, openings, this.bend);
    const lift = o.lift ?? backRowLift(from, end, o.allies ?? NONE, openings, this.bend);
    sp.flight.start(from, end, Math.max(0.05, flight), lift, this.bend);
    sp.trailLife = trailLife(sp.flight.speed);
    sp.nextChip = 1;
    sp.flight.path.pointAt(0, sp.head);
    sp.flight.path.directionAt(0, sp.dir);
    const base = sp.slot * HEAD_MAX;
    for (let j = sp.heads; j < HEAD_MAX; j++) this.glow.hide(base + j);
    this.placeHead(sp);
    sp.light = null;
    const free = this.spellLights.find((l) => l.state === 'idle');
    if (free) this.takeLight(free, sp);
    // A few sparks where it leaves the hand.
    const group = sp.test ? 1 : 0;
    for (let i = 0; i < 6; i++) {
      const a = vrand(sp.seed, i, 70) * Math.PI * 2;
      const s = 0.4 + 0.5 * vrand(sp.seed, i, 71);
      this.glow.spawn(from.x, from.y, from.z, Math.cos(a) * s, (vrand(sp.seed, i, 72) - 0.2) * s, Math.sin(a) * s, i % 3 ? sp.color : this.white, 0.03, 0.16, { drag: 4, grow: -0.6, fadeIn: 0.01, group });
    }
  }

  /** Beside the body and a little beyond it: where a missed spell goes. */
  private missPoint(from: Vector3, to: Vector3, seed: number, out: Vector3): Vector3 {
    let dx = to.x - from.x;
    let dz = to.z - from.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    const side = vrand(seed, 0, 90) < 0.5 ? -1 : 1;
    const M = SPELL_FX.miss;
    return out.set(to.x - dz * side * M.side + dx * M.beyond, to.y + 0.1, to.z + dx * side * M.side + dz * M.beyond);
  }

  private updateSpell(sp: Spell, step: number): void {
    this.stepping = sp;
    this.stepDt = step;
    const ended = sp.flight.step(step, this.sink);
    this.stepping = null;
    const d = sp.flight.travelled;
    sp.flight.path.pointAt(d, sp.head);
    sp.flight.path.directionAt(d, sp.dir);
    if (ended) this.endSpell(sp);
    else this.placeHead(sp);
  }

  /** The clump: a fixed set of squares around the head, each drifting slowly about its place. */
  private placeHead(sp: Spell): void {
    const H = SPELL_FX.head;
    const t = sp.flight.elapsed;
    const grow = Math.min(1, t / H.grow);
    const R = H.radius * (0.45 + 0.55 * grow);
    const L = sp.layout;
    const dir = sp.dir;
    const base = sp.slot * HEAD_MAX;
    for (let j = 0; j < sp.heads; j++) {
      const o = j * HEAD_STRIDE;
      const w = L[o + 7] * t;
      let x = L[o] + H.wobble * Math.sin(w + L[o + 4]);
      let y = L[o + 1] + H.wobble * Math.sin(w * 0.83 + L[o + 5]);
      let z = L[o + 2] + H.wobble * Math.sin(w * 1.17 + L[o + 6]);
      const hot = j < sp.white;
      // Drawn out along the flight; the coloured shell trails a little.
      const k = (x * dir.x + y * dir.y + z * dir.z) * H.stretch - (hot ? 0 : H.lag);
      x += dir.x * k;
      y += dir.y * k;
      z += dir.z * k;
      this.glow.place(base + j, sp.head.x + x * R, sp.head.y + y * R, sp.head.z + z * R, hot ? this.white : sp.color, L[o + 3] * (0.5 + 0.5 * grow), hot ? 1 : 0.85);
    }
    const halo = SPELL_FX.halo;
    this.light.place(sp.slot, sp.head.x, sp.head.y, sp.head.z, sp.color, (halo.diameter * 1.5) / LIGHT_SIZE_MUL, halo.opacity * grow);
  }

  /** One trail sample: a coloured square, every second one a spark, now and then a dark chip. */
  private trailSample(i: number, d: number, age: number): void {
    const sp = this.stepping!;
    const T = SPELL_FX.trail;
    const D = SPELL_FX.debris;
    const seed = sp.seed;
    const group = sp.test ? 1 : 0;
    // update() still adds this frame's step to a new particle: lay it down that much younger.
    const pre = age - this.stepDt;
    const p = sp.flight.path.pointAt(d, tmpA);
    const life = sp.trailLife;
    if (age < life && this.glow.load < 0.98) {
      const vx = (vrand(seed, i, 21) - 0.5) * 2 * T.drift;
      const vy = (vrand(seed, i, 22) - 0.5) * 2 * T.drift;
      const vz = (vrand(seed, i, 23) - 0.5) * 2 * T.drift;
      const x = p.x + (vrand(seed, i, 24) - 0.5) * 2 * T.jitter + vx * pre;
      const y = p.y + (vrand(seed, i, 25) - 0.5) * 2 * T.jitter + vy * pre;
      const z = p.z + (vrand(seed, i, 26) - 0.5) * 2 * T.jitter + vz * pre;
      const c = vrand(seed, i, 27) < 0.3 ? tmpColor.copy(sp.color).lerp(this.white, 0.45) : sp.color;
      const size = T.size[0] + (T.size[1] - T.size[0]) * vrand(seed, i, 28);
      this.glow.spawn(x, y, z, vx, vy, vz, c, size, life, { age: pre, grow: -0.55, fadeIn: 0.01, group });
    }
    // The sparse tail: now and then a square that stays on after the bright part has gone.
    if (i % T.tailEvery === 0 && this.glow.load < 0.85) {
      const tl = T.tail[0] + (T.tail[1] - T.tail[0]) * vrand(seed, i, 30);
      if (age < tl) {
        const vx = (vrand(seed, i, 31) - 0.5) * 2 * T.drift;
        const vz = (vrand(seed, i, 33) - 0.5) * 2 * T.drift;
        const vy = -T.tailFall * vrand(seed, i, 32);
        const size = (T.size[0] + (T.size[1] - T.size[0]) * vrand(seed, i, 34)) * T.tailSize;
        this.glow.spawn(
          p.x + (vrand(seed, i, 35) - 0.5) * 2 * T.jitter + vx * pre,
          p.y + (vrand(seed, i, 36) - 0.5) * 2 * T.jitter + vy * pre,
          p.z + (vrand(seed, i, 37) - 0.5) * 2 * T.jitter + vz * pre,
          vx,
          vy,
          vz,
          sp.color,
          size,
          tl,
          { age: pre, alpha: T.tailAlpha, grow: -0.3, fadeIn: 0.04, group },
        );
      }
    }
    if (i % T.sparkEvery === T.sparkEvery - 1 && this.light.load < 0.9) {
      const sl = life * 0.8;
      if (age < sl) {
        const c = tmpColor.copy(sp.color).lerp(this.white, 0.6);
        this.light.spawn(p.x, p.y, p.z, 0, 0, 0, c, T.spark, sl, { age: pre, alpha: 0.9, grow: -0.6, fadeIn: 0.01, group });
      }
    }
    if (i >= sp.nextChip) {
      sp.nextChip = i + D.every[0] + (vrand(seed, i, 40) < 0.5 ? 0 : 1);
      const cl = D.life[0] + (D.life[1] - D.life[0]) * vrand(seed, i, 41);
      if (age < cl && this.chips.load < 0.8) {
        const a = vrand(seed, i, 42) * Math.PI * 2;
        const s = D.speed * vrand(seed, i, 43);
        const vx = Math.cos(a) * s;
        const vy = (vrand(seed, i, 44) - 0.3) * D.speed;
        const vz = Math.sin(a) * s;
        const size = D.size[0] + (D.size[1] - D.size[0]) * vrand(seed, i, 45);
        this.chips.spawn(
          p.x + (vrand(seed, i, 46) - 0.5) * 2 * D.spread + vx * pre,
          p.y + (vrand(seed, i, 47) - 0.5) * 2 * D.spread + vy * pre,
          p.z + (vrand(seed, i, 48) - 0.5) * 2 * D.spread + vz * pre,
          vx,
          vy,
          vz,
          sp.dark,
          size * CHIP_SIZE,
          cl,
          { age: pre, grav: D.fall, drag: 1.2, fadeIn: 0.02, group },
        );
      }
    }
  }

  /** The flight is over: the clump goes; a hit flares its light, a miss fizzles out. */
  private endSpell(sp: Spell): void {
    const base = sp.slot * HEAD_MAX;
    for (let j = 0; j < HEAD_MAX; j++) this.glow.hide(base + j);
    this.light.hide(sp.slot);
    const l = sp.light;
    if (sp.miss) {
      const group = sp.test ? 1 : 0;
      for (let i = 0; i < 7; i++) {
        const a = vrand(sp.seed, i, 60) * Math.PI * 2;
        const e = vrand(sp.seed, i, 61) - 0.3;
        const s = 0.5 + 0.6 * vrand(sp.seed, i, 62);
        this.glow.spawn(sp.head.x, sp.head.y, sp.head.z, Math.cos(a) * s, e * s, Math.sin(a) * s, i < 2 ? this.white : sp.color, 0.028 + 0.02 * vrand(sp.seed, i, 63), 0.2 + 0.1 * vrand(sp.seed, i, 64), {
          drag: 3,
          grow: -0.6,
          fadeIn: 0.01,
          group,
        });
      }
      if (l) this.fadeLight(l, SPELL_FX.light.missFade);
    } else if (l) {
      l.state = 'flash';
      l.t = 0;
      l.owner = null;
      l.light.position.copy(sp.head).addScaledVector(sp.dir, -SPELL_FX.light.pullBack);
    }
    sp.light = null;
    sp.live = false;
    sp.onEnd?.(sp.head);
  }

  /** Gone without an ending (a new floor, or the slot was needed). */
  private dropSpell(sp: Spell): void {
    const base = sp.slot * HEAD_MAX;
    for (let j = 0; j < HEAD_MAX; j++) this.glow.hide(base + j);
    this.light.hide(sp.slot);
    if (sp.light) this.fadeLight(sp.light, SPELL_FX.light.missFade);
    sp.light = null;
    sp.live = false;
  }

  private takeLight(l: SpellLight, sp: Spell): void {
    l.owner = sp;
    l.state = 'follow';
    l.t = 0;
    l.test = sp.test;
    l.home.x = sp.home.x;
    l.home.y = sp.home.y;
    l.light.color.copy(sp.color);
    l.light.position.copy(sp.head);
    l.reach = this.allowedReach(sp.head, l.home);
    sp.light = l;
  }

  private fadeLight(l: SpellLight, span: number): void {
    l.state = 'fade';
    l.t = 0;
    l.span = span;
    l.from = l.light.intensity;
    l.owner = null;
  }

  private releaseLight(l: SpellLight): void {
    if (l.owner) l.owner.light = null;
    l.owner = null;
    l.state = 'idle';
    l.t = 0;
    l.light.intensity = 0;
  }

  /** How far a spell light at `p` may reach: its full range, or short of a cell it cannot see. */
  private allowedReach(p: Vector3, home: { x: number; y: number }): number {
    const L = SPELL_FX.light;
    if (!this.open) return L.distance;
    const m = this.reach.measure(p.x, p.z, home.x, home.y, this.open, L.distance);
    return m >= L.distance ? L.distance : Math.max(0, m - L.margin);
  }

  private updateLights(dt: number, camera: PerspectiveCamera): void {
    const L = SPELL_FX.light;
    for (const l of this.spellLights) {
      if (l.state === 'idle') continue;
      l.t += l.test ? this.testStep : dt;
      let intensity: number;
      if (l.state === 'follow') {
        l.light.position.copy(l.owner!.head);
        intensity = this.lightBase * Math.min(1, l.t / L.rampIn);
      } else if (l.state === 'flash') {
        const k = (l.t - L.hold) / L.fade;
        if (k >= 1) {
          this.releaseLight(l);
          continue;
        }
        intensity = this.lightBase * L.boost * (k <= 0 ? 1 : (1 - k) * (1 - k));
      } else {
        const k = l.t / l.span;
        if (k >= 1) {
          this.releaseLight(l);
          continue;
        }
        intensity = l.from * (1 - k) * (1 - k);
      }
      // No shadows: keep the light out of cells it cannot see (shrink at once, grow back gently).
      const want = this.allowedReach(l.light.position, l.home);
      l.reach = want < l.reach ? want : Math.min(want, l.reach + dt * 10);
      if (l.reach < 0.25) intensity = 0;
      else l.light.distance = l.reach;
      l.light.intensity = intensity;
    }
    // A light set free goes to the nearest spell in view that has none and some way still to go.
    for (const l of this.spellLights) {
      if (l.state !== 'idle') continue;
      let best: Spell | null = null;
      let bestD = Infinity;
      for (const sp of this.spells) {
        if (!sp.live || sp.light || sp.flight.elapsed > sp.flight.flight * 0.6) continue;
        tmp.copy(sp.head).project(camera);
        if (tmp.z > 1 || Math.abs(tmp.x) > 1.1 || Math.abs(tmp.y) > 1.1) continue;
        const d = sp.head.distanceToSquared(camera.position);
        if (d < bestD) {
          bestD = d;
          best = sp;
        }
      }
      if (!best) break;
      this.takeLight(l, best);
    }
  }

  /**
   * Dev: stop the test effects `u` of the way through the last test spell's flight (they hold
   * there, light and all, while the game goes on); null lets them run again.
   */
  freezeTest(u: number | null): void {
    if (u === null) {
      this.testStop = null;
      return;
    }
    let last: Spell | null = null;
    for (const s of this.spells) if (s.test && (!last || s.born > last.born)) last = s;
    this.testStop = last ? last.testBorn + u * last.flight.flight : this.testTime;
  }

  /** Dev: the spells in flight (head, direction, phase) for checks and the camera orbit. */
  spellsInFlight(): { head: Vector3; dir: Vector3; u: number; test: boolean; lit: boolean; from: Vector3; to: Vector3; lift: number; length: number; travelled: number }[] {
    return this.spells
      .filter((s) => s.live)
      .map((s) => ({
        head: s.head.clone(),
        dir: s.dir.clone(),
        u: Math.min(1, s.flight.elapsed / s.flight.flight),
        test: s.test,
        lit: !!s.light,
        from: s.flight.path.from.clone(),
        to: s.flight.path.to.clone(),
        lift: s.flight.path.lift,
        length: s.flight.path.length,
        travelled: s.flight.travelled,
      }));
  }

  /** Dev: the spell lights (position, range, intensity) for the leak check. */
  lightsInUse(): { pos: Vector3; distance: number; intensity: number; state: string }[] {
    return this.spellLights.map((l) => ({ pos: l.light.position.clone(), distance: l.light.distance, intensity: l.light.intensity, state: l.state }));
  }

  private shotMesh(kind: ShotKind): Mesh | null {
    if (kind === 'spell') return null;
    let list = this.shotMeshes.get(kind);
    if (!list) this.shotMeshes.set(kind, (list = []));
    let m = list.find((x) => !x.visible);
    if (!m) {
      m = new Mesh(SHOT_GEOMETRY[kind](), voxelMat);
      m.userData.shared = true;
      this.group.add(m);
      list.push(m);
    }
    m.visible = true;
    return m;
  }

  // ------------------------------------------------------------ continuous

  /** Burning, poisoned and chilled monsters glow with their status (call each frame per monster). */
  status(at: Vector3, burning: boolean, poisoned: boolean, chilled: boolean, dt: number): void {
    if (burning && Math.random() < dt * 22) {
      const c = tmpColor.setHex(Math.random() < 0.5 ? 0xff7a24 : 0xffc040);
      this.light.spawn(at.x + spread(0.3), at.y - 0.4 + Math.random() * 0.8, at.z + spread(0.3), spread(0.2), rnd(0.8, 1.6), spread(0.2), c, rnd(0.1, 0.18), rnd(0.4, 0.7), {
        drag: 0.5,
        grow: -0.7,
        fadeIn: 0.15,
      });
      if (Math.random() < 0.15) this.puff(tmp.copy(at).setY(at.y + 0.4), 0x2a2420, 1, { r: 0.1, size: 0.3, life: 1, rise: 0.8, alpha: 0.35 });
    }
    if (poisoned && Math.random() < dt * 9) this.rise(tmp.copy(at).setY(at.y - 0.3), ELEMENT_COLOR.poison, 1, { r: 0.35, speed: 0.6, size: 0.09, life: 1, alpha: 0.8 });
    if (chilled && Math.random() < dt * 12) {
      const c = tmpColor.setHex(Math.random() < 0.5 ? 0xbfe8ff : 0xffffff);
      this.light.spawn(at.x + spread(0.35), at.y - 0.5 + Math.random() * 0.9, at.z + spread(0.35), 0, -0.25, 0, c, rnd(0.05, 0.09), rnd(0.6, 1), { fadeIn: 0.3 });
    }
  }

  update(dt: number, camera: PerspectiveCamera, viewHeight: number, focus: Vector3): void {
    this.time += dt;
    // The dev test effect keeps its own time, which stands still at a freeze point.
    this.testStep = this.testStop === null ? dt : Math.max(0, Math.min(dt, this.testStop - this.testTime));
    this.testTime += this.testStep;
    // Pixel size of a 1 m particle at 1 m.
    const scale = viewHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (const pool of this.pools) pool.material.uniforms.uScale.value = scale;

    // Hits waiting for a projectile land first, so a flight's end and its hit share a frame.
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i].at <= this.time) {
        const p = this.pending.splice(i, 1)[0];
        p.run();
      }
    }
    this.updateShots(dt);
    for (const sp of this.spells) if (sp.live) this.updateSpell(sp, sp.test ? this.testStep : dt);
    this.updateLights(dt, camera);
    this.ambient(dt, focus);
    // The pools age after the shots: a trail square laid down this frame is aged once.
    for (const pool of this.pools) pool.update(dt, this.testStep);
  }

  private updateShots(dt: number): void {
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      s.t += dt;
      const k = Math.min(1, s.t / s.flight);
      const p = tmp.lerpVectors(s.from, s.to, k);
      p.y += Math.sin(k * Math.PI) * s.arc;
      if (s.mesh) {
        s.mesh.position.copy(p);
        const dx = s.to.x - s.from.x;
        const dz = s.to.z - s.from.z;
        s.mesh.rotation.set(0, Math.atan2(dx, dz), 0);
        if (s.kind === 'axe' || s.kind === 'knife') s.mesh.rotateX(s.t * 24);
        else if (s.kind === 'bomb') s.mesh.rotateX(s.t * 8);
        else s.mesh.rotateX(-Math.cos(k * Math.PI) * s.arc * 0.6);
      }
      // Trail (spells fly apart, see updateSpell).
      const n = s.kind === 'bomb' ? 2 : 1;
      for (let j = 0; j < n; j++) {
        if (s.kind === 'bomb') {
          this.light.spawn(p.x, p.y + 0.12, p.z, spread(0.4), rnd(0.2, 0.8), spread(0.4), tmpColor.setHex(0xffc040), 0.08, 0.3, { grow: -0.6 });
        } else {
          this.light.spawn(p.x, p.y, p.z, 0, 0, 0, s.color, 0.05, 0.18, { alpha: 0.6, grow: -0.5 });
        }
      }
      if (k >= 1) {
        if (s.model) s.mesh?.removeFromParent();
        else if (s.mesh) s.mesh.visible = false;
        this.shots.splice(i, 1);
      }
    }
  }

  /** Embers from torches and forges, bubbles over alchemy, magic over altars, dust in the air. */
  private ambient(dt: number, focus: Vector3): void {
    this.ambientAcc += dt;
    for (const s of this.stations) {
      if (s.pos.distanceToSquared(focus) > 16 * 16) continue;
      if (s.kind === 'forge' && Math.random() < dt * 7) {
        const c = tmpColor.setHex(Math.random() < 0.6 ? 0xff9a30 : 0xffd060);
        this.light.spawn(s.pos.x + spread(0.25), s.pos.y - 0.1, s.pos.z + spread(0.25), spread(0.3), rnd(0.8, 1.8), spread(0.3), c, rnd(0.05, 0.08), rnd(0.8, 1.6), { drag: 0.4, grow: -0.6 });
      }
      if (s.kind === 'alchemy' && Math.random() < dt * 5) {
        this.light.spawn(s.pos.x + spread(0.15), s.pos.y - 0.05, s.pos.z + spread(0.15), spread(0.05), rnd(0.3, 0.6), spread(0.05), tmpColor.setHex(0x7aff7a), rnd(0.05, 0.08), rnd(0.8, 1.4), {
          alpha: 0.8,
          fadeIn: 0.3,
        });
      }
      if (s.kind === 'altar' && Math.random() < dt * 6) {
        const a = Math.random() * Math.PI * 2;
        this.light.spawn(s.pos.x + Math.cos(a) * 0.45, s.pos.y - 0.4, s.pos.z + Math.sin(a) * 0.45, -Math.cos(a) * 0.15, rnd(0.5, 0.9), -Math.sin(a) * 0.15, tmpColor.setHex(0xc08aff), rnd(0.05, 0.09), rnd(1.2, 1.8), {
          alpha: 0.85,
          fadeIn: 0.3,
          grow: -0.3,
        });
      }
    }
    for (const f of this.flames) {
      if (Math.random() > dt * 0.9 || f.distanceToSquared(focus) > 12 * 12) continue;
      this.light.spawn(f.x + spread(0.04), f.y + 0.1, f.z + spread(0.04), spread(0.15), rnd(0.5, 1.1), spread(0.15), tmpColor.setHex(0xffa040), 0.04, rnd(0.9, 1.6), { drag: 0.3, grow: -0.7 });
    }
    // Dust motes drifting in the party's light.
    this.moteAcc += dt * 5;
    while (this.moteAcc >= 1) {
      this.moteAcc -= 1;
      const c = tmpColor.setHex(0xffe2b0);
      this.light.spawn(focus.x + spread(3.2), rnd(0.3, 2.4), focus.z + spread(3.2), spread(0.05), spread(0.04), spread(0.05), c, rnd(0.025, 0.045), rnd(3, 6), { alpha: 0.28, fadeIn: 0.35 });
    }
  }

  dispose(): void {
    for (const pool of this.pools) pool.dispose();
    for (const l of this.spellLights) {
      l.light.removeFromParent();
      l.light.dispose();
    }
    for (const t of this.ownTextures) t.dispose();
    for (const list of this.shotMeshes.values()) for (const m of list) m.geometry.dispose();
  }
}

/** Small voxel models of what flies. Built once per kind and kept with the mesh. */
const SHOT_GEOMETRY: Readonly<Record<Exclude<ShotKind, 'spell'>, () => BufferGeometry>> = {
  arrow: () =>
    voxelGeometry([
      { s: [0.025, 0.025, 0.62], p: [0, 0, 0], c: 0x8c5c34 },
      { s: [0.05, 0.05, 0.08], p: [0, 0, 0.33], c: 0x9aa0a8 },
      { s: [0.08, 0.012, 0.1], p: [0, 0, -0.27], c: 0xd8d0c0 },
      { s: [0.012, 0.08, 0.1], p: [0, 0, -0.27], c: 0xd8d0c0 },
    ]),
  bolt: () =>
    voxelGeometry([
      { s: [0.035, 0.035, 0.44], p: [0, 0, 0], c: 0x5a3a20 },
      { s: [0.06, 0.06, 0.08], p: [0, 0, 0.24], c: 0x9aa0a8 },
      { s: [0.07, 0.012, 0.08], p: [0, 0, -0.19], c: 0x3a3a40 },
    ]),
  bomb: () =>
    voxelGeometry([
      { s: [0.2, 0.2, 0.2], p: [0, 0, 0], c: 0x2a2a30 },
      { s: [0.14, 0.24, 0.14], p: [0, 0, 0], c: 0x2a2a30 },
      { s: [0.24, 0.14, 0.14], p: [0, 0, 0], c: 0x2a2a30 },
      { s: [0.04, 0.08, 0.04], p: [0, 0.14, 0], c: 0xb89a5a },
      { s: [0.04, 0.04, 0.04], p: [0, 0.19, 0], c: 0xffc040, g: 1 },
    ]),
  axe: () =>
    voxelGeometry([
      { s: [0.03, 0.34, 0.03], p: [0, 0, 0], c: 0x6e4627 },
      { s: [0.03, 0.12, 0.16], p: [0, 0.12, 0.07], c: 0x9aa0a8 },
    ]),
  knife: () =>
    voxelGeometry([
      { s: [0.025, 0.1, 0.025], p: [0, -0.06, 0], c: 0x3a2a1a },
      { s: [0.02, 0.2, 0.05], p: [0, 0.08, 0], c: 0xc0c6d0 },
    ]),
};
