import { dirDx, dirDy, dirYaw } from '../core/grid';
import type { Dungeon } from '../world/Dungeon';
import { type MoveCmd, type MoveResult, type PartyPos, resolveMove } from './movement';

export const CELL = 2; // metres per grid cell
export const EYE_HEIGHT = 1.02;
/** Camera sits a bit behind the cell centre so the side walls frame the view. */
export const CAMERA_BACKOFF = 0.55;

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

  constructor(
    private readonly dungeon: Dungeon,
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
    const result = resolveMove(this.dungeon, this.pos, cmd);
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
    if (!a) return restPose(this.pos);
    const k = easeInOut(Math.min(1, a.t / a.duration));
    const r = a.result;
    if (r.kind === 'turn') {
      // Rotate around the cell centre so the camera back-off swings naturally.
      const yaw = dirYaw(r.from.dir) - r.quarterTurns * (Math.PI / 2) * k;
      const centre = cellCentre(r.from.x, r.from.y);
      return {
        x: centre.x + Math.sin(yaw) * CAMERA_BACKOFF,
        y: EYE_HEIGHT,
        z: centre.z + Math.cos(yaw) * CAMERA_BACKOFF,
        yaw,
      };
    }
    if (r.kind === 'step') {
      const p0 = restPose(r.from);
      const p1 = restPose(r.to);
      const bob = Math.sin(k * Math.PI) * 0.035;
      return {
        x: p0.x + (p1.x - p0.x) * k,
        y: EYE_HEIGHT - bob,
        z: p0.z + (p1.z - p0.z) * k,
        yaw: p0.yaw,
      };
    }
    // bump: lunge a little toward the wall and back
    const p = restPose(r.from);
    const push = Math.sin(k * Math.PI) * 0.12;
    return { x: p.x + dirDx(r.dir) * push, y: p.y, z: p.z + dirDy(r.dir) * push, yaw: p.yaw };
  }
}

export function cellCentre(x: number, y: number): { x: number; z: number } {
  return { x: (x + 0.5) * CELL, z: (y + 0.5) * CELL };
}

export function restPose(p: PartyPos): CameraPose {
  const c = cellCentre(p.x, p.y);
  const yaw = dirYaw(p.dir);
  // Camera forward is (-sin(yaw), -cos(yaw)); back-off moves opposite to it.
  return { x: c.x + Math.sin(yaw) * CAMERA_BACKOFF, y: EYE_HEIGHT, z: c.z + Math.cos(yaw) * CAMERA_BACKOFF, yaw };
}
