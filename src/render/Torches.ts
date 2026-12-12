import {
  AdditiveBlending,
  type BufferGeometry,
  CanvasTexture,
  Color,
  Group,
  type Mesh,
  type Object3D,
  PointLight,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import { dirDx, dirDy } from '../core/grid';
import { CELL } from '../game/PartyMover';
import type { FlameKind, TorchDef } from '../world/level';
import { cutShrink } from './cutaway';
import { GLOW_RANK, type PropModel } from './propModels';

const LIGHT_POOL = 4;

const PALETTE: Record<FlameKind, { core: number; mid: number; tip: number; light: number; glow: number }> = {
  fire: { core: 0xfff2b0, mid: 0xffa030, tip: 0xe04010, light: 0xff9440, glow: 0xff8a30 },
  cursed: { core: 0xf0d0ff, mid: 0xa040ff, tip: 0x5010a0, light: 0xa050ff, glow: 0x9040ff },
};

let glowTexture: CanvasTexture | null = null;
/** A soft round glow (white; tint it with the material colour). Shared; never dispose. */
export function glow(): CanvasTexture {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowTexture = new CanvasTexture(c);
  return glowTexture;
}

/** Something that can borrow one of the pooled lights. */
interface Emitter {
  /** World position the light should sit at. */
  lightPos: Vector3;
  color: number;
  /** Light intensity at full flame. */
  base: number;
  phase: number;
  flicker: number;
}

interface TorchInstance extends Emitter {
  def: TorchDef;
  root: Group;
  flame: Mesh;
  glow: Sprite;
  /** Centre of the wall cell it hangs on (it shrinks away while that wall sinks). */
  anchor: [number, number];
}

/** Mount height: puts the flame about 1.5 m up the wall. */
const TORCH_Y = 0.92;

/** Smooth pseudo-random flicker in roughly [0.75, 1.1]. */
function flickerAt(t: number, phase: number): number {
  return (
    0.92 +
    Math.sin(t * 7.3 + phase) * 0.06 +
    Math.sin(t * 13.1 + phase * 2.1) * 0.04 +
    Math.sin(t * 23.7 + phase * 0.7) * 0.03
  );
}

export class Torches {
  readonly group = new Group();
  private readonly torches: TorchInstance[] = [];
  /** Flame centres (for embers). */
  readonly flamePoints: Vector3[] = [];
  /** Other glowing things: forges, altars, alchemy tables. */
  private readonly extras: Emitter[] = [];
  private readonly lights: { light: PointLight; torch: Emitter | null; fade: number }[] = [];

  /** Flame geometry per flame kind (the model's own colours for fire, recoloured for cursed). */
  private readonly flames = new Map<FlameKind, BufferGeometry>();

  constructor(
    defs: readonly TorchDef[],
    scene: Object3D,
    private readonly model: PropModel,
  ) {
    this.group.name = 'torches';
    defs.forEach((d, i) => this.torches.push(this.makeTorch(d, i)));
    for (let i = 0; i < LIGHT_POOL; i++) {
      const light = new PointLight(0xff9440, 0, 9, 2);
      scene.add(light);
      this.lights.push({ light, torch: null, fade: 0 });
    }
    scene.add(this.group);
  }

  private flameGeometry(kind: FlameKind, base: BufferGeometry): BufferGeometry {
    if (kind === 'fire') return base;
    let g = this.flames.get(kind);
    if (!g) {
      // Same flame, cursed colours: embers → tip, flame → mid, hot core → core.
      g = base.clone();
      const pal = PALETTE[kind];
      const layers = [new Color(pal.tip), new Color(pal.mid), new Color(pal.core)];
      const rank = g.getAttribute(GLOW_RANK);
      const col = g.getAttribute('color');
      for (let i = 0; i < col.count; i++) {
        const c = layers[Math.min(layers.length - 1, rank.getX(i))];
        col.setXYZ(i, c.r, c.g, c.b);
      }
      this.flames.set(kind, g);
    }
    return g;
  }

  private makeTorch(def: TorchDef, index: number): TorchInstance {
    const pal = PALETTE[def.flame];
    const root = new Group();
    // Local +Z points away from the wall into the open cell.
    const nx = -dirDx(def.side);
    const nz = -dirDy(def.side);
    const cx = (def.x + 0.5) * CELL - nx * (CELL / 2);
    const cz = (def.y + 0.5) * CELL - nz * (CELL / 2);
    root.position.set(cx, 0, cz);
    root.rotation.y = Math.atan2(nx, nz);

    const body = this.model.template.clone();
    body.position.y = TORCH_Y;
    root.add(body);
    const flame = body.getObjectByName('glow') as Mesh;
    flame.geometry = this.flameGeometry(def.flame, flame.geometry);

    const g = new Sprite(
      new SpriteMaterial({
        map: glow(),
        color: new Color(pal.glow),
        blending: AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.55,
      }),
    );
    g.scale.setScalar(1.15);
    root.add(g);

    root.updateMatrixWorld(true);
    // Glow in the middle of the flame, the light a little in front of it.
    const centre = new Vector3(0, 0.12, 0).applyMatrix4(flame.matrixWorld);
    g.position.copy(root.worldToLocal(centre.clone()));
    const lightPos = root.localToWorld(g.position.clone().add(new Vector3(0, 0.05, 0.3)));
    this.flamePoints.push(centre);
    this.group.add(root);
    const anchor: [number, number] = [(def.x + dirDx(def.side) + 0.5) * CELL, (def.y + dirDy(def.side) + 0.5) * CELL];
    return { def, root, flame, glow: g, lightPos, anchor, phase: index * 1.7 + 0.3, flicker: 1, color: pal.light, base: def.flame === 'cursed' ? 9 : 12 };
  }

  /** A glowing workstation (or anything else) that may take one of the pooled lights. */
  addEmitter(pos: Vector3, color: number, base: number): void {
    this.extras.push({ lightPos: pos.clone(), color, base, phase: this.extras.length * 2.3 + 0.7, flicker: 1 });
  }

  /** Distance from `p` to the closest torch flame, metres. */
  nearestDistance(p: Vector3): number {
    let best = Infinity;
    for (const t of this.torches) best = Math.min(best, t.lightPos.distanceTo(p));
    return best;
  }

  /** Assign the light pool to the torches nearest to `eye`. Call when the party moves. */
  assignLights(eye: Vector3): void {
    const nearest = [...this.torches, ...this.extras]
      .map((t) => ({ t, d: t.lightPos.distanceToSquared(eye) }))
      .filter((e) => e.d < 12 * 12)
      .sort((a, b) => a.d - b.d)
      .slice(0, LIGHT_POOL)
      .map((e) => e.t);
    // Keep lights that still point at a chosen torch; reuse the rest.
    const free = this.lights.filter((l) => !l.torch || !nearest.includes(l.torch));
    for (const t of nearest) {
      if (this.lights.some((l) => l.torch === t)) continue;
      const slot = free.shift();
      if (!slot) break;
      slot.torch = t;
      slot.fade = 0;
      slot.light.position.copy(t.lightPos);
      slot.light.color.setHex(t.color);
    }
    for (const l of free) l.torch = null;
  }

  /** Remove torches and their lights from the scene (the model's geometry is shared and kept). */
  dispose(scene: Object3D): void {
    scene.remove(this.group);
    for (const l of this.lights) scene.remove(l.light);
    for (const g of this.flames.values()) g.dispose();
    this.group.traverse((o) => {
      if (o instanceof Sprite) o.material.dispose();
    });
  }

  update(time: number, dt: number, eye?: Vector3): void {
    for (const t of this.torches) {
      // Far torches are hidden (their lights are pooled anyway).
      if (eye) t.root.visible = t.lightPos.distanceToSquared(eye) < 22 * 22;
      if (!t.root.visible) continue;
      const size = cutShrink(t.anchor[0], t.anchor[1]);
      t.root.scale.setScalar(Math.max(size, 1e-3));
      if (size < 0.01) {
        t.root.visible = false;
        continue;
      }
      const f = flickerAt(time, t.phase);
      t.flicker = f;
      t.flame.scale.set(0.9 + (f - 0.9) * 1.5, 0.85 + (f - 0.85) * 2.2, 0.9 + (f - 0.9) * 1.5);
      t.flame.rotation.z = Math.sin(time * 9 + t.phase) * 0.06;
      t.flame.rotation.x = Math.sin(time * 7 + t.phase * 1.3) * 0.04;
      t.glow.material.opacity = 0.55 + (f - 0.9) * 1.2;
    }
    for (const e of this.extras) e.flicker = flickerAt(time * 0.7, e.phase);
    for (const l of this.lights) {
      if (!l.torch) {
        l.light.intensity = Math.max(0, l.light.intensity - dt * 20);
        continue;
      }
      l.fade = Math.min(1, l.fade + dt * 4);
      l.light.intensity = l.torch.base * l.torch.flicker * l.fade;
    }
  }
}
