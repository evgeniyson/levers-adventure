import { Vector3 } from 'three';
import type { TextureSet } from '../render/assets';
import { buildDungeonMesh } from '../render/DungeonMesh';
import { Torches } from '../render/Torches';
import { PARTY_LIGHT, View } from '../render/View';
import { Input } from '../input/Input';
import { createDpad } from '../ui/Controls';
import { Hud } from '../ui/Hud';
import { Dungeon } from '../world/Dungeon';
import type { LevelDef } from '../world/level';
import type { MoveResult } from './movement';
import { PartyMover, restPose } from './PartyMover';
import { createParty, type PartyState } from './party';

export interface GameElements {
  view: HTMLElement;
  panel: HTMLElement;
  debug: HTMLElement | null;
}

/** Wires the world, party, renderer, input and HUD together and runs the frame loop. */
export class Game {
  readonly dungeon: Dungeon;
  readonly party: PartyState;
  readonly mover: PartyMover;
  /** Turn counter: every resolved action is one turn (monsters will act on it later). */
  turn = 0;

  private readonly view: View;
  private readonly torches: Torches;
  private readonly input = new Input();
  private readonly hud: Hud;
  private lastTime = 0;
  private time = 0;
  private fps = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;

  constructor(
    level: LevelDef,
    textures: TextureSet,
    private readonly els: GameElements,
  ) {
    this.dungeon = Dungeon.fromAscii(level.map);
    this.party = createParty();
    this.view = new View(els.view);
    this.view.scene.add(buildDungeonMesh(this.dungeon, textures));
    this.torches = new Torches(level.torches, this.view.scene);

    this.mover = new PartyMover(this.dungeon, level.start);
    this.mover.onAction = (r) => this.onAction(r);

    this.hud = new Hud(els.panel, els.view, this.party);
    this.hud.setFacing(this.mover.pos.dir);

    this.input.onCommand = (cmd) => this.mover.command(cmd);
    this.input.attachSwipes(els.view);
    createDpad(els.view, this.input);

    this.refreshLights();
    this.view.setPose(this.mover.pose());
    this.hud.showToast(level.name, 3);
  }

  private onAction(r: MoveResult): void {
    this.turn++;
    if (r.kind === 'bump') {
      navigator.vibrate?.(15);
      return;
    }
    this.hud.setFacing(r.to.dir);
    this.refreshLights();
  }

  private refreshLights(): void {
    const p = restPose(this.mover.pos);
    this.torches.assignLights(new Vector3(p.x, p.y, p.z));
  }

  start(): void {
    this.lastTime = performance.now();
    this.view.renderer.setAnimationLoop((now) => this.frame(now));
  }

  private frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.time += dt;

    this.input.update(dt, !this.mover.busy);
    this.mover.update(dt);
    this.view.setPose(this.mover.pose());
    this.view.partyLight.intensity = PARTY_LIGHT * (0.96 + Math.sin(this.time * 5.3) * 0.025 + Math.sin(this.time * 12.9) * 0.015);
    this.torches.update(this.time, dt);
    this.hud.update(dt);
    this.view.render();

    this.fpsAcc += dt;
    this.fpsFrames++;
    if (this.fpsAcc >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsAcc);
      this.fpsAcc = 0;
      this.fpsFrames = 0;
      if (this.els.debug) {
        const p = this.mover.pos;
        this.els.debug.textContent = `${this.fps} fps · ${this.view.rendererInfo} · ${p.x},${p.y} · ход ${this.turn}`;
      }
    }
  }
}
