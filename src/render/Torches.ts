import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  PointLight,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import { dirDx, dirDy } from '../core/grid';
import { CELL } from '../game/PartyMover';
import type { FlameKind, TorchDef } from '../world/level';

const LIGHT_POOL = 3;
const TORCH_HEIGHT = 1.22;

const PALETTE: Record<FlameKind, { core: number; mid: number; tip: number; light: number; glow: number }> = {
  fire: { core: 0xfff2b0, mid: 0xffa030, tip: 0xe04010, light: 0xff9440, glow: 0xff8a30 },
  cursed: { core: 0xf0d0ff, mid: 0xa040ff, tip: 0x5010a0, light: 0xa050ff, glow: 0x9040ff },
};

let glowTexture: CanvasTexture | null = null;
function glow(): CanvasTexture {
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

const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);
const ironMat = new MeshLambertMaterial({ color: 0x2b2b30 });
const woodMat = new MeshLambertMaterial({ color: 0x5b3b22 });
const clothMat = new MeshLambertMaterial({ color: 0x2d1d12 });

interface TorchInstance {
  def: TorchDef;
  root: Group;
  flame: Group;
  parts: Mesh[];
  glow: Sprite;
  /** World position the light should sit at. */
  lightPos: Vector3;
  phase: number;
  flicker: number;
}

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
  private readonly lights: { light: PointLight; torch: TorchInstance | null; fade: number }[] = [];

  constructor(defs: readonly TorchDef[], scene: Object3D) {
    this.group.name = 'torches';
    defs.forEach((d, i) => this.torches.push(this.makeTorch(d, i)));
    for (let i = 0; i < LIGHT_POOL; i++) {
      const light = new PointLight(0xff9440, 0, 9, 2);
      scene.add(light);
      this.lights.push({ light, torch: null, fade: 0 });
    }
    scene.add(this.group);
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

    const add = (m: Mesh, x: number, y: number, z: number) => {
      m.position.set(x, y, z);
      root.add(m);
      return m;
    };
    add(new Mesh(box(0.16, 0.22, 0.03), ironMat), 0, TORCH_HEIGHT, 0.015);
    add(new Mesh(box(0.045, 0.045, 0.17), ironMat), 0, TORCH_HEIGHT - 0.05, 0.1);
    add(new Mesh(box(0.11, 0.035, 0.11), ironMat), 0, TORCH_HEIGHT - 0.02, 0.18);
    const stick = add(new Mesh(box(0.05, 0.38, 0.05), woodMat), 0, TORCH_HEIGHT + 0.06, 0.18);
    stick.rotation.x = 0.28;
    const topY = TORCH_HEIGHT + 0.06 + 0.19 * Math.cos(0.28);
    const topZ = 0.18 + 0.19 * Math.sin(0.28);
    add(new Mesh(box(0.085, 0.09, 0.085), clothMat), 0, topY, topZ).rotation.x = 0.28;

    const flame = new Group();
    flame.position.set(0, topY + 0.07, topZ + 0.02);
    const fm = (c: number) => new MeshBasicMaterial({ color: c });
    const parts = [
      new Mesh(box(0.11, 0.11, 0.11), fm(pal.mid)),
      new Mesh(box(0.06, 0.08, 0.06), fm(pal.core)),
      new Mesh(box(0.07, 0.07, 0.07), fm(pal.tip)),
    ];
    parts[0].position.set(0, 0.02, 0);
    parts[1].position.set(0, 0.0, 0.035);
    parts[2].position.set(0.01, 0.11, 0);
    parts.forEach((p) => flame.add(p));
    root.add(flame);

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
    g.position.copy(flame.position);
    root.add(g);

    root.updateMatrixWorld(true);
    const lightPos = new Vector3(0, topY + 0.1, topZ + 0.3).applyMatrix4(root.matrixWorld);
    this.group.add(root);
    return { def, root, flame, parts, glow: g, lightPos, phase: index * 1.7 + 0.3, flicker: 1 };
  }

  /** Distance from `p` to the closest torch flame, metres. */
  nearestDistance(p: Vector3): number {
    let best = Infinity;
    for (const t of this.torches) best = Math.min(best, t.lightPos.distanceTo(p));
    return best;
  }

  /** Assign the light pool to the torches nearest to `eye`. Call when the party moves. */
  assignLights(eye: Vector3): void {
    const nearest = [...this.torches]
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
      slot.light.color.setHex(PALETTE[t.def.flame].light);
    }
    for (const l of free) l.torch = null;
  }

  /** Remove torches and their lights from the scene and free geometry. */
  dispose(scene: Object3D): void {
    scene.remove(this.group);
    for (const l of this.lights) scene.remove(l.light);
    this.group.traverse((o) => (o as Mesh).geometry?.dispose());
  }

  update(time: number, dt: number, eye?: Vector3): void {
    for (const t of this.torches) {
      // Far torches are hidden (their lights are pooled anyway).
      if (eye) t.root.visible = t.lightPos.distanceToSquared(eye) < 22 * 22;
      if (!t.root.visible) continue;
      const f = flickerAt(time, t.phase);
      t.flicker = f;
      t.flame.scale.set(0.9 + (f - 0.9) * 1.5, 0.85 + (f - 0.85) * 2.2, 0.9 + (f - 0.9) * 1.5);
      t.parts[2].position.x = Math.sin(time * 9 + t.phase) * 0.015;
      t.parts[2].position.y = 0.1 + Math.sin(time * 11 + t.phase) * 0.02;
      t.glow.material.opacity = 0.55 + (f - 0.9) * 1.2;
    }
    for (const l of this.lights) {
      if (!l.torch) {
        l.light.intensity = Math.max(0, l.light.intensity - dt * 20);
        continue;
      }
      l.fade = Math.min(1, l.fade + dt * 4);
      const base = l.torch.def.flame === 'cursed' ? 9 : 12;
      l.light.intensity = base * l.torch.flicker * l.fade;
    }
  }
}
