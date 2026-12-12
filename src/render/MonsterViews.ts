import {
  type AnimationAction,
  AnimationMixer,
  BoxGeometry,
  Color,
  Group,
  LoopOnce,
  type Material,
  Mesh,
  MeshBasicMaterial,
  type MeshLambertMaterial,
  type Object3D,
  type Raycaster,
  Vector3,
} from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { dirDx, dirDy } from '../core/grid';
import { CELL } from '../game/PartyMover';
import type { MonsterState, World } from '../game/World';
import type { MonsterKind } from '../game/monsters';
import type { MonsterModel } from './monsterModels';

const MOVE_TIME = 0.32;
const ATTACK_TIME = 0.45;
const VISIBLE_RANGE = 18;
const hitMaterial = new MeshBasicMaterial({ visible: false });
const HURT_RED = new Color(0.9, 0.05, 0.05);

interface Limbs {
  armR?: Object3D;
  armL?: Object3D;
  legR?: Object3D;
  legL?: Object3D;
}

interface View {
  m: MonsterState;
  root: Group;
  body: Group;
  hitbox: Mesh;
  mats: MeshLambertMaterial[];
  /** Original emissive colours (glowing eyes etc.) to return to after a hit flash. */
  glow: Color[];
  mixer: AnimationMixer | null;
  actions: Partial<Record<'idle' | 'walk' | 'attack' | 'hurt' | 'death' | 'aggro', AnimationAction>>;
  current: AnimationAction | null;
  limbs: Limbs;
  seen: { moves: number; attacks: number; hurts: number; dead: boolean; hunting: boolean };
  from: Vector3;
  to: Vector3;
  moveT: number;
  attackT: number;
  hurtT: number;
  deathT: number;
  yaw: number;
  phase: number;
}

function cellPos(x: number, y: number): Vector3 {
  return new Vector3((x + 0.5) * CELL, 0, (y + 0.5) * CELL);
}

function facingYaw(m: MonsterState): number {
  return Math.atan2(dirDx(m.facing), dirDy(m.facing));
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

/** Shortest signed angle from a to b. */
function angleDelta(a: number, b: number): number {
  return ((((b - a) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
}

/** 3D monsters: follow the World's monster state with smooth moves, clips and procedural motion. */
export class MonsterViews {
  readonly group = new Group();
  private readonly views: View[] = [];

  constructor(
    world: World,
    models: ReadonlyMap<MonsterKind, MonsterModel>,
  ) {
    this.group.name = 'monsters';
    for (const m of world.monsters.values()) {
      const model = models.get(m.def.kind);
      if (model) this.views.push(this.build(m, model));
    }
  }

  private build(m: MonsterState, model: MonsterModel): View {
    const root = new Group();
    const body = cloneSkinned(model.template) as Group;
    // Own materials per monster so hit flashes don't light up the whole pack.
    const mats: MeshLambertMaterial[] = [];
    body.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const clone = (mat: Material) => {
        const c = mat.clone() as MeshLambertMaterial;
        mats.push(c);
        return c;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(clone) : clone(mesh.material);
    });
    root.add(body);
    const pos = cellPos(m.x, m.y);
    root.position.copy(pos);
    const yaw = facingYaw(m);
    root.rotation.y = yaw;

    const s = model.size;
    const hitbox = new Mesh(new BoxGeometry(Math.max(0.9, s.x * 1.2), Math.max(0.9, s.y * 1.1), Math.max(0.9, s.z * 1.2)), hitMaterial);
    hitbox.position.y = Math.max(0.9, s.y * 1.1) / 2;
    hitbox.userData.monsterId = m.id;
    root.add(hitbox);

    let mixer: AnimationMixer | null = null;
    const actions: View['actions'] = {};
    if (Object.keys(model.clips).length) {
      mixer = new AnimationMixer(body);
      for (const [role, clip] of Object.entries(model.clips)) {
        actions[role as keyof View['actions']] = mixer.clipAction(clip!);
      }
    }
    const limbs: Limbs = {};
    body.traverse((o) => {
      const n = o.name.toLowerCase();
      if (/^rightarm/.test(n)) limbs.armR ??= o;
      else if (/^leftarm/.test(n)) limbs.armL ??= o;
      else if (/^rightleg/.test(n)) limbs.legR ??= o;
      else if (/^leftleg/.test(n)) limbs.legL ??= o;
    });
    const v: View = {
      m, root, body, hitbox, mats, glow: mats.map((mat) => mat.emissive.clone()), mixer, actions, current: null, limbs,
      seen: { moves: m.moves, attacks: m.attacks, hurts: m.hurts, dead: m.dead, hunting: m.hunting },
      from: pos.clone(), to: pos.clone(), moveT: 1, attackT: 1, hurtT: 1, deathT: 0, yaw,
      phase: Math.random() * 10,
    };
    this.play(v, 'idle');
    this.group.add(root);
    return v;
  }

  private play(v: View, role: keyof View['actions'], once = false): boolean {
    const a = v.actions[role];
    if (!a || v.current === a) return !!a;
    a.reset();
    if (once) {
      a.setLoop(LoopOnce, 1);
      a.clampWhenFinished = role === 'death';
    }
    a.fadeIn(0.15).play();
    v.current?.fadeOut(0.15);
    v.current = a;
    return true;
  }

  /** Monster ids under a ray (for tap-to-inspect), nearest first. */
  pick(raycaster: Raycaster): string[] {
    const boxes = this.views.filter((v) => !v.m.dead && v.root.visible).map((v) => v.hitbox);
    return raycaster.intersectObjects(boxes, false).map((h) => h.object.userData.monsterId as string);
  }

  /** World position of a monster's middle, if it is on screen (status effects, hit sparks). */
  bodyPoint(id: string, out = new Vector3()): Vector3 | null {
    const v = this.views.find((x) => x.m.id === id);
    if (!v || !v.root.visible) return null;
    return out.copy(v.root.position).setY(v.hitbox.position.y);
  }

  /** World position of a monster's head (for floating numbers). */
  headPosition(id: string): Vector3 | null {
    const v = this.views.find((x) => x.m.id === id);
    if (!v) return null;
    return v.root.position.clone().setY(v.hitbox.position.y * 1.7);
  }

  update(time: number, dt: number, eye: Vector3): void {
    for (const v of this.views) this.updateOne(v, time, dt, eye);
  }

  /** Free per-monster materials and hitboxes (model geometry is shared and stays loaded). */
  dispose(): void {
    for (const v of this.views) {
      v.hitbox.geometry.dispose();
      for (const m of v.mats) m.dispose();
      v.mixer?.stopAllAction();
    }
  }

  private updateOne(v: View, time: number, dt: number, eye: Vector3): void {
    const m = v.m;
    if (v.deathT > 3.4) return;
    v.root.visible = v.root.position.distanceTo(eye) < VISIBLE_RANGE;
    // Far away and nothing new to show: skip the work (positions catch up when seen again).
    if (!v.root.visible && m.moves === v.seen.moves && m.dead === v.seen.dead) {
      v.seen.attacks = m.attacks;
      v.seen.hurts = m.hurts;
      return;
    }

    // React to new state from the World.
    if (m.moves !== v.seen.moves) {
      v.seen.moves = m.moves;
      v.from.copy(v.root.position).setY(0);
      v.to.copy(cellPos(m.x, m.y));
      v.moveT = 0;
    }
    if (m.attacks !== v.seen.attacks) {
      v.seen.attacks = m.attacks;
      v.attackT = 0;
      if (this.play(v, 'attack', true)) v.current!.timeScale = Math.max(1, v.current!.getClip().duration / 0.8);
    }
    if (m.hurts !== v.seen.hurts) {
      v.seen.hurts = m.hurts;
      v.hurtT = 0;
      if (!m.dead) this.play(v, 'hurt', true);
    }
    if (m.hunting && !v.seen.hunting) {
      v.seen.hunting = true;
      this.play(v, 'aggro', true);
    }
    if (m.dead && !v.seen.dead) {
      v.seen.dead = true;
      v.deathT = 0.0001;
      this.play(v, 'death', true);
    }

    // Position: glide between cells.
    if (v.moveT < 1) {
      v.moveT = Math.min(1, v.moveT + dt / MOVE_TIME);
      const k = easeInOut(v.moveT);
      v.root.position.lerpVectors(v.from, v.to, k);
      if (!v.actions.walk) v.root.position.y = Math.sin(v.moveT * Math.PI) * 0.12;
      if (v.actions.walk && v.current !== v.actions.walk && v.current !== v.actions.attack) this.play(v, 'walk');
    } else if (v.current === v.actions.walk) {
      this.play(v, 'idle');
    }
    // Turn to face.
    const targetYaw = facingYaw(m);
    v.yaw += angleDelta(v.yaw, targetYaw) * Math.min(1, dt * 10);
    v.root.rotation.y = v.yaw;

    // Attack lunge (always) — reads clearly even with clip animations.
    v.attackT = Math.min(1, v.attackT + dt / ATTACK_TIME);
    const lunge = v.attackT < 1 ? Math.sin(v.attackT * Math.PI) * 0.32 : 0;
    v.body.position.set(0, 0, lunge);

    // Hurt flash.
    v.hurtT = Math.min(1, v.hurtT + dt / 0.3);
    const flash = v.hurtT < 1 ? 1 - v.hurtT : 0;
    if (flash > 0 || v.hurtT < 1 + dt) {
      v.mats.forEach((mat, i) => mat.emissive.copy(v.glow[i]).lerp(HURT_RED, flash));
    }

    // Procedural limbs for models without clips (cultist).
    const walking = v.moveT < 1;
    const swing = walking ? Math.sin(v.moveT * Math.PI * 2) * 0.7 : Math.sin(time * 1.6 + v.phase) * 0.05;
    const { armR, armL, legR, legL } = v.limbs;
    if (armL) armL.rotation.x = -swing;
    if (legR) legR.rotation.x = -swing;
    if (legL) legL.rotation.x = swing;
    if (armR) armR.rotation.x = v.attackT < 1 ? -2.2 * Math.sin(v.attackT * Math.PI) : swing;

    // Breathing for static models.
    if (!v.mixer && !m.dead) v.body.scale.set(1, 1 + Math.sin(time * 2.2 + v.phase) * 0.02, 1);

    // Death: clip if there is one, otherwise topple; then sink away.
    if (v.deathT > 0) {
      v.deathT += dt;
      if (!v.actions.death) v.body.rotation.x = -Math.min(1, v.deathT / 0.5) * (Math.PI / 2) * 0.95;
      if (v.deathT > 2.2) v.root.position.y = -(v.deathT - 2.2) * 1.4;
      if (v.deathT > 3.4) v.root.visible = false;
    }
    v.mixer?.update(dt);
    if (v.current && v.current.getClip() && !v.current.isRunning() && v.current !== v.actions.death && !m.dead) {
      v.current = null;
      this.play(v, 'idle');
    }
  }
}
