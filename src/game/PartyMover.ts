import { type Dir, dirYaw } from '../core/grid';
import { type MoveCmd, type MoveResult, type PartyPos, resolveMove, type Walkable } from './movement';

export const CELL = 2; // metres per grid cell

/** Time to cover a cell at walking pace, and a quarter turn at full speed (seconds). */
const STEP_CRUISE = 0.44;
const TURN_CRUISE = 0.27;
/** Speeding up from a standstill and slowing down to one; skipped between chained moves. */
const STEP_EASE = 0.14;
const TURN_EASE = 0.1;
const BUMP_TIME = 0.26;
/** How far the party leans into an obstacle it bumps into (metres). */
const BUMP_PUSH = 0.14;
const MAX_QUEUE = 2;

export type Motion = 'idle' | 'step' | 'turn' | 'bump';

/** Where the party (the centre of its formation) is right now, and what it is doing. */
export interface PartyPose {
  /** Formation centre on the floor plan, metres. */
  x: number;
  z: number;
  /** Facing as a three.js Y rotation (0 looks down -Z). */
  yaw: number;
  motion: Motion;
  /** Current speed: metres per second while stepping, radians per second while turning. */
  speed: number;
  /** Step direction relative to the facing: 0 forward, 1 right, 2 back, 3 left. */
  rel: number;
  /** Bump: how far the party leans toward the obstacle now (metres)... */
  push: number;
  /** ...and in which world direction (also the direction of a step). */
  dir: Dir;
}

interface Anim {
  result: MoveResult;
  cmd: MoveCmd;
  /** Seconds since the move started. */
  t: number;
  /** Seconds to cover the whole move at full speed. */
  cruise: number;
  /** Seconds spent speeding up at the start and slowing down at the end (0: at full speed). */
  easeIn: number;
  easeOut: number;
  /** Whether the end (stop, or carry on into the next move) has been decided. */
  decided: boolean;
}

/** Total length of a move, seconds. */
function duration(a: Anim): number {
  return a.result.kind === 'bump' ? BUMP_TIME : a.cruise + a.easeIn / 2 + a.easeOut / 2;
}

/** When the slowing down would start: the last moment to decide whether to carry on. */
function decisionTime(a: Anim): number {
  return a.cruise + a.easeIn / 2 - a.easeOut / 2;
}

/** Progress 0..1 and its rate (1/s) at time `t`: speed up, cruise, slow down. */
function progress(a: Anim, t: number): { k: number; rate: number } {
  const v = 1 / a.cruise;
  const ta = a.easeIn;
  const td = a.easeOut;
  if (ta > 0 && t < ta) return { k: (v * t * t) / (2 * ta), rate: (v * t) / ta };
  const kIn = (v * ta) / 2;
  const tc = decisionTime(a);
  if (td === 0 || t <= tc) return { k: Math.min(1, kIn + v * (t - ta)), rate: v };
  const u = Math.min(t - tc, td);
  return { k: Math.min(1, kIn + v * (tc - ta) + v * u - (v * u * u) / (2 * td)), rate: v * (1 - u / td) };
}

/**
 * Grid movement for the party with smooth animation and a short input queue. The logical
 * position changes immediately when a move starts; the formation and the camera catch up.
 * Moves that follow each other in the same direction (a held button, quick repeated taps) flow
 * into one another at walking pace instead of stopping in every cell.
 */
export class PartyMover {
  pos: PartyPos;
  private readonly queue: MoveCmd[] = [];
  private anim: Anim | null = null;
  /** The move that ended last, if it ended at full speed (the next one may carry on). */
  private carried: Anim | null = null;
  /** Called once per resolved action (step, turn or bump). */
  onAction: (r: MoveResult) => void = () => {};
  /** Is this command's button still held? Then the party keeps going without slowing down. */
  holding: (cmd: MoveCmd) => boolean = () => false;

  constructor(
    private readonly world: Walkable,
    start: PartyPos,
  ) {
    this.pos = { ...start };
  }

  get busy(): boolean {
    return this.anim !== null;
  }

  command(cmd: MoveCmd): void {
    if (this.queue.length >= MAX_QUEUE) return;
    this.queue.push(cmd);
    if (!this.anim) this.startNext();
  }

  /** Drop queued (not yet started) commands, e.g. when a held button is released. */
  clearQueue(): void {
    this.queue.length = 0;
  }

  private startNext(): void {
    const prev = this.carried;
    this.carried = null;
    const cmd = this.queue.shift();
    if (!cmd) return;
    const result = resolveMove(this.world, this.pos, cmd);
    if (result.kind !== 'bump') this.pos = { ...result.to };
    const turnMove = result.kind === 'turn';
    const ease = turnMove ? TURN_EASE : STEP_EASE;
    // Already moving this way at full speed: no speeding up.
    const flowing = prev !== null && prev.cmd === cmd && prev.result.kind === result.kind;
    this.anim = {
      result,
      cmd,
      t: 0,
      cruise: turnMove ? TURN_CRUISE : STEP_CRUISE,
      easeIn: flowing ? 0 : ease,
      easeOut: ease,
      decided: result.kind === 'bump',
    };
    this.onAction(result);
  }

  /** Decide, where slowing down would start, whether the party stops or carries on. */
  private decide(a: Anim): void {
    a.decided = true;
    const next = this.queue[0];
    const wanted = next === a.cmd || (next === undefined && this.holding(a.cmd));
    if (!wanted) return;
    // Only carry on into a move that will really happen (no wall ahead).
    if (a.result.kind !== 'turn' && resolveMove(this.world, this.pos, a.cmd).kind === 'bump') return;
    a.easeOut = 0;
    if (next === undefined) this.queue.push(a.cmd);
  }

  update(dt: number): void {
    let left = dt;
    while (this.anim && left > 0) {
      const a = this.anim;
      if (!a.decided && a.t + left >= decisionTime(a)) this.decide(a);
      const end = duration(a);
      if (a.t + left < end) {
        a.t += left;
        return;
      }
      // The move ends within this frame: the rest of the frame goes to the next one.
      left -= end - a.t;
      a.t = end;
      this.anim = null;
      this.carried = a.result.kind !== 'bump' && a.easeOut === 0 ? a : null;
      this.startNext();
    }
    this.carried = null;
  }

  /** Where the party is right now. */
  pose(): PartyPose {
    const a = this.anim;
    if (!a) return restPose(this.pos);
    const r = a.result;
    if (r.kind === 'bump') {
      const p = restPose(r.from);
      p.motion = 'bump';
      p.dir = r.dir;
      p.rel = (r.dir - r.from.dir + 4) % 4;
      p.push = Math.sin((Math.min(a.t, BUMP_TIME) / BUMP_TIME) * Math.PI) * BUMP_PUSH;
      return p;
    }
    const { k, rate } = progress(a, a.t);
    if (r.kind === 'turn') {
      const p = restPose(r.from);
      p.motion = 'turn';
      p.yaw = dirYaw(r.from.dir) - r.quarterTurns * (Math.PI / 2) * k;
      p.speed = rate * (Math.PI / 2);
      return p;
    }
    const p0 = cellCentre(r.from.x, r.from.y);
    const p1 = cellCentre(r.to.x, r.to.y);
    const dir = (r.to.x > r.from.x ? 1 : r.to.x < r.from.x ? 3 : r.to.y > r.from.y ? 2 : 0) as Dir;
    return {
      x: p0.x + (p1.x - p0.x) * k,
      z: p0.z + (p1.z - p0.z) * k,
      yaw: dirYaw(r.from.dir),
      motion: 'step',
      speed: rate * CELL,
      rel: (dir - r.from.dir + 4) % 4,
      push: 0,
      dir,
    };
  }
}

export function cellCentre(x: number, y: number): { x: number; z: number } {
  return { x: (x + 0.5) * CELL, z: (y + 0.5) * CELL };
}

/** The party standing still in its cell. */
export function restPose(p: PartyPos): PartyPose {
  const c = cellCentre(p.x, p.y);
  return { x: c.x, z: c.z, yaw: dirYaw(p.dir), motion: 'idle', speed: 0, rel: 0, push: 0, dir: p.dir };
}
