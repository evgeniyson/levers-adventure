import {
  type AnimationAction,
  AnimationMixer,
  CircleGeometry,
  Color,
  Group,
  LoopOnce,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshLambertMaterial,
  type Object3D,
  Quaternion,
  type Texture,
  Vector3,
} from 'three';
import { dirDx, dirDy } from '../core/grid';
import { type Family, item } from '../game/items';
import type { PartyState } from '../game/party';
import { CELL, type PartyPose } from '../game/PartyMover';
import { extrudeSprite } from './extrude';
import type { HeroModel } from './heroModels';
import type { Column } from './spellFx';
import { disposeOwned, type ItemModels, modelExtent } from './itemModels';

/** The models are life-size; a little smaller sits better in 2 m corridors and doors. */
const HERO_SCALE = 0.88;
/** Half the width of a hero's shoulders (m): what a shot from the back row must pass beside. */
const HERO_RADIUS = 0.3;
/**
 * Formation slots in party order (0 front-left, 1 front-right, 2 back-left, 3 back-right):
 * metres to the side of the party's centre (in the open, in a doorway) and along its facing.
 * The back row stands wider, so the camera behind sees the front row between them.
 */
const SLOTS: readonly { side: number; tight: number; row: number }[] = [
  { side: -0.38, tight: -0.27, row: 0.45 },
  { side: 0.38, tight: 0.27, row: 0.45 },
  { side: -0.6, tight: -0.3, row: -0.52 },
  { side: 0.6, tight: 0.3, row: -0.52 },
];
/** Walking speed (m/s) of the walk clip at its own pace; faster steps play it faster. */
const WALK_REF = 2.1;
const HURT_TIME = 0.35;
const HURT_RED = new Color(0.62, 0.05, 0.03);
const NO_GLOW = new Color(0, 0, 0);

const shadowMaterial = new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false });

// ------------------------------------------------------------------ held items

/**
 * How an item is held: a weapon raised, a bow upright, a shield on the arm, a scroll in the fist;
 * a 3D model of a small thing (an orb, a book, a bomb, a potion) stands on the palm.
 */
type Hold = 'blade' | 'bow' | 'shield' | 'scroll' | 'upright';

/**
 * Where to grab each icon (64×64 px, y down): the grip pixel, and the item's long axis (from the
 * handle end towards the tip). `size` is the icon's side in metres (before HERO_SCALE).
 */
interface Grip {
  hold: Hold;
  size: number;
  grip: [number, number];
  from: [number, number];
  to: [number, number];
}

/** Grips of the drawn icons (by icon name). */
const GRIPS: Readonly<Record<string, Grip>> = {
  sword: { hold: 'blade', size: 0.9, grip: [10, 44], from: [3, 48], to: [61, 15] },
  cursed_sword: { hold: 'blade', size: 0.92, grip: [10, 16], from: [3, 10], to: [58, 57] },
  axe: { hold: 'blade', size: 0.8, grip: [14, 47], from: [2, 55], to: [61, 16] },
  dagger: { hold: 'blade', size: 0.42, grip: [52, 14], from: [61, 8], to: [2, 51] },
  bow: { hold: 'bow', size: 0.95, grip: [37, 38], from: [4, 59], to: [61, 6] },
  shield: { hold: 'shield', size: 0.6, grip: [32, 32], from: [32, 60], to: [32, 2] },
  scroll: { hold: 'scroll', size: 0.34, grip: [31, 32], from: [5, 11], to: [59, 48] },
};

/**
 * Grips by item family, for every other icon. They follow the icon convention: long things lie
 * on the diagonal, handle bottom-left (7, 57) and tip top-right (57, 7); short ones (daggers,
 * wands) sit in the middle third of it; shields, orbs and books stand upright.
 */
const DIAG = { from: [7, 57], to: [57, 7] } as const satisfies Pick<Grip, 'from' | 'to'>;
const SHORT = { from: [15, 49], to: [49, 15] } as const satisfies Pick<Grip, 'from' | 'to'>;
const UPRIGHT = { from: [32, 60], to: [32, 4] } as const satisfies Pick<Grip, 'from' | 'to'>;
const g = (hold: Hold, size: number, grip: [number, number], axis: Pick<Grip, 'from' | 'to'>): Grip => ({
  hold,
  size,
  grip,
  from: [...axis.from],
  to: [...axis.to],
});
const FAMILY_GRIPS: Partial<Record<Family, Grip>> = {
  sword: g('blade', 0.9, [13, 51], DIAG),
  greatsword: g('blade', 1.2, [13, 51], DIAG),
  axe: g('blade', 0.85, [16, 48], DIAG),
  greataxe: g('blade', 1.1, [19, 45], DIAG),
  hammer: g('blade', 0.85, [16, 48], DIAG),
  maul: g('blade', 1.1, [19, 45], DIAG),
  mace: g('blade', 0.8, [17, 47], DIAG),
  spear: g('blade', 1.45, [24, 40], DIAG),
  pickaxe: g('blade', 0.85, [16, 48], DIAG),
  staff: g('blade', 1.4, [24, 40], DIAG),
  crossbow: g('blade', 0.8, [22, 42], DIAG),
  dagger: g('blade', 0.6, [20, 44], SHORT),
  parry: g('blade', 0.6, [20, 44], SHORT),
  knives: g('blade', 0.55, [20, 44], SHORT),
  throwing_axe: g('blade', 0.6, [20, 44], { from: [13, 51], to: [51, 13] }),
  wand: g('blade', 0.6, [24, 40], SHORT),
  bow: g('bow', 1.0, [41, 41], { from: [9, 55], to: [55, 9] }),
  longbow: g('bow', 1.25, [42, 42], { from: [5, 59], to: [59, 5] }),
  shield: g('shield', 0.62, [32, 32], UPRIGHT),
  buckler: g('shield', 0.45, [32, 32], UPRIGHT),
  orb: g('scroll', 0.32, [32, 52], UPRIGHT),
  tome: g('scroll', 0.36, [32, 32], UPRIGHT),
  scroll: g('scroll', 0.34, [32, 33], { from: [13, 47], to: [51, 19] }),
  bomb: g('scroll', 0.3, [30, 40], UPRIGHT),
};
/** Anything else put in a hand (a potion, a loaf): held small in the fist. */
const DEFAULT_GRIP = g('scroll', 0.28, [32, 36], UPRIGHT);

function gripFor(id: string): Grip {
  const d = item(id);
  return GRIPS[d.icon] ?? (d.family && FAMILY_GRIPS[d.family]) ?? DEFAULT_GRIP;
}

/**
 * The pose of a held item in the hero's own frame (x to the hero's left, y up, z forward), for
 * the hand on side `side` (-1 right, +1 left): the item's long axis, the side its picture faces,
 * and where the grip sits relative to the hand. The camera looks from behind and above, so
 * pictures face back and up enough to read.
 */
function holdPose(hold: Hold, side: number): { dir: Vector3; face: Vector3; offset: Vector3 } {
  const toCamera = new Vector3(0, 0.55, -0.83);
  switch (hold) {
    case 'blade':
      // Raised, tip up and a little forward: clear of the walls ahead and readable from behind.
      return { dir: new Vector3(0.12 * side, 0.92, 0.38), face: toCamera, offset: new Vector3() };
    case 'bow':
      // Upright with the top limb leaning out, so it shows beside a cloak from behind.
      return { dir: new Vector3(side * 0.3, 1, 0.1), face: toCamera, offset: new Vector3(side * 0.05, 0, -0.04) };
    case 'shield':
      // On the forearm, facing out and back.
      return {
        dir: new Vector3(0, 1, 0.1),
        face: new Vector3(side * 0.8, 0.25, -0.55),
        offset: new Vector3(side * 0.07, 0.06, 0),
      };
    case 'scroll':
      // Held out beside the body, unrolled side up, so it reads from behind.
      return { dir: new Vector3(side * 0.55, 0.3, 0.75), face: new Vector3(0, 0.85, -0.5), offset: new Vector3(side * 0.04, 0, 0) };
    case 'upright':
      // Standing on the palm, leaning a little out and forward, its front to the camera.
      return { dir: new Vector3(side * 0.12, 1, 0.25), face: toCamera, offset: new Vector3(side * 0.02, 0, 0.03) };
  }
}

/** Matrix placing an icon (sprite-local XY, `size` wide) in a hand socket's frame. */
function holdMatrix(g: Grip, socketQ: Quaternion, side: number): Matrix4 {
  const px = (u: number) => (u / 64 - 0.5) * g.size;
  const py = (v: number) => (0.5 - v / 64) * g.size;
  // Sprite frame: long axis d, picture normal n (+Z), and p = n × d.
  const dS = new Vector3(px(g.to[0]) - px(g.from[0]), py(g.to[1]) - py(g.from[1]), 0).normalize();
  const nS = new Vector3(0, 0, 1);
  const pS = new Vector3().crossVectors(nS, dS);
  // The same frame wanted in socket space.
  const pose = holdPose(g.hold, side);
  const inv = socketQ.clone().invert();
  const dT = pose.dir.clone().normalize().applyQuaternion(inv);
  const nT = pose.face.clone().applyQuaternion(inv);
  nT.addScaledVector(dT, -nT.dot(dT)).normalize();
  const pT = new Vector3().crossVectors(nT, dT);
  const m = new Matrix4().makeBasis(pT, nT, dT).multiply(new Matrix4().makeBasis(pS, nS, dS).transpose());
  // Grip pixel on the socket, then the hold's offset.
  const grip = new Vector3(px(g.grip[0]), py(g.grip[1]), 0).applyMatrix4(m);
  const offset = pose.offset.applyQuaternion(inv);
  return m.setPosition(offset.sub(grip));
}

/** Worn gear and materials carried in a hand: their longest side squeezed into this range (m). */
const CARRY_MIN = 0.14;
const CARRY_MAX = 0.3;

/** How a 3D model is held: hand items life-size in their hold, anything else small on the palm. */
function modelHold(id: string, items: ItemModels): { hold: Hold; scale: number } {
  const hold = gripFor(id).hold;
  if (item(id).slot === 'hand') return { hold: hold === 'scroll' ? 'upright' : hold, scale: 1 };
  const extent = modelExtent(items.info(id)!);
  return { hold: 'upright', scale: Math.min(CARRY_MAX, Math.max(CARRY_MIN, extent)) / extent };
}

/** The model frame: the item along +Y, its picture side +Z, and p = n × d = -X (as the icon's). */
const MODEL_BASIS = new Matrix4().makeBasis(new Vector3(-1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, 1, 0)).transpose();

/** Matrix placing a 3D item model (origin at its grip) in a hand socket's frame. */
function modelMatrix(hold: Hold, scale: number, socketQ: Quaternion, side: number): Matrix4 {
  const pose = holdPose(hold, side);
  const inv = socketQ.clone().invert();
  const dT = pose.dir.clone().normalize().applyQuaternion(inv);
  const nT = pose.face.clone().applyQuaternion(inv);
  nT.addScaledVector(dT, -nT.dot(dT)).normalize();
  const pT = new Vector3().crossVectors(nT, dT);
  const m = new Matrix4().makeBasis(pT, nT, dT).multiply(MODEL_BASIS).scale(new Vector3(scale, scale, scale));
  return m.setPosition(pose.offset.applyQuaternion(inv));
}

// ---------------------------------------------------------------- hero views

/** Rotations (hero frame axis, radians) that fold a hero into a slumped kneel: unconscious. */
const KNEEL: readonly [bone: string, axis: Vector3, angle: number][] = [
  ['shinL', new Vector3(1, 0, 0), 1.5],
  ['shinR', new Vector3(1, 0, 0), 1.5],
  ['footL', new Vector3(1, 0, 0), 0.5],
  ['footR', new Vector3(1, 0, 0), 0.5],
  ['spine', new Vector3(1, 0, 0), 0.45],
  ['neck', new Vector3(1, 0, 0), 0.2],
  ['head', new Vector3(1, 0, 0), 0.4],
  ['upper_armL', new Vector3(1, 0, 0), 0.35],
  ['upper_armR', new Vector3(1, 0, 0), 0.35],
];

interface HeroView {
  index: number;
  model: HeroModel;
  /** At the hero's spot on the floor, turned to the party's facing. */
  root: Group;
  /** The model (leans and kneels inside root). */
  body: Object3D;
  material: MeshLambertMaterial;
  mixer: AnimationMixer;
  idle: AnimationAction;
  walk: AnimationAction;
  act: AnimationAction;
  /** Socket orientations in the hero's frame, in the reference (idle) pose. */
  socketQ: { R: Quaternion; L: Quaternion };
  /** What each hand shows (the item id, with `|3d` once its model is in), and the objects. */
  shown: [string | null, string | null];
  held: [Object3D | null, Object3D | null];
  /** Smoothed: walk blend, doorway squeeze, strafe turn, unconscious kneel. */
  walkW: number;
  squeeze: number;
  turn: number;
  ko: number;
  /** Drop that puts the knees on the floor when kneeling (model units). */
  kneelDrop: number;
  /** Seconds since the last hurt (flash and flinch), and the current action's speed/lunge. */
  hurtT: number;
  acting: boolean;
  lunge: number;
  lungeT: number;
}

/**
 * The four heroes, in 3D, walking in a 2×2 formation: front row ahead, back row behind,
 * following the party's moves with their own clips (idle, walk, interact), reacting to blows,
 * swinging their weapons and kneeling when knocked out.
 */
export class PartyView {
  readonly group = new Group();
  private readonly views: HeroView[] = [];
  private doors = new Set<string>();
  private interactor = 0;
  private readonly tmpQ = new Quaternion();
  private readonly tmpQ2 = new Quaternion();

  constructor(
    private readonly party: PartyState,
    models: ReadonlyMap<string, HeroModel>,
    private readonly icons: ReadonlyMap<string, Texture>,
    private readonly items: ItemModels,
  ) {
    this.group.name = 'party';
    party.heroes.forEach((h, i) => {
      const model = models.get(h.def.id);
      if (model) this.views.push(this.build(i, model));
    });
  }

  /** Door cells of the current floor (the formation closes up to pass through them). */
  setDoors(cells: Iterable<string>): void {
    this.doors = new Set(cells);
  }

  private build(index: number, model: HeroModel): HeroView {
    const body = model.scene;
    const root = new Group();
    root.scale.setScalar(HERO_SCALE);
    root.add(body);
    this.group.add(root);
    let material: MeshLambertMaterial | null = null;
    body.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) material = m.material as MeshLambertMaterial;
    });

    const shadow = new Mesh(new CircleGeometry(0.34, 16), shadowMaterial);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.012 / HERO_SCALE;
    shadow.renderOrder = -1;
    root.add(shadow);

    const mixer = new AnimationMixer(body);
    const idle = mixer.clipAction(model.idle);
    const walk = mixer.clipAction(model.walk);
    const act = mixer.clipAction(model.interact);
    act.setLoop(LoopOnce, 1);
    act.clampWhenFinished = true;
    for (const a of [idle, walk, act]) a.play();
    walk.setEffectiveWeight(0);
    act.setEffectiveWeight(0);

    // Reference pose for holding items: idle, a little into the loop.
    idle.setEffectiveWeight(1);
    idle.time = 0.5;
    mixer.update(0);
    body.updateMatrixWorld(true);
    const bodyQ = body.getWorldQuaternion(new Quaternion()).invert();
    const socketQ = {
      R: model.sockets.handR.getWorldQuaternion(new Quaternion()).premultiply(bodyQ),
      L: model.sockets.handL.getWorldQuaternion(new Quaternion()).premultiply(bodyQ),
    };
    const knee = body.getObjectByName('shinL');
    const kneelDrop = knee ? Math.max(0, body.worldToLocal(knee.getWorldPosition(new Vector3())).y - 0.07) : 0.4;

    // Heroes don't breathe in sync.
    idle.time = Math.random() * model.idle.duration;
    walk.time = Math.random() * model.walk.duration;

    return {
      index,
      model,
      root,
      body,
      material: material!,
      mixer,
      idle,
      walk,
      act,
      socketQ,
      shown: [null, null],
      held: [null, null],
      walkW: 0,
      squeeze: 0,
      turn: 0,
      ko: 0,
      kneelDrop,
      hurtT: HURT_TIME,
      acting: false,
      lunge: 0,
      lungeT: 1,
    };
  }

  // ---------------------------------------------------------------- reactions

  /** Where hero `i` stands, at chest height (world space). */
  heroPoint(i: number, out = new Vector3()): Vector3 {
    const v = this.views.find((x) => x.index === i);
    return v ? out.copy(v.root.position).setY(1.05) : out.set(0, 1, 0);
  }

  /** World position of hero `i`'s hand (0 right, 1 left): where shots leave from. */
  handPoint(i: number, hand: 0 | 1, out = new Vector3()): Vector3 {
    const v = this.views.find((x) => x.index === i);
    if (!v) return out.set(0, 1, 0);
    return (hand === 0 ? v.model.sockets.handR : v.model.sockets.handL).getWorldPosition(out);
  }

  /**
   * Where a spell leaves hero `i` (hand 0 right, 1 left), in world space: the tip of a staff or
   * wand held in that hand, else the hand, else the hero's chest; null if the hero is not shown.
   * Read it after update(), so it is this frame's pose.
   */
  castPoint(i: number, hand: 0 | 1, out = new Vector3()): Vector3 | null {
    const v = this.views.find((x) => x.index === i);
    if (!v) return null;
    const id = this.party.heroes[i].hands[hand];
    const held = v.held[hand];
    const family = id ? item(id).family : undefined;
    if (id && held?.parent && (family === 'staff' || family === 'wand')) {
      // The held item's matrix is set by hand (no auto update), so three would leave its world
      // matrix at the last render's pose: take the socket as posed now and compose it here.
      const socket = held.parent;
      socket.updateWorldMatrix(true, false);
      held.matrixWorld.multiplyMatrices(socket.matrixWorld, held.matrix);
      return this.tipOf(id, v.shown[hand], out).applyMatrix4(held.matrixWorld);
    }
    const socket = hand === 0 ? v.model.sockets.handR : v.model.sockets.handL;
    return socket ? socket.getWorldPosition(out) : out.copy(v.root.position).setY(1.05);
  }

  /** The working end of a held staff or wand, in the held object's own frame. */
  private tipOf(id: string, shown: string | null, out: Vector3): Vector3 {
    const info = shown === `${id}|3d` ? this.items.info(id) : null;
    // The model: its top, a little down from the very end (where the crystal or knob sits).
    if (info) return out.set((info.min[0] + info.max[0]) / 2, info.max[1] - 0.06, (info.min[2] + info.max[2]) / 2);
    // The icon slab: the tip pixel of its long axis.
    const g = gripFor(id);
    return out.set((g.to[0] / 64 - 0.5) * g.size, (0.5 - g.to[1] / 64) * g.size, 0);
  }

  /**
   * Hero `i` as something a shot from behind must clear: where it stands, how tall it is now
   * (lower while knocked out) and its half-width, in world space; null if not shown.
   */
  column(i: number): Column | null {
    const v = this.views.find((x) => x.index === i);
    if (!v) return null;
    const p = v.root.position;
    return { x: p.x, z: p.z, top: (v.model.height - v.kneelDrop * v.ko) * HERO_SCALE, r: HERO_RADIUS };
  }

  /** Hero `i` was hit: red flash and a flinch. */
  hurt(i: number): void {
    const v = this.views.find((x) => x.index === i);
    if (v) v.hurtT = 0;
  }

  /** Hero `i` attacks: a quick swing (and a lunge for the front row). */
  attack(i: number): void {
    const v = this.views.find((x) => x.index === i);
    if (!v || this.party.heroes[i].hp <= 0) return;
    this.perform(v, 1.9);
    v.lunge = i < 2 ? 0.2 : 0.07;
    v.lungeT = 0;
  }

  /** Someone in front reaches out: a lever, a door, a chest, an item. */
  interact(): void {
    const order = [1, 0, 3, 2];
    for (let k = 0; k < order.length; k++) {
      const i = order[(this.interactor + k) % order.length];
      const v = this.views.find((x) => x.index === i);
      if (!v || this.party.heroes[i].hp <= 0) continue;
      this.perform(v, 1.25);
      // The front row takes turns.
      this.interactor = (this.interactor + 1) % 2;
      return;
    }
  }

  private perform(v: HeroView, speed: number): void {
    v.act.reset().play();
    v.act.timeScale = speed;
    v.acting = true;
  }

  // ------------------------------------------------------------------ update

  /** How much the formation must close up at (x, z): 1 in a doorway, 0 away from doors. */
  private narrowAt(x: number, z: number): number {
    const gx = Math.floor(x / CELL);
    const gy = Math.floor(z / CELL);
    let best = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!this.doors.has(`${gx + dx},${gy + dy}`)) continue;
        const d = Math.max(Math.abs((gx + dx + 0.5) * CELL - x), Math.abs((gy + dy + 0.5) * CELL - z));
        const t = Math.min(1, Math.max(0, (1.5 - d) / 0.75));
        best = Math.max(best, t * t * (3 - 2 * t));
      }
    }
    return best;
  }

  update(pose: PartyPose, dt: number): void {
    const fx = -Math.sin(pose.yaw);
    const fz = -Math.cos(pose.yaw);
    // The party's right (x, z) when facing (fx, fz).
    const rx = -fz;
    const rz = fx;
    const stepping = pose.motion === 'step';
    const turning = pose.motion === 'turn';
    for (const v of this.views) {
      const hero = this.party.heroes[v.index];
      const awake = hero.hp > 0;
      this.syncHands(v, hero.hands);

      // Where in the formation.
      const slot = SLOTS[v.index];
      const cx = pose.x + fx * slot.row;
      const cz = pose.z + fz * slot.row;
      v.squeeze = approach(v.squeeze, this.narrowAt(cx, cz), dt * 5);
      const lat = slot.side + (slot.tight - slot.side) * v.squeeze;
      let x = cx + rx * lat;
      let z = cz + rz * lat;
      if (pose.motion === 'bump') {
        const k = v.index < 2 ? 1 : 0.75;
        x += dirDx(pose.dir) * pose.push * k;
        z += dirDy(pose.dir) * pose.push * k;
      }
      v.lungeT = Math.min(1, v.lungeT + dt / 0.45);
      const lunge = v.lungeT < 1 ? Math.sin(v.lungeT * Math.PI) * v.lunge : 0;
      x += fx * lunge;
      z += fz * lunge;
      v.root.position.set(x, 0, z);

      // Facing: strafing heroes turn a little towards where they go.
      const turnTo = awake && stepping && (pose.rel === 1 || pose.rel === 3) ? (pose.rel === 1 ? -0.45 : 0.45) : 0;
      v.turn = approach(v.turn, turnTo, dt * 4);
      v.root.rotation.y = pose.yaw + Math.PI + v.turn;

      // Clips: idle, walk (by speed; backwards for back steps), the one-shot action on top.
      const moving = awake && (stepping || turning);
      v.walkW = approach(v.walkW, moving ? 1 : 0, dt * (moving ? 8 : 4));
      if (stepping) {
        const rate = Math.min(2.3, Math.max(0.9, pose.speed / WALK_REF));
        v.walk.timeScale = pose.rel === 2 ? -rate : rate;
      } else if (turning) v.walk.timeScale = 1.7;
      let e = 0;
      if (v.acting) {
        const t = v.act.time;
        const dur = v.model.interact.duration;
        if (t >= dur - 1e-3 || !awake) v.acting = false;
        else e = Math.min(1, t / 0.12, (dur - t) / 0.25);
      }
      v.idle.setEffectiveWeight((1 - e) * (1 - v.walkW));
      v.walk.setEffectiveWeight((1 - e) * v.walkW);
      v.act.setEffectiveWeight(e);
      v.mixer.update(dt);

      // Knocked out: kneel, slumped. Back up if healed.
      v.ko = approach(v.ko, awake ? 0 : 1, dt * (awake ? 1.5 : 2.2));
      if (v.ko > 0) this.kneel(v, easeInOut(v.ko));
      else v.body.position.y = 0;

      // Hurt: flash red, flinch back.
      v.hurtT += dt;
      const hurt = v.hurtT < HURT_TIME ? 1 - v.hurtT / HURT_TIME : 0;
      v.material.emissive.copy(NO_GLOW).lerp(HURT_RED, hurt);
      v.body.rotation.x = v.hurtT < HURT_TIME ? -0.2 * Math.sin((v.hurtT / HURT_TIME) * Math.PI) : 0;
    }
  }

  /** Bend the animated pose towards the kneel (k 0..1) and lower the body onto the knees. */
  private kneel(v: HeroView, k: number): void {
    const body = v.body;
    body.position.y = -v.kneelDrop * k;
    body.updateMatrixWorld(true);
    const bodyInv = body.getWorldQuaternion(this.tmpQ2).invert();
    for (const [name, axis, angle] of KNEEL) {
      const bone = body.getObjectByName(name);
      if (!bone?.parent) continue;
      // Parent frame relative to the hero's frame; rotate about `axis` given in the hero's frame.
      const parent = bone.parent.getWorldQuaternion(this.tmpQ).premultiply(bodyInv);
      const delta = new Quaternion().setFromAxisAngle(axis, angle * k);
      const local = parent.clone().invert().multiply(delta).multiply(parent);
      bone.quaternion.premultiply(local);
      bone.updateMatrixWorld(true);
    }
  }

  /**
   * Show the items in the hero's hands (rebuilt when they change). An item with a 3D model shows
   * its icon as a voxel slab until the model has loaded, then the model.
   */
  private syncHands(v: HeroView, hands: readonly (string | null)[]): void {
    for (const h of [0, 1] as const) {
      const id = hands[h];
      const hasModel = !!id && this.items.has(id);
      const key = id && hasModel && this.items.ready(id) ? `${id}|3d` : id;
      // Ask for the model until it is in (a failed load is retried after a while).
      if (hasModel && key === id) void this.items.request(id);
      if (v.shown[h] === key) continue;
      v.shown[h] = key;
      const old = v.held[h];
      if (old) {
        old.removeFromParent();
        disposeOwned(old);
        v.held[h] = null;
      }
      if (!id) continue;
      // Hand 0 is the right hand, hand 1 the left.
      const side = h === 0 ? -1 : 1;
      const socketQ = h === 0 ? v.socketQ.R : v.socketQ.L;
      let held: Object3D | null = null;
      if (key !== id) {
        const { hold, scale } = modelHold(id, this.items);
        held = this.items.instance(id);
        held?.matrix.copy(modelMatrix(hold, scale, socketQ, side));
      } else {
        const grip = gripFor(id);
        const tex = this.icons.get(item(id).icon);
        if (tex) {
          held = extrudeSprite(tex, grip.size, grip.hold === 'shield' ? 0.06 : 0.045, 0.2);
          held.matrix.copy(holdMatrix(grip, socketQ, side));
        }
      }
      if (!held) continue;
      held.matrixAutoUpdate = false;
      held.traverse((o) => (o.frustumCulled = false));
      (h === 0 ? v.model.sockets.handR : v.model.sockets.handL).add(held);
      v.held[h] = held;
    }
  }

  dispose(): void {
    for (const v of this.views) {
      v.mixer.stopAllAction();
      for (const s of v.held) if (s) disposeOwned(s);
    }
  }
}

function approach(cur: number, target: number, step: number): number {
  const d = target - cur;
  return Math.abs(d) <= step ? target : cur + Math.sign(d) * step;
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}
