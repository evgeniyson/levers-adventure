import { Raycaster, type Texture, Vector2, Vector3 } from 'three';
import type { Sound } from '../audio/Sound';
import { Input } from '../input/Input';
import type { TextureSet } from '../render/assets';
import { buildDungeonMesh } from '../render/DungeonMesh';
import { EntityViews } from '../render/EntityViews';
import type { MonsterModel } from '../render/monsterModels';
import { MonsterViews } from '../render/MonsterViews';
import { Torches } from '../render/Torches';
import { PARTY_LIGHT, View } from '../render/View';
import { createDpad } from '../ui/Controls';
import { Hud } from '../ui/Hud';
import { Dungeon } from '../world/Dungeon';
import type { LevelDef } from '../world/level';
import { partyDead } from './inventory';
import type { MonsterKind } from './monsters';
import type { MoveResult } from './movement';
import { createParty, type PartyState } from './party';
import { PartyMover, restPose } from './PartyMover';
import { ACTION_TIME, World, type WorldEvent } from './World';

export interface GameElements {
  view: HTMLElement;
  panel: HTMLElement;
  debug: HTMLElement | null;
}

export interface GameAssets {
  textures: TextureSet;
  icons: ReadonlyMap<string, Texture>;
  monsters: ReadonlyMap<MonsterKind, MonsterModel>;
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
  private readonly monsterViews: MonsterViews;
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
    this.monsterViews = new MonsterViews(this.world, assets.monsters);
    this.view.scene.add(this.monsterViews.group);

    this.mover = new PartyMover(this.world, level.start);
    this.mover.onAction = (r) => this.onAction(r);

    this.hud = new Hud(els.panel, els.view, this.party);
    this.hud.setFacing(this.mover.pos.dir);
    this.hud.onSound = (id, volume) => this.sound.play(id, { volume });
    this.hud.canAttack = (hero, hand) => this.world.canAttackWith(hero, hand);
    this.hud.onAttack = (hero, hand) => this.attack(hero, hand);
    this.hud.onTimeSpent = (ticks) => this.spendTime(ticks);
    this.hud.now = () => this.world.time;
    this.createSoundButton();
    this.createWaitButton();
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
      this.spendTime(ACTION_TIME.bump);
      return;
    }
    this.hud.setFacing(r.to.dir);
    this.sound.setListener(r.to);
    this.world.syncParty(r.to);
    if (r.kind === 'turn') {
      this.sound.play('turn');
      this.spendTime(ACTION_TIME.turn);
    }
    if (r.kind === 'step') {
      const floor = this.dungeon.cell(r.to.x, r.to.y).floor;
      this.sound.play(floor === 'dirt' ? 'step_dirt' : 'step_stone');
      this.handle(this.world.enter(r.to.x, r.to.y, r.from));
      this.spendTime(ACTION_TIME.step);
    }
    this.refreshLights();
  }

  /** Let game time pass (monsters act); time stands still otherwise. */
  private spendTime(ticks: number): void {
    if (this.over) return;
    this.world.syncParty(this.mover.pos);
    this.handle(this.world.advance(ticks));
  }

  private attack(hero: number, hand: 0 | 1): void {
    if (this.over) return;
    const r = this.world.heroAttack(hero, hand, this.mover.pos);
    this.handle(r.events);
    if (r.ok) this.spendTime(ACTION_TIME.attack);
  }

  private createWaitButton(): void {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wait-btn no-swipe';
    btn.setAttribute('aria-label', 'Ждать');
    // Pixel hourglass.
    btn.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1h10v2h-1v2l-3 3 3 3v2h1v2H3v-2h1v-2l3-3-3-3V3H3z M6 3v1.5l2 2 2-2V3z M8 10l-2 2v1h4v-1z"/></svg>';
    btn.addEventListener('click', () => {
      this.turn++;
      this.spendTime(ACTION_TIME.wait);
    });
    this.els.view.appendChild(btn);
  }

  /** Floating combat text above a monster. */
  private floatAt(id: string, text: string, miss: boolean): void {
    const p = this.monsterViews.headPosition(id);
    if (!p) return;
    p.project(this.view.camera);
    if (p.z > 1) return;
    const rect = this.els.view.getBoundingClientRect();
    const div = document.createElement('div');
    div.className = miss ? 'floater miss' : 'floater';
    div.textContent = text;
    div.style.left = `${((p.x + 1) / 2) * rect.width}px`;
    div.style.top = `${((1 - p.y) / 2) * rect.height}px`;
    this.els.view.appendChild(div);
    setTimeout(() => div.remove(), 950);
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
    const reachable = hits.find((id) => this.world.reachable(id, pos));
    const monsterId = this.monsterViews.pick(this.raycaster)[0];
    if (!reachable && monsterId) {
      const m = this.world.monsters.get(monsterId)!;
      this.hud.showToast(`${m.def.name}${m.level > 1 ? ` (ур. ${m.level})` : ''}: ${Math.max(0, m.hp)}/${m.maxHp}`);
      return;
    }
    const target = reachable ?? (hits.length ? null : this.world.frontTarget(pos));
    if (target) {
      this.handle(this.world.interact(target, pos));
      this.spendTime(ACTION_TIME.interact);
    } else if (hits.length) this.hud.showToast('Слишком далеко.');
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
      } else if (e.type === 'monsterHit') {
        this.floatAt(e.id, e.amount > 0 ? `-${e.amount}` : 'промах', e.amount === 0);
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
    this.monsterViews.update(this.time, dt, this.eye);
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
