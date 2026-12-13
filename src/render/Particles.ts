import {
  AdditiveBlending,
  type Blending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  Group,
  Mesh,
  NormalBlending,
  type Object3D,
  type PerspectiveCamera,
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

/**
 * Particle effects: sparks and blood on hits, projectiles with trails, bursts, death smoke,
 * status auras (burning, poisoned, chilled), sparkles for potions, level-ups and chests, chips
 * when searching and gathering, dust when walls move, glowing workstations and drifting motes.
 *
 * Three pooled point clouds (one draw call each): additive light, soft smoke, square chips.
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
  private next = 0;
  private live = 0;
  readonly material: ShaderMaterial;

  constructor(private readonly spec: PoolSpec) {
    const n = spec.capacity;
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n).fill(1);
    this.phys = new Float32Array(n * 6);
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

  spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: Color,
    size: number,
    life: number,
    o: { grav?: number; drag?: number; grow?: number; alpha?: number; fadeIn?: number } = {},
  ): void {
    const i = this.next;
    this.next = (this.next + 1) % this.spec.capacity;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([color.r, color.g, color.b], i * 3);
    this.life[i] = life;
    this.max[i] = life;
    this.phys.set([o.grav ?? 0, o.drag ?? 0, o.grow ?? 0, o.alpha ?? 1, size, o.fadeIn ?? 0.1], i * 6);
    this.size[i] = size;
    this.alpha[i] = 0;
    this.live = this.spec.capacity;
  }

  update(dt: number): void {
    if (!this.live) return;
    let alive = 0;
    const n = this.spec.capacity;
    for (let i = 0; i < n; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      alive++;
      this.life[i] -= dt;
      const k = i * 3;
      const p = i * 6;
      const drag = Math.max(0, 1 - this.phys[p + 1] * dt);
      this.vel[k] *= drag;
      this.vel[k + 1] = this.vel[k + 1] * drag - this.phys[p] * dt;
      this.vel[k + 2] *= drag;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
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
    this.live = alive;
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha']) this.geo.getAttribute(name).needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.material.dispose();
  }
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

const tmp = new Vector3();
const tmpColor = new Color();
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const spread = (r: number) => (Math.random() - 0.5) * 2 * r;

/** Centre of a grid cell at height `y`. */
export function cellPoint(x: number, y: number, h: number, out = new Vector3()): Vector3 {
  return out.set((x + 0.5) * CELL, h, (y + 0.5) * CELL);
}

export class Particles {
  readonly group = new Group();
  private readonly light: Pool;
  private readonly smoke: Pool;
  private readonly chips: Pool;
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

  constructor() {
    const square = squareTexture();
    const soft = smokeTexture();
    const spark = sparkTexture();
    this.ownTextures.push(square, soft, spark);
    // Sizes below are in metres as a person would judge them; the multipliers make them read
    // on a 360-pixel-high picture, where a 6 cm chip would otherwise be a single pixel.
    this.light = new Pool({ blending: AdditiveBlending, map: spark, capacity: 1400, cut: 0, sizeMul: 2, alphaMul: 1 });
    this.smoke = new Pool({ blending: NormalBlending, map: soft, capacity: 500, cut: 0, sizeMul: 1.15, alphaMul: 1.5 });
    this.chips = new Pool({ blending: NormalBlending, map: square, capacity: 700, cut: 0.5, sizeMul: 1.8, alphaMul: 1 });
    this.group.add(this.smoke.points, this.chips.points, this.light.points);
    this.group.name = 'particles';
  }

  /** Per floor: where the workstations and torches are. */
  setScene(stations: { pos: Vector3; kind: StationFx }[], flames: Vector3[]): void {
    this.stations = stations;
    this.flames = flames;
    this.shots.length = 0;
    this.pending.length = 0;
    for (const list of this.shotMeshes.values()) for (const m of list) m.visible = false;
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

  /** A projectile from the party to a target cell. */
  shoot(kind: ShotKind, from: Vector3, to: Vector3, flight: number, element: Element | null, model: Object3D | null = null): void {
    const color = new Color(element ? ELEMENT_COLOR[element] : kind === 'spell' ? 0xb47aff : kind === 'bomb' ? 0xffa040 : 0xfff0c0);
    if (model) {
      model.traverse((o) => (o.frustumCulled = false));
      this.group.add(model);
    }
    const mesh = model ?? this.shotMesh(kind);
    const arc = kind === 'bomb' ? 0.9 : kind === 'axe' || kind === 'knife' ? 0.25 : kind === 'spell' ? 0 : 0.08;
    this.shots.push({ kind, from: from.clone(), to: to.clone(), t: 0, flight: Math.max(0.05, flight), color, mesh, model: !!model, arc });
    if (kind === 'spell') this.sparks(from, color.getHex(), 10, 1.6, { size: 0.1, life: 0.35, grav: 0 });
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
    // Pixel size of a 1 m particle at 1 m.
    const scale = viewHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (const pool of [this.light, this.smoke, this.chips]) pool.material.uniforms.uScale.value = scale;

    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i].at <= this.time) {
        const p = this.pending.splice(i, 1)[0];
        p.run();
      }
    }
    this.updateShots(dt);
    this.ambient(dt, focus);
    this.light.update(dt);
    this.smoke.update(dt);
    this.chips.update(dt);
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
      // Trail.
      const n = s.kind === 'spell' ? 4 : s.kind === 'bomb' ? 2 : 1;
      for (let j = 0; j < n; j++) {
        if (s.kind === 'spell') {
          this.light.spawn(p.x + spread(0.05), p.y + spread(0.05), p.z + spread(0.05), spread(0.3), spread(0.3), spread(0.3), s.color, j === 0 ? 0.32 : 0.14, 0.3, { grow: -0.8, fadeIn: 0.01 });
        } else if (s.kind === 'bomb') {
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
    for (const pool of [this.light, this.smoke, this.chips]) pool.dispose();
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
