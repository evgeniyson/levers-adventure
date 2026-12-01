import { Raycaster, type Texture, Vector2, Vector3 } from 'three';
import type { Sound } from '../audio/Sound';
import { Input } from '../input/Input';
import type { TextureSet } from '../render/assets';
import { buildDungeonMesh } from '../render/DungeonMesh';
import { EntityViews } from '../render/EntityViews';
import { Torches } from '../render/Torches';
import { PARTY_LIGHT, View } from '../render/View';
import { createDpad } from '../ui/Controls';
import { Hud } from '../ui/Hud';
import { Dungeon } from '../world/Dungeon';
import type { LevelDef } from '../world/level';
import { partyDead } from './inventory';
import type { MoveResult } from './movement';
import { createParty, type PartyState } from './party';
import { PartyMover, restPose } from './PartyMover';
import { World, type WorldEvent } from './World';

export interface GameElements {
  view: HTMLElement;
  panel: HTMLElement;
  debug: HTMLElement | null;
}

export interface GameAssets {
  textures: TextureSet;
  icons: ReadonlyMap<string, Texture>;
}

/** Wires the world, party, renderer, input and HUD together and runs the frame loop. */
export class Game {
  readonly dungeon: Dungeon;
  readonly party: PartyState;
  readonly world: World;
  readonly mover: PartyMover;
  /** Turn counter: every resolved action is one turn (monsters will act on it later). */
  turn = 0;

  private readonly view: View;
  private readonly torches: Torches;
  private readonly entities: EntityViews;
  private readonly input = new Input();
  private readonly hud: Hud;
  private readonly raycaster = new Raycaster();
  private over = false;
  private shake = 0;
  private readonly eye = new Vector3();
  private lastTime = 0;
  private time = 0;
  private fps = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;

  constructor(
    level: LevelDef,
    assets: GameAssets,
    private readonly els: GameElements,
    private readonly sound: Sound,
  ) {
    this.dungeon = Dungeon.fromAscii(level.map);
    this.party = createParty();
    this.world = new World(this.dungeon, this.party, level);
    this.view = new View(els.view);
    this.view.scene.add(buildDungeonMesh(this.dungeon, assets.textures));
    this.torches = new Torches(level.torches, this.view.scene);
    this.entities = new EntityViews(this.world, assets.textures, assets.icons);
    this.view.scene.add(this.entities.group);

    this.mover = new PartyMover(this.world, level.start);
    this.mover.onAction = (r) => this.onAction(r);

    this.hud = new Hud(els.panel, els.view, this.party);
    this.hud.setFacing(this.mover.pos.dir);
    this.hud.onSound = (id, volume) => this.sound.play(id, { volume });
    this.createSoundButton();
    this.sound.setListener(this.mover.pos);

    this.input.onCommand = (cmd) => {
      if (!this.over) this.mover.command(cmd);
    };
    this.input.attachSwipes(els.view, (x, y) => this.tap(x, y));
    createDpad(els.view, this.input);

    this.refreshLights();
    this.view.setPose(this.mover.pose());
    this.hud.showToast(level.name, 3);
  }

  private onAction(r: MoveResult): void {
    this.turn++;
    if (r.kind === 'bump') {
      this.sound.play('bump');
      navigator.vibrate?.(15);
      return;
    }
    this.hud.setFacing(r.to.dir);
    this.sound.setListener(r.to);
    if (r.kind === 'turn') this.sound.play('turn');
    if (r.kind === 'step') {
      const floor = this.dungeon.cell(r.to.x, r.to.y).floor;
      this.sound.play(floor === 'dirt' ? 'step_dirt' : 'step_stone');
      this.handle(this.world.enter(r.to.x, r.to.y, r.from));
    }
    this.refreshLights();
  }

  private createSoundButton(): void {
    const labels = { all: 'Звук: всё', sfx: 'Звук: без музыки', off: 'Звук выключен' } as const;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sound-btn no-swipe';
    btn.setAttribute('aria-label', 'Звук');
    const render = () => {
      btn.dataset.mode = this.sound.mode;
      btn.innerHTML =
        '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h3l4-3v10l-4-3H2z"/>' +
        (this.sound.mode === 'off'
          ? '<path d="M11 6l4 4M15 6l-4 4" class="stroke"/>'
          : this.sound.mode === 'sfx'
            ? '<path d="M11 6.5q1.5 1.5 0 3" class="stroke"/>'
            : '<path d="M11 6.5q1.5 1.5 0 3M12.5 4.5q3 3.5 0 7" class="stroke"/>') +
        '</svg>';
    };
    btn.addEventListener('click', () => {
      this.sound.unlock();
      this.hud.showToast(labels[this.sound.cycleMode()]);
      render();
    });
    render();
    this.els.view.appendChild(btn);
  }

  /** Tap on the 3D view: act on the object under the finger, or on whatever is in front. */
  private tap(clientX: number, clientY: number): void {
    if (this.over) return;
    const rect = this.els.view.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.view.camera);
    const hits = this.entities.pick(this.raycaster);
    const pos = this.mover.pos;
    const target = hits.find((id) => this.world.reachable(id, pos)) ?? (hits.length ? null : this.world.frontTarget(pos));
    if (target) this.handle(this.world.interact(target, pos));
    else if (hits.length) this.hud.showToast('Слишком далеко.');
  }

  private handle(events: WorldEvent[]): void {
    const messages: string[] = [];
    for (const e of events) {
      if (e.type === 'message') messages.push(e.text);
      else if (e.type === 'sound') this.sound.play(e.id, { at: { x: e.x, y: e.y } });
      else if (e.type === 'damage') {
        const hero = this.party.heroes[e.hero];
        const v = hero.def.voice;
        this.sound.play(hero.hp <= 0 ? (v === 'f' ? 'death_f' : 'death_m') : v === 'f' ? 'hurt_f' : 'hurt_m');
        this.hud.flashDamage(e.hero, e.amount);
        this.shake = Math.max(this.shake, 0.6);
        navigator.vibrate?.(60);
      } else if (e.type === 'rumble') {
        this.shake = Math.max(this.shake, 1);
        navigator.vibrate?.([40, 60, 40]);
      }
    }
    if (messages.length) this.hud.showToast(messages.join('\n'));
    this.hud.refresh();
    if (!this.over && partyDead(this.party)) {
      this.over = true;
      this.sound.stopMusic();
      this.sound.play('gameover');
      this.hud.showGameOver(() => location.reload());
    }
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
    const pose = this.mover.pose();
    if (this.shake > 0) {
      const s = this.shake * 0.035;
      pose.x += (Math.random() - 0.5) * s;
      pose.y += (Math.random() - 0.5) * s;
      pose.z += (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 2.2);
    }
    this.view.setPose(pose);
    this.sound.setTorchDistance(this.torches.nearestDistance(this.eye.set(pose.x, pose.y, pose.z)));
    this.view.partyLight.intensity = PARTY_LIGHT * (0.96 + Math.sin(this.time * 5.3) * 0.025 + Math.sin(this.time * 12.9) * 0.015);
    this.torches.update(this.time, dt);
    this.entities.update(this.time, dt);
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
