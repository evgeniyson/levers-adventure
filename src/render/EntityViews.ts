import {
  BoxGeometry,
  type BufferGeometry,
  CircleGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  type Raycaster,
  type Texture,
  type Vector3,
} from 'three';
import { type Dir, dirDx, dirDy } from '../core/grid';
import { CELL } from '../game/PartyMover';
import type { World } from '../game/World';
import { item } from '../game/items';
import type { TextureSet } from './assets';
import { WALL_HEIGHT } from './DungeonMesh';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { extrudeSprite } from './extrude';
import { C, type Part, partsMesh } from './models';

interface EntityView {
  id: string;
  root: Object3D;
  hitbox: Mesh | null;
  update(time: number, dt: number): void;
}

const hitMaterial = new MeshBasicMaterial({ visible: false });
const shadowMaterial = new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false });

/** A box whose UVs are projected from its position, so textures keep the walls' scale. */
function texturedBox(size: [number, number, number], pos: [number, number, number]): BufferGeometry {
  const g = new BoxGeometry(...size).toNonIndexed();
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

const FRAME: Part[] = [
  { s: [0.2, 2.0, 0.34], p: [-0.9, 1.0, 0], c: C.stoneDark },
  { s: [0.2, 2.0, 0.34], p: [0.9, 1.0, 0], c: C.stoneDark },
  { s: [2.0, 0.22, 0.34], p: [0, 1.89, 0], c: C.stoneDark },
];

/** Builds and animates 3D views for every dynamic object in the World. */
export class EntityViews {
  readonly group = new Group();
  private readonly views: EntityView[] = [];

  constructor(
    private readonly world: World,
    textures: TextureSet,
    private readonly icons: ReadonlyMap<string, Texture>,
  ) {
    this.group.name = 'entities';
    for (const [id] of world.doors) this.add(this.door(id));
    for (const [id] of world.switches) this.add(this.switchView(id));
    for (const [id] of world.plates) this.add(this.plate(id));
    for (const [id] of world.traps) this.add(this.trap(id));
    for (const [id] of world.chests) this.add(this.chest(id));
    for (const [id] of world.secrets) this.add(this.secret(id, textures));
    if (world.stairs) this.add(this.stairsView(textures));
    this.syncItems();
  }

  dispose(): void {
    this.group.traverse((o) => (o as Mesh).geometry?.dispose());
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
    const wallMesh = new Mesh(shade(mergeGeometries(walls)), new MeshLambertMaterial({ map: wallTex.map, normalMap: wallTex.normal, vertexColors: true }));
    const stepMesh = new Mesh(shade(mergeGeometries(steps)), new MeshLambertMaterial({ map: floorTex.map, normalMap: floorTex.normal, vertexColors: true }));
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

  private door(id: string): EntityView {
    const st = this.world.doors.get(id)!;
    const { x, y, kind } = st.def;
    const root = cellRoot(x, y, st.axis === 'x' ? 2 : 1);
    root.add(partsMesh(FRAME));
    const box = hitbox([1.8, 1.9, 0.5], [0, 0.95, 0]);
    box.userData.entityId = id;
    root.add(box);

    if (kind === 'gate') {
      const bars: Part[] = [];
      for (let i = 0; i < 8; i++) bars.push({ s: [0.06, 1.86, 0.06], p: [-0.7 + i * 0.2, 0.93, 0], c: C.iron });
      bars.push({ s: [1.62, 0.06, 0.09], p: [0, 0.5, 0], c: C.ironDark }, { s: [1.62, 0.06, 0.09], p: [0, 1.32, 0], c: C.ironDark });
      for (let i = 0; i < 8; i++) bars.push({ s: [0.04, 0.08, 0.04], p: [-0.7 + i * 0.2, -0.02, 0], c: C.ironDark });
      const gate = partsMesh(bars);
      root.add(gate);
      gate.position.y = st.open ? 1.75 : 0;
      return {
        id,
        root,
        hitbox: box,
        update: (_t, dt) => {
          gate.position.y = approach(gate.position.y, st.open ? 1.75 : 0, st.open ? 1.4 : 2.6, dt);
        },
      };
    }

    const planks: Part[] = [];
    for (let i = 0; i < 6; i++) {
      planks.push({ s: [0.262, 1.78, 0.07], p: [0.1333 + i * 0.2667, 0.89, 0], c: i % 2 ? C.wood : C.woodDark });
    }
    planks.push({ s: [1.6, 0.09, 0.11], p: [0.8, 0.35, 0], c: C.ironDark }, { s: [1.6, 0.09, 0.11], p: [0.8, 1.45, 0], c: C.ironDark });
    planks.push({ s: [0.07, 0.14, 0.16], p: [1.38, 0.95, 0], c: C.iron });
    const panel = partsMesh(planks);
    const lockPlate = partsMesh([{ s: [0.12, 0.2, 0.13], p: [1.38, 0.72, 0], c: C.gold }]);
    const hinge = new Group();
    hinge.position.set(-0.8, 0, 0);
    hinge.add(panel, lockPlate);
    root.add(hinge);
    const openAngle = -1.7;
    hinge.rotation.y = st.open ? openAngle : 0;
    return {
      id,
      root,
      hitbox: box,
      update: (_t, dt) => {
        hinge.rotation.y = approach(hinge.rotation.y, st.open ? openAngle : 0, 3.2, dt);
        lockPlate.visible = st.locked;
      },
    };
  }

  // ------------------------------------------------------- levers/buttons

  private switchView(id: string): EntityView {
    const st = this.world.switches.get(id)!;
    const root = wallRoot(st.def.x, st.def.y, st.def.side);
    if (st.def.type === 'lever') {
      root.add(
        partsMesh([
          { s: [0.26, 0.38, 0.05], p: [0, 1.1, 0.025], c: C.ironDark },
          { s: [0.06, 0.28, 0.02], p: [0, 1.1, 0.055], c: C.void },
          { s: [0.1, 0.08, 0.08], p: [0, 1.1, 0.07], c: C.iron },
        ]),
      );
      const handle = new Group();
      handle.position.set(0, 1.1, 0.08);
      handle.add(
        partsMesh([
          { s: [0.045, 0.34, 0.045], p: [0, 0.17, 0], c: C.woodDark },
          { s: [0.09, 0.09, 0.09], p: [0, 0.36, 0], c: C.red },
        ]),
      );
      root.add(handle);
      const up = 0.45;
      const down = Math.PI - 0.45;
      handle.rotation.x = st.on ? down : up;
      const box = hitbox([0.7, 0.9, 0.6], [0, 1.1, 0.3]);
      box.userData.entityId = id;
      root.add(box);
      return {
        id,
        root,
        hitbox: box,
        update: (_t, dt) => {
          handle.rotation.x = approach(handle.rotation.x, st.on ? down : up, 9, dt);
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
      },
    };
  }

  // ------------------------------------------------------- plates & traps

  private plate(id: string): EntityView {
    const st = this.world.plates.get(id)!;
    const root = cellRoot(st.def.x, st.def.y, 0);
    root.add(partsMesh([{ s: [1.16, 0.03, 1.16], p: [0, 0.015, 0], c: C.void }]));
    const top = partsMesh([{ s: [1.04, 0.06, 1.04], p: [0, 0.03, 0], c: C.stone }]);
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
    root.add(
      partsMesh([
        { s: [1.04, 0.06, 0.68], p: [0, 0.03, 0], c: C.woodDark },
        { s: [1.0, 0.46, 0.64], p: [0, 0.27, 0], c: C.wood },
        { s: [0.07, 0.48, 0.66], p: [-0.33, 0.26, 0], c: C.iron },
        { s: [0.07, 0.48, 0.66], p: [0.33, 0.26, 0], c: C.iron },
        { s: [0.9, 0.02, 0.54], p: [0, 0.495, 0], c: C.void },
      ]),
    );
    const lid = new Group();
    lid.position.set(0, 0.5, -0.32);
    lid.add(
      partsMesh([
        { s: [1.0, 0.18, 0.64], p: [0, 0.09, 0.32], c: C.wood },
        { s: [0.07, 0.2, 0.66], p: [-0.33, 0.09, 0.32], c: C.iron },
        { s: [0.07, 0.2, 0.66], p: [0.33, 0.09, 0.32], c: C.iron },
      ]),
    );
    const lock = partsMesh([{ s: [0.14, 0.16, 0.05], p: [0, 0.02, 0.655], c: C.gold }]);
    lid.add(lock);
    root.add(lid);
    const box = hitbox([1.3, 1.0, 1.0], [0, 0.5, 0]);
    box.userData.entityId = id;
    root.add(box);
    const openAngle = -1.95;
    lid.rotation.x = st.open ? openAngle : 0;
    return {
      id,
      root,
      hitbox: box,
      update: (_t, dt) => {
        lid.rotation.x = approach(lid.rotation.x, st.open ? openAngle : 0, 4, dt);
      },
    };
  }

  // --------------------------------------------------------------- secret

  private secret(id: string, textures: TextureSet): EntityView {
    const st = this.world.secrets.get(id)!;
    const cell = this.world.dungeon.cell(st.def.x, st.def.y);
    const tex = textures.get(cell.secret!)!;
    const geo = new BoxGeometry(CELL, WALL_HEIGHT, CELL, 4, 8, 4);
    // Darken towards floor and ceiling like the baked walls around it.
    const pos = geo.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const h = pos.getY(i) + WALL_HEIGHT / 2;
      const a = (1 - 0.55 * Math.exp(-h / 0.32)) * (1 - 0.4 * Math.exp(-(WALL_HEIGHT - h) / 0.32));
      col.set([a, a, a], i * 3);
    }
    geo.setAttribute('color', new Float32BufferAttribute(col, 3));
    const mesh = new Mesh(geo, new MeshLambertMaterial({ map: tex.map, normalMap: tex.normal, vertexColors: true }));
    const [cx, cz] = cellCentre(st.def.x, st.def.y);
    const root = new Group();
    root.position.set(cx, 0, cz);
    mesh.position.y = WALL_HEIGHT / 2;
    root.add(mesh);
    let sink = st.open ? 1 : 0;
    return {
      id,
      root,
      hitbox: null,
      update: (time, dt) => {
        const target = st.open ? 1 : 0;
        const moving = sink !== target;
        sink = approach(sink, target, 0.6, dt);
        mesh.position.y = WALL_HEIGHT / 2 - sink * (WALL_HEIGHT + 0.02);
        mesh.position.x = moving ? Math.sin(time * 60) * 0.012 : 0;
        mesh.visible = sink < 1;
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
    const tex = this.icons.get(item(itemId).icon)!;
    const root = new Group();
    const [cx, cz] = cellCentre(x, y);
    const n = [...this.itemViews.values()].filter((v) => v.root.userData.cell === `${x},${y}`).length;
    root.userData.cell = `${x},${y}`;
    root.position.set(cx + (n % 2 ? 0.35 : 0) - (n > 1 ? 0.35 : 0), 0, cz + (n > 0 ? 0.3 : 0));
    const sprite = extrudeSprite(tex, 0.52, 0.06);
    root.add(sprite);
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
        sprite.position.y = 0.36 + Math.sin(time * 2 + phase) * 0.04;
        sprite.rotation.y = time * 1.1 + phase;
        shadow.scale.setScalar(1 - Math.sin(time * 2 + phase) * 0.08);
      },
    };
  }
}
