import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NearestFilter,
  type Object3D,
  Plane,
  type Raycaster,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from 'three';
import { DIRS, type Dir, dirDx, dirDy, hash2, opposite } from '../core/grid';
import { CELL } from '../game/PartyMover';
import type { World } from '../game/World';
import { item } from '../game/items';
import { WALL_NODES } from '../game/loot';
import type { StationKind } from '../game/recipes';
import type { TextureSet } from './assets';
import { capLook, capMatrix, columnTint, instancedGeometry, tintColor, WALL_HEIGHT, wallAoMask, wallLook, wallMatrix } from './DungeonMesh';
import { cutScale, cutShrink } from './cutaway';
import { capTiles, type EnvKit, envMaterial, wallFamily } from './envKit';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { extrudeSprite } from './extrude';
import { disposeOwned, type ItemModels } from './itemModels';
import { C, type Part, partsMesh } from './models';
import { type PropSet, PropPose, propMaterial } from './propModels';
import { containerGeometry, NODE_GLOW, nodeGeometry, STATION_GLOW, stationGeometry, TALL_CONTAINERS, voxelMat } from './decorModels';
import { glow } from './Torches';

/** Where items lie in a cell: the first in the middle, the rest around it. */
const ITEM_SPOTS: readonly [number, number][] = [[0, 0], [0.42, 0.3], [-0.42, 0.3], [0.38, -0.36], [-0.38, -0.36], [0, 0.5], [0, -0.5], [0.55, 0], [-0.55, 0]];

/** The Ash Vault chest is 1.14 m wide; a touch smaller sits better in a 2 m cell. */
const CHEST_SCALE = 0.9;

interface EntityView {
  id: string;
  root: Object3D;
  hitbox: Mesh | null;
  update(time: number, dt: number): void;
}

const hitMaterial = new MeshBasicMaterial({ visible: false });
const shadowMaterial = new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false });

/** A box whose UVs are projected from its position, so textures keep the walls' scale. */
function texturedBox(size: [number, number, number], pos: [number, number, number], heightSegments = 1): BufferGeometry {
  const g = new BoxGeometry(size[0], size[1], size[2], 1, heightSegments, 1).toNonIndexed();
  g.translate(...pos);
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const [u, v] = ay > 0.5 ? [p.getX(i), p.getZ(i)] : ax > 0.5 ? [p.getZ(i), p.getY(i)] : [p.getX(i), p.getY(i)];
    uv.setXY(i, u / CELL, v / WALL_HEIGHT);
  }
  return g;
}

/**
 * The pressure plate's slab: a worn stone face with a bevelled rim and a carved ring and rune,
 * drawn as 24 px of pixel art (the camera looks straight down on plates the party stands on).
 */
let plateMaterials: MeshLambertMaterial[] | null = null;
function plateSlabMaterials(): MeshLambertMaterial[] {
  if (plateMaterials) return plateMaterials;
  const N = 24;
  const canvas = document.createElement('canvas');
  canvas.width = N;
  canvas.height = N;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(N, N);
  const mid = (N - 1) / 2;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = x - mid;
      const dy = y - mid;
      const ring = Math.abs(Math.hypot(dx, dy) - 7.2) < 0.75;
      const rune = Math.abs(dx) + Math.abs(dy) === 3 || (Math.abs(dx) < 0.6 && Math.abs(dy) < 2.6);
      let k = 0.88 + hash2(x, y, 41) * 0.2;
      if (x === 0 || y === 0 || x === N - 1 || y === N - 1) k = 0.42;
      else if (x === 1 || y === 1) k *= 1.22;
      else if (x === N - 2 || y === N - 2) k *= 0.72;
      else if (ring || rune) k = 0.38 + hash2(x, y, 42) * 0.08;
      const o = (y * N + x) * 4;
      img.data[o] = Math.min(255, 86 * k);
      img.data[o + 1] = Math.min(255, 81 * k);
      img.data[o + 2] = Math.min(255, 72 * k);
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.magFilter = NearestFilter;
  tex.minFilter = NearestFilter;
  tex.generateMipmaps = false;
  const side = new MeshLambertMaterial({ color: 0x3f3b35 });
  // BoxGeometry groups: +x, -x, +y (top), -y, +z, -z.
  plateMaterials = [side, side, new MeshLambertMaterial({ map: tex }), side, side, side];
  return plateMaterials;
}

function hitbox(size: [number, number, number], pos: [number, number, number]): Mesh {
  const m = new Mesh(new BoxGeometry(...size), hitMaterial);
  m.position.set(...pos);
  return m;
}

/** Move `cur` toward `target` at `speed` units per second. */
function approach(cur: number, target: number, speed: number, dt: number): number {
  const d = target - cur;
  const step = speed * dt;
  return Math.abs(d) <= step ? target : cur + Math.sign(d) * step;
}

function cellCentre(x: number, y: number): [number, number] {
  return [(x + 0.5) * CELL, (y + 0.5) * CELL];
}

/** Root for a wall-mounted prop: origin on the wall face centre, local +Z into the cell. */
function wallRoot(x: number, y: number, side: Dir): Group {
  const g = new Group();
  const nx = -dirDx(side);
  const nz = -dirDy(side);
  const [cx, cz] = cellCentre(x, y);
  g.position.set(cx - nx * (CELL / 2), 0, cz - nz * (CELL / 2));
  g.rotation.y = Math.atan2(nx, nz);
  return g;
}

/** Root for a prop that sits in a cell and faces direction `facing` with its local +Z. */
function cellRoot(x: number, y: number, facing: Dir): Group {
  const g = new Group();
  const [cx, cz] = cellCentre(x, y);
  g.position.set(cx, 0, cz);
  g.rotation.y = Math.atan2(dirDx(facing), dirDy(facing));
  return g;
}

/** Builds and animates 3D views for every dynamic object in the World. */
export class EntityViews {
  readonly group = new Group();
  private readonly views: EntityView[] = [];
  private fromStart: Int32Array | null = null;
  /** Materials made for this floor only (textured with its walls). */
  private readonly ownMaterials: MeshLambertMaterial[] = [];

  private ownMaterial(params: ConstructorParameters<typeof MeshLambertMaterial>[0]): MeshLambertMaterial {
    const m = new MeshLambertMaterial(params);
    this.ownMaterials.push(m);
    return m;
  }

  constructor(
    private readonly world: World,
    textures: TextureSet,
    private readonly icons: ReadonlyMap<string, Texture>,
    private readonly props: PropSet,
    private readonly kit: EnvKit,
    private readonly items: ItemModels,
  ) {
    this.group.name = 'entities';
    for (const [id] of world.doors) this.add(this.door(id));
    for (const [id] of world.switches) this.add(this.switchView(id));
    for (const [id] of world.plates) this.add(this.plate(id));
    for (const [id] of world.traps) this.add(this.trap(id));
    for (const [id] of world.chests) this.add(this.chest(id));
    for (const [id] of world.secrets) this.add(this.secret(id));
    for (const [id] of world.containers) this.add(this.containerView(id));
    for (const [id] of world.nodes) this.add(this.nodeView(id));
    for (const [id] of world.stations) this.add(this.stationView(id));
    if (world.stairs) this.add(this.stairsView(textures));
    this.syncItems();
  }

  /** Glowing workstations: where their light sits and its colour (for the light pool). */
  readonly stationLights: { pos: Vector3; color: number; kind: StationKind }[] = [];

  private readonly ownSprites: SpriteMaterial[] = [];

  /** An additive glow sprite of this floor. */
  private glowSprite(color: number, opacity: number, size: number): Sprite {
    const mat = new SpriteMaterial({ map: glow(), color, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity });
    this.ownSprites.push(mat);
    const s = new Sprite(mat);
    s.scale.setScalar(size);
    return s;
  }

  /** Free this floor's own geometry and materials (prop models are shared and stay loaded). */
  dispose(): void {
    this.group.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh || m.userData.shared) return;
      m.geometry.dispose();
      if ((m as InstancedMesh).isInstancedMesh) (m as InstancedMesh).dispose();
    });
    for (const m of this.ownMaterials) m.dispose();
    for (const m of this.ownSprites) m.dispose();
  }

  // ---------------------------------------------------------------- stairs

  /** A stairwell going down into darkness, steps descending away from where the party comes in. */
  private stairsView(textures: TextureSet): EntityView {
    const st = this.world.stairs!;
    const d = this.world.dungeon;
    const root = cellRoot(st.x, st.y, st.dir);
    // Shaft in the walls' stone, steps in the floor's.
    const around = ([0, 1, 2, 3] as Dir[]).map((k) => d.cell(st.x + dirDx(k), st.y + dirDy(k)).wall).find((w) => w);
    const wallTex = textures.get(around ?? 'brick')!;
    const floorTex = textures.get(d.cell(st.x, st.y).floor ?? 'cobble')!;
    const DEPTH = 2.6;
    const walls = [
      texturedBox([2, DEPTH, 0.1], [0, -DEPTH / 2, -0.95]),
      texturedBox([0.1, DEPTH, 2], [-0.95, -DEPTH / 2, 0]),
      texturedBox([0.1, DEPTH, 2], [0.95, -DEPTH / 2, 0]),
      texturedBox([2, DEPTH, 0.1], [0, -DEPTH / 2, 0.95]),
    ];
    const steps: BufferGeometry[] = [];
    const STEPS = 7;
    for (let k = 0; k < STEPS; k++) {
      // Each step lower and further from the entrance side (+Z); the last one runs into the dark.
      const y = -0.3 - k * 0.3;
      steps.push(texturedBox([1.8, 0.3, 0.3], [0, y - 0.15, 0.75 - k * 0.27]));
    }
    const shade = (g: BufferGeometry) => {
      // Darker the deeper it goes.
      const pos = g.getAttribute('position');
      const col = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const a = Math.max(0.04, Math.exp(pos.getY(i) / 0.9));
        col.set([a, a, a], i * 3);
      }
      g.setAttribute('color', new Float32BufferAttribute(col, 3));
      return g;
    };
    const wallMesh = new Mesh(shade(mergeGeometries(walls)), this.ownMaterial({ map: wallTex.map, normalMap: wallTex.normal, vertexColors: true }));
    const stepMesh = new Mesh(shade(mergeGeometries(steps)), this.ownMaterial({ map: floorTex.map, normalMap: floorTex.normal, vertexColors: true }));
    root.add(wallMesh, stepMesh);
    const glow = new Mesh(new BoxGeometry(1.8, 0.02, 1.8), new MeshBasicMaterial({ color: 0x6a1a08, transparent: true, opacity: 0.55, depthWrite: false }));
    glow.position.y = -DEPTH + 0.05;
    root.add(glow);
    const box = hitbox([1.8, 0.6, 1.8], [0, 0.1, 0]);
    box.userData.entityId = 'stairs';
    root.add(box);
    return {
      id: 'stairs',
      root,
      hitbox: box,
      update: (time) => {
        glow.material.opacity = 0.45 + Math.sin(time * 1.3) * 0.12;
      },
    };
  }

  private add(v: EntityView): void {
    this.views.push(v);
    this.group.add(v.root);
  }

  /** Ids of tappable objects under the ray, nearest first. */
  pick(raycaster: Raycaster): string[] {
    const boxes = this.views.filter((v) => v.hitbox && v.root.visible).map((v) => v.hitbox!);
    const ids: string[] = [];
    for (const hit of raycaster.intersectObjects(boxes, false)) {
      const id = hit.object.userData.entityId as string;
      if (!ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  update(time: number, dt: number, eye?: Vector3): void {
    this.syncItems();
    for (const v of this.views) {
      if (eye) {
        const near = v.root.position.distanceToSquared(eye) < 24 * 24;
        // Picked-up items stay hidden; everything else just hides when far.
        v.root.visible = near && !(v.root.userData.picked as boolean);
        if (!v.root.visible) continue;
      }
      v.update(time, dt);
    }
  }

  // ---------------------------------------------------------------- doors

  /** Steps from the floor's start to every cell (doors counted as open), -1 where unreachable. */
  private startDistance(): Int32Array {
    if (this.fromStart) return this.fromStart;
    const d = this.world.dungeon;
    const dist = new Int32Array(d.width * d.height).fill(-1);
    const { x, y } = this.world.start;
    const queue = [x, y];
    dist[y * d.width + x] = 0;
    for (let i = 0; i < queue.length; i += 2) {
      const cx = queue[i];
      const cy = queue[i + 1];
      for (let k = 0; k < 4; k++) {
        const nx = cx + dirDx(k as Dir);
        const ny = cy + dirDy(k as Dir);
        if (!d.isWalkable(nx, ny) || dist[ny * d.width + nx] >= 0) continue;
        dist[ny * d.width + nx] = dist[cy * d.width + cx] + 1;
        queue.push(nx, ny);
      }
    }
    this.fromStart = dist;
    return dist;
  }

  /**
   * Doors show their front (iron bands, lock) to the side the party comes from: of the two
   * cells the door joins, the one closer to the floor's start.
   */
  private doorFacing(x: number, y: number, axis: 'x' | 'z'): Dir {
    const d = this.world.dungeon;
    const dist = this.startDistance();
    const at = (cx: number, cy: number) => (d.inBounds(cx, cy) && dist[cy * d.width + cx] >= 0 ? dist[cy * d.width + cx] : Infinity);
    if (axis === 'x') return at(x, y - 1) < at(x, y + 1) ? 0 : 2;
    return at(x - 1, y) < at(x + 1, y) ? 3 : 1;
  }

  private door(id: string): EntityView {
    const st = this.world.doors.get(id)!;
    const { x, y, kind } = st.def;
    const facing = this.doorFacing(x, y, st.axis);
    const root = cellRoot(x, y, facing);
    const model = this.props.get(kind === 'gate' ? 'gate' : 'door')!;
    // The stone frame is 2.4 m tall: shrink it to the 2 m walls, keeping the voxels square.
    const k = WALL_HEIGHT / model.size.y;
    const body = model.template.clone();
    body.scale.setScalar(k);
    root.add(body);
    root.add(this.jambs(x, y, facing, (model.size.x * k) / 2));
    const box = hitbox([1.8, 1.9, 0.5], [0, 0.95, 0]);
    box.userData.entityId = id;
    root.add(box);
    // A raised portcullis would stick out of the frame (there is no ceiling to hide it in): cut
    // it off at the top of the frame.
    const clip = new Plane(new Vector3(0, -1, 0), WALL_HEIGHT + 0.01);
    if (kind === 'gate') {
      const mat = propMaterial.clone();
      mat.clippingPlanes = [clip];
      this.ownMaterials.push(mat);
      body.traverse((o) => {
        const m = o as Mesh;
        if (m.isMesh && m.material === propMaterial) m.material = mat;
      });
    }
    const [cx, cz] = cellCentre(x, y);

    const pose = new PropPose(body, model.clip);
    let p = st.open ? 1 : 0;
    pose.set(p);
    // Gates rise slowly and drop fast; doors swing in about half a second.
    const [openSpeed, closeSpeed] = kind === 'gate' ? [0.8, 1.5] : [1.9, 1.9];
    return {
      id,
      root,
      hitbox: box,
      update: (_t, dt) => {
        p = approach(p, st.open ? 1 : 0, st.open ? openSpeed : closeSpeed, dt);
        pose.set(p);
        // Sinks with the walls when it is behind the party (the jambs do it in their shader).
        const s = cutScale(cx, cz);
        body.scale.set(k, k * s, k);
        box.scale.y = s;
        box.position.y = 0.95 * s;
        clip.constant = WALL_HEIGHT * s + 0.01;
      },
    };
  }

  /**
   * Stone columns between a door frame (narrower than a cell) and the corridor walls, so nothing
   * shows past a closed door: the kit's corner column, widened to fill the gap.
   */
  private jambs(x: number, y: number, facing: Dir, half: number): InstancedMesh {
    const d = this.world.dungeon;
    // The cells at the root's local -X and +X (local +X is (dy, -dx) of the facing direction).
    const px = dirDy(facing);
    const py = -dirDx(facing);
    const walls = [d.cell(x - px, y - py).wall, d.cell(x + px, y + py).wall];
    const inner = half - 0.02;
    const w = CELL / 2 - inner;
    const mesh = new InstancedMesh(instancedGeometry(this.kit.corner, 2), envMaterial(this.kit, 'wall'), 2);
    const anchor = mesh.geometry.getAttribute('cutAnchor');
    const [cx, cz] = cellCentre(x, y);
    const m = new Matrix4();
    [-1, 1].forEach((sign, i) => {
      m.makeScale(w / 0.3, 1, 1).setPosition(sign * (inner + w / 2), 0, -0.02);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, columnTint(walls[i] ?? walls[1 - i] ?? 'brick', 0.95));
      anchor.setXY(i, cx, cz);
    });
    mesh.frustumCulled = false;
    return mesh;
  }

  // ------------------------------------------------------- levers/buttons

  private switchView(id: string): EntityView {
    const st = this.world.switches.get(id)!;
    const root = wallRoot(st.def.x, st.def.y, st.def.side);
    // The wall it is set in: it shrinks away while that wall sinks behind the party.
    const [ax, az] = cellCentre(st.def.x + dirDx(st.def.side), st.def.y + dirDy(st.def.side));
    const fit = () => {
      const k = cutShrink(ax, az);
      root.scale.setScalar(Math.max(k, 1e-3));
      if (k < 0.01) root.visible = false;
    };
    if (st.def.type === 'lever') {
      const model = this.props.get('lever')!;
      const body = model.template.clone();
      // Mount centred 1.1 m up the wall, like the buttons.
      body.position.y = 1.1 - model.size.y / 2;
      root.add(body);
      const pose = new PropPose(body, model.clip);
      let p = st.on ? 1 : 0;
      pose.set(p);
      const box = hitbox([0.7, 0.9, 0.6], [0, 1.1, 0.3]);
      box.userData.entityId = id;
      root.add(box);
      return {
        id,
        root,
        hitbox: box,
        update: (_t, dt) => {
          p = approach(p, st.on ? 1 : 0, 4, dt);
          pose.set(p);
          fit();
        },
      };
    }
    // A loose-looking stone: findable, but not shouting.
    root.add(partsMesh([{ s: [0.24, 0.22, 0.03], p: [0, 1.15, 0.015], c: 0x2e2b28 }]));
    const knob = partsMesh([{ s: [0.17, 0.15, 0.07], p: [0, 1.15, 0.05], c: 0x55514a }]);
    root.add(knob);
    const box = hitbox([0.55, 0.55, 0.5], [0, 1.15, 0.25]);
    box.userData.entityId = id;
    root.add(box);
    let seen = st.uses;
    let pressT = 1;
    return {
      id,
      root,
      hitbox: box,
      update: (_t, dt) => {
        if (st.uses !== seen) {
          seen = st.uses;
          pressT = 0;
        }
        pressT = Math.min(1, pressT + dt * 2.5);
        knob.position.z = -0.045 * Math.sin(pressT * Math.PI);
        fit();
      },
    };
  }

  // ------------------------------------------------------- plates & traps

  private plate(id: string): EntityView {
    const st = this.world.plates.get(id)!;
    const root = cellRoot(st.def.x, st.def.y, 0);
    root.add(partsMesh([{ s: [1.16, 0.03, 1.16], p: [0, 0.015, 0], c: C.void }]));
    const top = new Mesh(new BoxGeometry(1.04, 0.06, 1.04).translate(0, 0.03, 0), plateSlabMaterials());
    root.add(top);
    return {
      id,
      root,
      hitbox: null,
      update: (_t, dt) => {
        top.position.y = approach(top.position.y, st.pressed ? -0.035 : 0, 0.3, dt);
      },
    };
  }

  private trap(id: string): EntityView {
    const st = this.world.traps.get(id)!;
    const root = cellRoot(st.def.x, st.def.y, 0);
    const plate: Part[] = [{ s: [1.2, 0.03, 1.2], p: [0, 0.015, 0], c: 0x3c3230 }];
    const spikes: Part[] = [];
    for (const i of [-1, 0, 1]) {
      for (const j of [-1, 0, 1]) {
        plate.push({ s: [0.11, 0.035, 0.11], p: [i * 0.36, 0.02, j * 0.36], c: C.void });
        spikes.push({ s: [0.07, 0.55, 0.07], p: [i * 0.36, 0.275, j * 0.36], c: C.iron });
        spikes.push({ s: [0.035, 0.1, 0.035], p: [i * 0.36, 0.6, j * 0.36], c: 0x8a8a90 });
      }
    }
    root.add(partsMesh(plate));
    const spikeMesh = partsMesh(spikes);
    spikeMesh.position.y = -0.7;
    root.add(spikeMesh);
    let seen = st.fired;
    let t = 9;
    return {
      id,
      root,
      hitbox: null,
      update: (_time, dt) => {
        if (st.fired !== seen) {
          seen = st.fired;
          t = 0;
        }
        t += dt;
        // shoot up fast, hold, sink back
        const y = t < 0.07 ? -0.7 + (t / 0.07) * 0.7 : t < 0.8 ? 0 : Math.max(-0.7, -(t - 0.8) * 1.4);
        spikeMesh.position.y = y;
      },
    };
  }

  // ---------------------------------------------------------------- chest

  private chest(id: string): EntityView {
    const st = this.world.chests.get(id)!;
    const root = cellRoot(st.def.x, st.def.y, st.def.facing);
    const model = this.props.get('chest')!;
    const body = model.template.clone();
    body.scale.setScalar(CHEST_SCALE);
    root.add(body);
    const box = hitbox([1.3, 1.0, 1.0], [0, 0.5, 0]);
    box.userData.entityId = id;
    root.add(box);
    const pose = new PropPose(body, model.clip);
    let p = st.open ? 1 : 0;
    pose.set(p);
    return {
      id,
      root,
      hitbox: box,
      update: (_t, dt) => {
        p = approach(p, st.open ? 1 : 0, 2, dt);
        pose.set(p);
      },
    };
  }

  // --------------------------------------------------------------- secret

  /**
   * A fake wall: kit wall panels on every face of the cell that can be seen, placed and shaded
   * exactly like the real walls around them. Sinks into the floor when opened.
   */
  private secret(id: string): EntityView {
    const st = this.world.secrets.get(id)!;
    const d = this.world.dungeon;
    const { x, y } = st.def;
    const family = wallFamily(d.cell(x, y).secret!);
    const faces = DIRS.filter((s) => !d.isSolid(x + dirDx(s), y + dirDy(s)));
    const [cx, cz] = cellCentre(x, y);
    const toLocal = new Matrix4().makeTranslation(-cx, 0, -cz);
    // Group faces by panel variant: one instanced mesh each.
    const byVariant = new Map<number, Dir[]>();
    for (const s of faces) {
      const v = wallLook(x, y, opposite(s)).variant;
      byVariant.set(v, [...(byVariant.get(v) ?? []), s]);
    }
    const panels = new Group();
    const m = new Matrix4();
    for (const [variant, list] of byVariant) {
      const mesh = new InstancedMesh(instancedGeometry(this.kit.walls[family][variant], list.length), envMaterial(this.kit, 'wall'), list.length);
      const mask = mesh.geometry.getAttribute('aoMask');
      const anchor = mesh.geometry.getAttribute('cutAnchor');
      list.forEach((s, i) => {
        anchor.setXY(i, cx, cz);
        // Seen from the open neighbour, this panel is that cell's wall on the opposite side.
        const ox = x + dirDx(s);
        const oy = y + dirDy(s);
        const back = opposite(s);
        mesh.setMatrixAt(i, m.multiplyMatrices(toLocal, wallMatrix(ox, oy, back)));
        mesh.setColorAt(i, tintColor(wallLook(x, y, back).tint));
        mask.setX(i, wallAoMask(d, ox, oy, back));
      });
      // Panels stay inside the cell's box; skip per-instance bounds.
      mesh.frustumCulled = false;
      panels.add(mesh);
    }
    // Its top, like the caps on the real walls around it.
    const cap = capTiles(this.kit, d.cell(x, y).secret!);
    const look = capLook(x, y);
    const top = new InstancedMesh(instancedGeometry(cap.tiles[look.variant], 1), envMaterial(this.kit, 'cap'), 1);
    top.setMatrixAt(0, m.multiplyMatrices(toLocal, capMatrix(x, y, cap.flipped)));
    top.setColorAt(0, tintColor(look.tint));
    top.geometry.getAttribute('cutAnchor').setXY(0, cx, cz);
    top.frustumCulled = false;
    panels.add(top);
    const root = new Group();
    root.position.set(cx, 0, cz);
    root.add(panels);
    let sink = st.open ? 1 : 0;
    const place = (time: number, moving: boolean) => {
      panels.position.y = -sink * (WALL_HEIGHT + 0.02);
      panels.position.x = moving ? Math.sin(time * 60) * 0.012 : 0;
      panels.visible = sink < 1;
    };
    place(0, false);
    return {
      id,
      root,
      hitbox: null,
      update: (time, dt) => {
        const target = st.open ? 1 : 0;
        const moving = sink !== target;
        sink = approach(sink, target, 0.6, dt);
        place(time, moving);
      },
    };
  }

  // ------------------------------------------------- containers & resources

  private containerView(id: string): EntityView {
    const st = this.world.containers.get(id)!;
    const { x, y, kind, facing } = st.def;
    const root = cellRoot(x, y, facing);
    let open = st.searched;
    const mesh = new Mesh(containerGeometry(kind, open), voxelMat);
    mesh.userData.shared = true;
    root.add(mesh);
    const box = hitbox([1.4, 1.1, 1.4], [0, 0.55, 0]);
    box.userData.entityId = id;
    root.add(box);
    const [cx, cz] = cellCentre(x, y);
    const tall = TALL_CONTAINERS.has(kind);
    return {
      id,
      root,
      hitbox: box,
      update: () => {
        if (st.searched !== open) {
          open = st.searched;
          mesh.geometry = containerGeometry(kind, open);
        }
        if (tall) mesh.scale.y = cutScale(cx, cz);
      },
    };
  }

  private nodeView(id: string): EntityView {
    const st = this.world.nodes.get(id)!;
    const { x, y, kind, side } = st.def;
    const root = wallRoot(x, y, side);
    const inWall = WALL_NODES.has(kind);
    const mesh = new Mesh(nodeGeometry(kind), voxelMat);
    mesh.userData.shared = true;
    // Growths on the floor shift a little along the wall, cell to cell.
    if (!inWall) mesh.position.x = (hash2(x, y, 81) - 0.5) * 0.5;
    root.add(mesh);
    const box = inWall ? hitbox([1.3, 1.3, 0.7], [0, 1.0, 0.35]) : hitbox([1.3, 0.7, 1.0], [0, 0.3, 0.5]);
    box.userData.entityId = id;
    root.add(box);
    const tint = NODE_GLOW[kind];
    const shine = tint ? this.glowSprite(tint, 0.35, inWall ? 1.3 : 0.9) : null;
    if (shine) {
      shine.position.set(mesh.position.x, inWall ? 1.0 : 0.25, inWall ? 0.25 : 0.35);
      root.add(shine);
    }
    // Veins sink with their wall; growths with their cell.
    const [ax, az] = inWall ? cellCentre(x + dirDx(side), y + dirDy(side)) : cellCentre(x, y);
    const phase = hash2(x, y, 82) * 6;
    return {
      id,
      root,
      hitbox: box,
      update: (time) => {
        if (st.gathered) {
          root.userData.picked = true;
          root.visible = false;
          return;
        }
        const k = cutScale(ax, az);
        mesh.scale.y = k;
        if (shine) {
          shine.visible = k > 0.5;
          shine.material.opacity = 0.3 + Math.sin(time * 1.7 + phase) * 0.08;
        }
      },
    };
  }

  private stationView(id: string): EntityView {
    const st = this.world.stations.get(id)!;
    const { x, y, kind, facing } = st.def;
    const root = cellRoot(x, y, facing);
    const mesh = new Mesh(stationGeometry(kind), voxelMat);
    mesh.userData.shared = true;
    root.add(mesh);
    const g = STATION_GLOW[kind];
    const shine = this.glowSprite(g.color, 0.5, g.size);
    shine.position.set(...g.at);
    root.add(shine);
    const box = hitbox([1.8, 1.6, 1.8], [0, 0.8, 0]);
    box.userData.entityId = id;
    root.add(box);
    root.updateMatrixWorld(true);
    this.stationLights.push({ pos: root.localToWorld(new Vector3(g.at[0], g.at[1] + 0.3, g.at[2] + 0.4)), color: g.color, kind });
    const [cx, cz] = cellCentre(x, y);
    let seen = st.uses;
    let flash = 0;
    return {
      id,
      root,
      hitbox: box,
      update: (time, dt) => {
        if (st.uses !== seen) {
          seen = st.uses;
          flash = 1;
        }
        flash = Math.max(0, flash - dt * 1.2);
        const k = cutScale(cx, cz);
        mesh.scale.y = k;
        shine.position.y = g.at[1] * k;
        shine.material.opacity = 0.42 + Math.sin(time * 3.1 + x) * 0.06 + Math.sin(time * 7.3 + y) * 0.04 + flash * 0.8;
        shine.scale.setScalar(g.size * (1 + flash * 0.7));
      },
    };
  }

  // ---------------------------------------------------------------- items

  private readonly itemViews = new Map<string, EntityView>();

  /** Create views for new floor items and hide picked-up ones. */
  private syncItems(): void {
    for (const [id, v] of this.itemViews) {
      if (!this.world.items.has(id) && !v.root.userData.picked) {
        v.root.userData.picked = true;
        v.root.visible = false;
      }
    }
    for (const [id, it] of this.world.items) {
      if (this.itemViews.has(id)) continue;
      const v = this.itemView(id, it.x, it.y, it.item);
      this.itemViews.set(id, v);
      this.add(v);
    }
  }

  private itemView(id: string, x: number, y: number, itemId: string): EntityView {
    const root = new Group();
    const [cx, cz] = cellCentre(x, y);
    // Several things in one cell spread out around its middle.
    const n = [...this.itemViews.values()].filter((v) => v.root.userData.cell === `${x},${y}` && !v.root.userData.picked).length;
    root.userData.cell = `${x},${y}`;
    const [ox, oz] = ITEM_SPOTS[n % ITEM_SPOTS.length];
    root.position.set(cx + ox, 0, cz + oz);
    // Bobs and turns; holds the icon as a voxel slab, or the item's 3D model once it has loaded.
    const spin = new Group();
    root.add(spin);
    let lift = 0.36;
    let shown: Object3D | null = null;
    let model = false;
    const showModel = () => {
      const posed = this.items.floorInstance(itemId);
      if (!posed) return;
      if (shown) {
        spin.remove(shown);
        disposeOwned(shown);
      }
      shown = posed.object;
      spin.add(shown);
      lift = Math.max(0.36, posed.halfHeight + 0.12);
      model = true;
    };
    const hasModel = this.items.has(itemId);
    if (hasModel && this.items.ready(itemId)) showModel();
    else {
      shown = extrudeSprite(this.icons.get(item(itemId).icon)!, 0.52, 0.06);
      spin.add(shown);
    }
    const shadow = new Mesh(new CircleGeometry(0.2, 12), shadowMaterial);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.012;
    root.add(shadow);
    const box = hitbox([0.9, 0.9, 0.9], [0, 0.42, 0]);
    box.userData.entityId = id;
    root.add(box);
    const phase = (x * 13 + y * 7) % 6;
    return {
      id,
      root,
      hitbox: box,
      update: (time) => {
        if (!root.visible) return;
        // Models load when the party first comes near.
        if (hasModel && !model) {
          if (this.items.ready(itemId)) showModel();
          else void this.items.request(itemId);
        }
        spin.position.y = lift + Math.sin(time * 2 + phase) * 0.04;
        spin.rotation.y = time * 1.1 + phase;
        shadow.scale.setScalar(1 - Math.sin(time * 2 + phase) * 0.08);
      },
    };
  }
}
