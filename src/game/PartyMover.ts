import { dirDx, dirDy, dirYaw } from '../core/grid';
import { type MoveCmd, type MoveResult, type PartyPos, resolveMove, type Walkable } from './movement';

export const CELL = 2; // metres per grid cell
export const EYE_HEIGHT = 1.02;
/** Camera sits a bit behind the cell centre so the side walls frame the view. */
export const CAMERA_BACKOFF = 0.55;
/** In a doorway the camera stands near the centre, so the frame stays at the party's shoulders. */
export const DOORWAY_BACKOFF = 0.15;

const STEP_TIME = 0.2;
const TURN_TIME = 0.17;
const BUMP_TIME = 0.16;
const MAX_QUEUE = 2;

export interface CameraPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface Anim {
  result: MoveResult;
  t: number;
  duration: number;
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

/**
 * Grid movement for the party with smooth animation and a short input queue.
 * The logical position changes immediately when an action starts; the camera catches up.
 */
export class PartyMover {
  pos: PartyPos;
  private readonly queue: MoveCmd[] = [];
  private anim: Anim | null = null;
  /** Called once per resolved action (step, turn or bump). */
  onAction: (r: MoveResult) => void = () => {};
  /** How far behind the cell centre the camera stands in a cell. */
  backoffAt: (x: number, y: number) => number = () => CAMERA_BACKOFF;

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
    const cmd = this.queue.shift();
    if (!cmd) return;
    const result = resolveMove(this.world, this.pos, cmd);
    const duration = result.kind === 'step' ? STEP_TIME : result.kind === 'turn' ? TURN_TIME : BUMP_TIME;
    if (result.kind !== 'bump') this.pos = { ...result.to };
    this.anim = { result, t: 0, duration };
    this.onAction(result);
  }

  update(dt: number): void {
    if (!this.anim) return;
    this.anim.t += dt;
    if (this.anim.t >= this.anim.duration) {
      this.anim = null;
      this.startNext();
    }
  }

  /** Where the camera should be right now. */
  pose(): CameraPose {
    const a = this.anim;
    const rest = (p: PartyPos) => restPose(p, this.backoffAt(p.x, p.y));
    if (!a) return rest(this.pos);
    const k = easeInOut(Math.min(1, a.t / a.duration));
    const r = a.result;
    if (r.kind === 'turn') {
      // Rotate around the cell centre so the camera back-off swings naturally.
      const yaw = dirYaw(r.from.dir) - r.quarterTurns * (Math.PI / 2) * k;
      const centre = cellCentre(r.from.x, r.from.y);
      const back = this.backoffAt(r.from.x, r.from.y);
      return {
        x: centre.x + Math.sin(yaw) * back,
        y: EYE_HEIGHT,
        z: centre.z + Math.cos(yaw) * back,
        yaw,
      };
    }
    if (r.kind === 'step') {
      const p0 = rest(r.from);
      const p1 = rest(r.to);
      const bob = Math.sin(k * Math.PI) * 0.035;
      return {
        x: p0.x + (p1.x - p0.x) * k,
        y: EYE_HEIGHT - bob,
        z: p0.z + (p1.z - p0.z) * k,
        yaw: p0.yaw,
      };
    }
    // bump: lunge a little toward the wall and back
    const p = rest(r.from);
    const push = Math.sin(k * Math.PI) * 0.12;
    return { x: p.x + dirDx(r.dir) * push, y: p.y, z: p.z + dirDy(r.dir) * push, yaw: p.yaw };
  }
}

export function cellCentre(x: number, y: number): { x: number; z: number } {
  return { x: (x + 0.5) * CELL, z: (y + 0.5) * CELL };
}

export function restPose(p: PartyPos, backoff = CAMERA_BACKOFF): CameraPose {
  const c = cellCentre(p.x, p.y);
  const yaw = dirYaw(p.dir);
  // Camera forward is (-sin(yaw), -cos(yaw)); back-off moves opposite to it.
  return { x: c.x + Math.sin(yaw) * backoff, y: EYE_HEIGHT, z: c.z + Math.cos(yaw) * backoff, yaw };
}
