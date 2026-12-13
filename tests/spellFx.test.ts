import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Dir } from '../src/core/grid';
import { createParty } from '../src/game/party';
import { CELL } from '../src/game/PartyMover';
import { World, type WorldEvent } from '../src/game/World';
import {
  ARC_SEGMENTS,
  Bend,
  backRowLift,
  type Column,
  HEAD_STRIDE,
  headLayout,
  LightReach,
  type Opening,
  SPELL_FX,
  SPELL_PALETTE,
  SPELL_PROFILES,
  SpellFlight,
  SpellPath,
  spellColor,
  threadOpenings,
  trailLife,
  vrand,
} from '../src/render/spellFx';
import { Dungeon } from '../src/world/Dungeon';
import type { LevelDef } from '../src/world/level';

const C = CELL;

/** Fly a projectile at a fixed frame rate; record every trail sample handed out and its birth time. */
function fly(len: number, flight: number, fps: number, lift = 0) {
  const f = new SpellFlight().start(new Vector3(0, 1, 0), new Vector3(len, 1, 0), flight, lift);
  const samples: { i: number; d: number; born: number }[] = [];
  const dt = 1 / fps;
  let frames = 0;
  let endFrame = -1;
  while (frames < 10000) {
    frames++;
    const ended = f.step(dt, { trail: (i, d, age) => samples.push({ i, d, born: f.elapsed - age }) });
    if (ended) {
      endFrame = frames;
      break;
    }
  }
  return { f, samples, endFrame, dt };
}

describe('spell flight is independent of the frame rate', () => {
  it('a 4 C path at 0.045 C spacing hands out 88 samples at 30, 60 and 120 fps', () => {
    expect(SPELL_FX.trail.spacing).toBeCloseTo(0.045 * C, 9);
    const runs = [30, 60, 120].map((fps) => fly(4 * C, 0.06 + 0.045 * 4, fps));
    for (const r of runs) {
      expect(r.samples.length).toBe(88);
      expect(r.samples.map((s) => s.i)).toEqual([...Array(88).keys()]);
    }
    // Same positions, and every sample born when the head passed it (to rounding), at any rate.
    for (const r of runs) {
      r.samples.forEach((s, k) => {
        expect(s.d).toBeCloseTo(runs[0].samples[k].d, 9);
        expect(s.born).toBeCloseTo(s.d / r.f.speed, 9);
      });
    }
  });

  it('ends within one frame of its flight time', () => {
    for (const flight of [0.105, 0.24, 0.42]) {
      for (const fps of [30, 60, 120]) {
        const r = fly(8, flight, fps);
        const t = r.endFrame * r.dt;
        expect(t).toBeGreaterThanOrEqual(flight - 1e-9);
        expect(t - flight).toBeLessThan(r.dt);
        expect(r.f.travelled).toBe(r.f.path.length);
      }
    }
  });

  it('a slow frame hands out the whole stretch at once, the old samples already aged', () => {
    const f = new SpellFlight().start(new Vector3(), new Vector3(8, 0, 0), 0.4, 0);
    const ages: number[] = [];
    f.step(0.2, { trail: (_i, _d, age) => ages.push(age) });
    expect(ages.length).toBe(44);
    expect(ages[0]).toBeCloseTo(0.2 - 0.09 / 20, 9);
    expect(ages[ages.length - 1]).toBeGreaterThanOrEqual(0);
    expect(Math.min(...ages)).toBeGreaterThanOrEqual(0);
  });

  it('survives a zero-length path and a zero flight', () => {
    const p = new Vector3(3, 1, 3);
    const f = new SpellFlight().start(p, p.clone(), 0.2, 0);
    let n = 0;
    const ended = [f.step(0.1, { trail: () => n++ }), f.step(0.1, { trail: () => n++ })];
    expect(ended).toEqual([false, true]);
    expect(n).toBe(0);
    const out = new Vector3();
    expect(f.path.pointAt(f.travelled, out).toArray()).toEqual([3, 1, 3]);
    expect(f.path.directionAt(0, out).length()).toBeCloseTo(1, 9);
    const g = new SpellFlight().start(new Vector3(), new Vector3(1, 0, 0), 0, 0);
    expect(Number.isFinite(g.speed)).toBe(true);
    expect(g.step(1 / 60, { trail: () => {} })).toBe(true);
  });
});

describe('spell path', () => {
  it('measures the lifted arc and walks it evenly', () => {
    const path = new SpellPath().set(new Vector3(0, 1, 0), new Vector3(8, 1, 0), 0.6);
    expect(path.length).toBeGreaterThan(8);
    expect(path.uAt(0)).toBe(0);
    expect(path.uAt(path.length)).toBe(1);
    expect(path.uAt(path.length / 2)).toBeCloseTo(0.5, 6);
    const top = path.pointAt(path.length / 2, new Vector3());
    expect(top.y).toBeCloseTo(1.6, 6);
    expect(path.pointAt(0, new Vector3()).toArray()).toEqual([0, 1, 0]);
    expect(path.pointAt(path.length, new Vector3()).toArray()).toEqual([8, 1, 0]);
    // Equal steps of arc length are (nearly) equal steps in space.
    const a = new Vector3();
    const b = new Vector3();
    for (let k = 0; k < ARC_SEGMENTS; k++) {
      path.pointAt((k * path.length) / ARC_SEGMENTS, a);
      path.pointAt(((k + 1) * path.length) / ARC_SEGMENTS, b);
      expect(a.distanceTo(b)).toBeCloseTo(path.length / ARC_SEGMENTS, 2);
    }
  });
});

describe('preset and seeded look', () => {
  it('keeps the suggested ranges', () => {
    const H = SPELL_FX.head;
    expect(H.white).toBeGreaterThanOrEqual(12);
    expect(H.white).toBeLessThanOrEqual(20);
    expect(H.colored).toBeGreaterThanOrEqual(6);
    expect(H.colored).toBeLessThanOrEqual(10);
    expect(H.radius / C).toBeGreaterThanOrEqual(0.08);
    expect(H.radius / C).toBeLessThanOrEqual(0.12);
    expect(H.side[0] / C).toBeGreaterThanOrEqual(0.018);
    expect(H.side[1] / C).toBeLessThanOrEqual(0.043);
    expect(SPELL_FX.trail.spacing / C).toBeGreaterThanOrEqual(0.035);
    expect(SPELL_FX.trail.spacing / C).toBeLessThanOrEqual(0.055);
    expect(SPELL_FX.debris.size[0] / C).toBeGreaterThanOrEqual(0.02);
    expect(SPELL_FX.debris.size[1] / C).toBeLessThanOrEqual(0.05);
    expect(SPELL_FX.debris.life).toEqual([0.16, 0.32]);
    expect(SPELL_FX.halo.diameter / C).toBeGreaterThanOrEqual(0.32);
    expect(SPELL_FX.halo.diameter / C).toBeLessThanOrEqual(0.48);
    expect(SPELL_FX.halo.opacity).toBeGreaterThanOrEqual(0.14);
    expect(SPELL_FX.halo.opacity).toBeLessThanOrEqual(0.26);
    expect(SPELL_FX.light.distance / C).toBeGreaterThanOrEqual(1.2);
    expect(SPELL_FX.light.distance / C).toBeLessThanOrEqual(1.7);
    expect(SPELL_FX.light.decay).toBe(2);
    expect(SPELL_FX.light.hold).toBeGreaterThanOrEqual(0.04);
    expect(SPELL_FX.light.hold).toBeLessThanOrEqual(0.07);
    expect(SPELL_FX.light.fade).toBeGreaterThanOrEqual(0.12);
    expect(SPELL_FX.light.fade).toBeLessThanOrEqual(0.2);
    expect(SPELL_PROFILES.low.lights).toBe(1);
    expect(SPELL_PROFILES.normal.lights).toBe(2);
  });

  it('has a colour for every element, arcane for none', () => {
    expect(SPELL_PALETTE).toEqual({ arcane: 0xd68aff, frost: 0x71e5f0, fire: 0xff8357, shock: 0xffe67c, holy: 0xfff0ab, poison: 0x91d875 });
    expect(spellColor(null)).toBe(0xd68aff);
    expect(spellColor('frost')).toBe(0x71e5f0);
  });

  it('trail life: about 0.75 C of bright tail, clamped to 0.045–0.18 s', () => {
    expect(trailLife(0)).toBe(0.18);
    expect(trailLife(1000)).toBe(0.045);
    expect(trailLife(15)).toBeCloseTo((0.75 * C) / 15, 9);
  });

  it('the visual random numbers repeat for the same seed and do not touch Math.random', () => {
    const saved = Math.random;
    Math.random = () => {
      throw new Error('combat dice touched');
    };
    try {
      const a = Array.from({ length: 2000 }, (_, i) => vrand(42, i, 3));
      const b = Array.from({ length: 2000 }, (_, i) => vrand(42, i, 3));
      expect(a).toEqual(b);
      expect(Math.min(...a)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...a)).toBeLessThan(1);
      const mean = a.reduce((s, x) => s + x, 0) / a.length;
      expect(mean).toBeGreaterThan(0.45);
      expect(mean).toBeLessThan(0.55);
      expect(vrand(43, 0, 3)).not.toBe(vrand(42, 0, 3));
      expect(vrand(42, 0, 4)).not.toBe(vrand(42, 0, 3));
    } finally {
      Math.random = saved;
    }
  });

  it('lays out a fixed head: white inside, the coloured shell outside, sides in range', () => {
    const { white, colored } = SPELL_PROFILES.normal;
    const out = new Float32Array((white + colored) * HEAD_STRIDE);
    headLayout(7, white, colored, out);
    const again = new Float32Array(out.length);
    headLayout(7, white, colored, again);
    expect(again).toEqual(out);
    for (let j = 0; j < white + colored; j++) {
      const o = j * HEAD_STRIDE;
      const r = Math.hypot(out[o], out[o + 1], out[o + 2]);
      const side = out[o + 3];
      if (j < white) expect(r).toBeLessThanOrEqual(0.75 + 1e-6);
      else expect(r).toBeGreaterThanOrEqual(0.55 - 1e-6);
      expect(r).toBeLessThanOrEqual(1 + 1e-6);
      expect(side).toBeGreaterThanOrEqual(SPELL_FX.head.side[0] * 0.85 - 1e-6);
      expect(side).toBeLessThanOrEqual(SPELL_FX.head.side[1] + 1e-6);
    }
  });
});

describe('back-row arc', () => {
  // Party at the origin facing +x: front row 0.97 m ahead of the back row, shoulders 0.3 m wide.
  const from = new Vector3(-0.52, 1.25, 0.72);
  const front: Column[] = [
    { x: 0.45, z: -0.38, top: 1.55, r: 0.3 },
    { x: 0.45, z: 0.38, top: 1.55, r: 0.3 },
  ];
  it('stays straight when nobody is in the way', () => {
    expect(backRowLift(from, new Vector3(8, 0.95, 0))).toBe(0);
    expect(backRowLift(new Vector3(-0.52, 1.25, 3), new Vector3(8, 0.95, 3), front)).toBe(0);
  });

  it('carries the clump over a front-row head when there is room', () => {
    const to = new Vector3(3, 0.95, 0.5);
    const short = front.map((c) => ({ ...c, top: 1.45 }));
    const lift = backRowLift(from, to, short);
    expect(lift).toBeGreaterThan(0);
    expect(lift).toBeLessThanOrEqual(SPELL_FX.lift.back);
    // Where the path passes the front-right hero (projected on it), the clump's centre clears the head.
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const u = ((0.45 - from.x) * dx + (0.38 - from.z) * dz) / (dx * dx + dz * dz);
    expect(from.y + (to.y - from.y) * u + 4 * u * (1 - u) * lift).toBeCloseTo(1.45 + SPELL_FX.lift.clear, 6);
    // A taller one than there is room for: as high as allowed, no higher.
    const capped = backRowLift(from, to, front.map((c) => ({ ...c, top: 2.5 })));
    expect(capped).toBeCloseTo(Math.min(SPELL_FX.lift.back * Math.min(1, Math.hypot(dx, dz, to.y - from.y) / SPELL_FX.lift.full), SPELL_FX.lift.maxY - (from.y + to.y) / 2), 9);
  });

  it('arcs less on short shots, never over the walls, and under door tops', () => {
    const near = backRowLift(from, new Vector3(1.4, 0.95, 0.5), [{ x: 0.45, z: 0.38, top: 3, r: 0.3 }]);
    const far = backRowLift(from, new Vector3(12, 0.95, 0.5), [{ x: 0.45, z: 0.38, top: 3, r: 0.3 }]);
    expect(near).toBeLessThan(far);
    expect(far).toBeLessThanOrEqual(SPELL_FX.lift.back + 1e-9);
    const to = new Vector3(12, 0.95, 0.5);
    expect((from.y + to.y) / 2 + far).toBeLessThanOrEqual(SPELL_FX.lift.maxY + 1e-9);
    // Doorways on the way (frames across x at 3.1 and 6.7 m): the clump's centre passes each
    // frame's plane under the opening's top, keeping `inside` clear of it.
    for (const kind of ['wood', 'gate'] as const) {
      const w = SPELL_FX.doorway[kind];
      const doors: Opening[] = [3.1, 6.7].map((at) => ({ plane: 'x', at, mid: 0.5, half: w.half, top: w.top }));
      const lift = backRowLift(from, to, [{ x: 0.45, z: 0.38, top: 3, r: 0.3 }], doors);
      expect(lift).toBeGreaterThan(0);
      const path = new SpellPath().set(from, to, lift);
      for (const d of doors) {
        const u = (d.at - from.x) / (to.x - from.x);
        expect(path.at(u, new Vector3()).y).toBeLessThanOrEqual(w.top - SPELL_FX.lift.inside + 1e-9);
      }
    }
  });
});

describe('doorways on the line of fire', () => {
  const wood = SPELL_FX.doorway.wood;
  const lim = wood.half - SPELL_FX.lift.inside;
  // The lab's case: party right in front of the door at x = 11 (frame across x, opening centred
  // on z = 7); a back-row staff held out to the side, the target two cells beyond the door.
  const from = new Vector3(8.85, 1.466, 7.9);
  const to = new Vector3(17, 0.95, 7);
  const door: Opening = { plane: 'x', at: 11, mid: 7, half: wood.half, top: wood.top };
  const lateral = (path: SpellPath, at: number) => path.at((at - path.from.x) / (path.to.x - path.from.x), new Vector3()).z;

  it('bends a path that would hit the frame into the opening, and only as far as needed', () => {
    const straight = new SpellPath().set(from, to, 0);
    expect(Math.abs(lateral(straight, 11) - 7)).toBeGreaterThan(wood.half);
    const bend = threadOpenings(from, to, [door], new Bend());
    expect(bend.n).toBe(3);
    expect(bend.axis).toBe('z');
    const path = new SpellPath().set(from, to, 0, bend);
    expect(lateral(path, 11) - 7).toBeCloseTo(lim, 9);
    // The ends stay where they were: the staff tip and the body.
    expect(path.at(0, new Vector3()).distanceTo(from)).toBeLessThan(1e-12);
    expect(path.at(1, new Vector3()).distanceTo(to)).toBeLessThan(1e-12);
    expect(path.pointAt(path.length, new Vector3()).distanceTo(to)).toBeLessThan(1e-9);
    // Level through the doorway, and never further aside than the straight line.
    expect(bend.slope((11 - from.x) / (to.x - from.x))).toBeCloseTo(0, 9);
    for (let k = 0; k <= 50; k++) {
      const u = k / 50;
      const z = path.at(u, new Vector3()).z;
      expect(Math.abs(z - 7)).toBeLessThanOrEqual(Math.abs(straight.at(u, new Vector3()).z - 7) + 1e-9);
    }
  });

  it('leaves a path that already passes inside the opening alone', () => {
    const inner = threadOpenings(new Vector3(9.6, 0.9, 7.15), to, [door], new Bend());
    expect(inner.n).toBe(0);
    // Not on the way (behind the caster or past the target), or across the other axis: ignored.
    expect(threadOpenings(from, to, [{ ...door, at: 8 }, { ...door, at: 18 }, { ...door, plane: 'z' }], new Bend()).n).toBe(0);
  });

  it('threads two doorways in a row, along z as well as x', () => {
    // A shot down a corridor along +z: frames across z at 10 and 14, openings centred on x = 5.
    const f = new Vector3(5.85, 1.45, 7.4);
    const t = new Vector3(5, 0.95, 19);
    const doors: Opening[] = [14, 10].map((at) => ({ plane: 'z', at, mid: 5, half: wood.half, top: wood.top }));
    const bend = threadOpenings(f, t, doors, new Bend());
    expect(bend.axis).toBe('x');
    expect(bend.n).toBe(4);
    expect(bend.u[1]).toBeLessThan(bend.u[2]);
    const path = new SpellPath().set(f, t, 0, bend);
    for (const at of [10, 14]) {
      const p = path.at((at - f.z) / (t.z - f.z), new Vector3());
      expect(Math.abs(p.x - 5)).toBeLessThanOrEqual(lim + 1e-9);
    }
  });

  it('points the head along the bent path', () => {
    const bend = threadOpenings(from, to, [door], new Bend());
    const path = new SpellPath().set(from, to, 0.3, bend);
    const a = new Vector3();
    const b = new Vector3();
    const dir = new Vector3();
    for (const d of [0.2, 1.1, 2.4, 4, 6.5]) {
      path.pointAt(d - 0.01, a);
      path.pointAt(d + 0.01, b);
      path.directionAt(d, dir);
      expect(b.sub(a).normalize().dot(dir)).toBeGreaterThan(0.999);
    }
  });

  it('keeps the same trail samples at 30, 60 and 120 fps on a bent path', () => {
    const bend = threadOpenings(from, to, [door], new Bend());
    const run = (fps: number) => {
      const f = new SpellFlight().start(from, to, 0.33, 0.2, bend);
      const out: string[] = [];
      while (!f.step(1 / fps, { trail: (i, d, age) => out.push(`${i}:${d.toFixed(9)}:${(f.elapsed - age).toFixed(9)}`) }));
      return out;
    };
    const a = run(30);
    expect(a.length).toBe(Math.floor(new SpellPath().set(from, to, 0.2, bend).length / SPELL_FX.trail.spacing + 1e-9));
    expect(run(60)).toEqual(a);
    expect(run(120)).toEqual(a);
  });
});

/** The lab's two corridors (y = 1 and y = 3) with one wall between, joined at both ends. */
const LAB = ['########', '#......#', '#.####.#', '#......#', '########'];

describe('spell light stays out of cells it cannot see', () => {
  const d = Dungeon.fromAscii(LAB);
  const open = (x: number, y: number) => d.isWalkable(x, y);
  const reach = new LightReach();
  const max = SPELL_FX.light.distance;

  it('does not shine through the shared wall into the next corridor', () => {
    // In the north corridor right against the shared wall: the south corridor's floor is 2.1 m off.
    const pz = 2 * C - 0.1;
    const r = reach.measure(3.5 * C, pz, 3, 1, open, max);
    expect(r).toBeCloseTo(3 * C - pz, 6);
    // The light's whole range over the floor of the south corridor (z ≥ 6) is shut out.
    expect(pz + r).toBeLessThanOrEqual(3 * C + 1e-9);
    // In the middle of the corridor nothing unseen is in range.
    expect(reach.measure(3.5 * C, 1.5 * C, 3, 1, open, max)).toBe(max);
  });

  it('reaches round an open corner but not past a closed door', () => {
    // At the joined end (x = 6), the light sees down both corridors.
    expect(reach.measure(6.5 * C, 2.5 * C, 6, 2, open, max)).toBe(max);
    const shut = (x: number, y: number) => open(x, y) && !(x === 4 && y === 3);
    // Just short of a closed door at (4,3): the cell past it is out of sight.
    const r = reach.measure(3.9 * C, 3.5 * C, 3, 3, shut, max);
    expect(r).toBeCloseTo(5 * C - 3.9 * C, 6);
  });

  it('a light inside the stone looks from its caster cell, or gives none', () => {
    // A staff tip poking 0.1 m into the shared wall from the north corridor.
    expect(reach.measure(3.5 * C, 2 * C + 0.1, 3, 1, open, max)).toBeGreaterThan(0);
    expect(reach.measure(3.5 * C, 2 * C + 0.1, 3, 1, open, max)).toBeLessThanOrEqual(1 * C);
    // Deep in rock far from the caster: dark.
    expect(reach.measure(3.5 * C, 2.5 * C, 3, 4, open, max)).toBe(0);
  });
});

describe('the shot event', () => {
  const MAP = ['#######', '#.....#', '#######'];
  const level = (objects: LevelDef['objects']): LevelDef => ({ id: 't', name: 't', map: MAP, start: { x: 1, y: 1, dir: Dir.E }, torches: [], objects });

  it('names its target and the hand, and its blow comes when the flight ends', () => {
    const party = createParty();
    const lv = level([{ type: 'monster', id: 'r', x: 4, y: 1, kind: 'rat' }]);
    const w = new World(Dungeon.fromAscii(MAP), party, lv, () => 0);
    const r = w.heroAttack(3, 1, lv.start); // Aldric's fire scroll, left hand
    expect(r.ok).toBe(true);
    const shot = r.events.find((e): e is Extract<WorldEvent, { type: 'shot' }> => e.type === 'shot')!;
    expect(shot).toMatchObject({ hero: 3, hand: 1, kind: 'spell', element: 'fire', target: 'r', from: { x: 1, y: 1 }, to: { x: 4, y: 1 } });
    expect(shot.flight).toBeCloseTo(0.06 + 0.045 * 3, 9);
    const blow = r.events.find((e) => e.type === 'monsterHit' && e.id === 'r');
    expect(blow).toMatchObject({ delay: shot.flight });
    // A bow in the right hand: hand 0.
    const bow = w.heroAttack(2, 0, lv.start).events.find((e) => e.type === 'shot');
    expect(bow).toMatchObject({ hero: 2, hand: 0, target: 'r' });
  });
});
