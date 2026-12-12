import type { PropSet } from '../render/propModels';
import { Raycaster, type Texture, Vector2, Vector3 } from 'three';
import type { Sound } from '../audio/Sound';
import { hashSeed } from '../core/rng';
import { Input } from '../input/Input';
import type { TextureSet } from '../render/assets';
import { buildDungeonMesh, type DungeonMesh } from '../render/DungeonMesh';
import type { EnvKit } from '../render/envKit';
import { setCut } from '../render/cutaway';
import { EntityViews } from '../render/EntityViews';
import type { HeroModel } from '../render/heroModels';
import type { MonsterModel } from '../render/monsterModels';
import { MonsterViews } from '../render/MonsterViews';
import { PartyView } from '../render/PartyView';
import { Torches } from '../render/Torches';
import { PARTY_LIGHT, View } from '../render/View';
import { Automap } from '../ui/Automap';
import { createDpad } from '../ui/Controls';
import { Hud } from '../ui/Hud';
import { Dungeon } from '../world/Dungeon';
import { GEN_KINDS, type GenKind } from '../world/gen/generators';
import { generateLevel } from '../world/gen/populate';
import type { LevelDef } from '../world/level';
import { ambienceAt } from './ambience';
import { partyDead } from './inventory';
import type { MonsterKind } from './monsters';
import type { MoveResult } from './movement';
import { createParty, type PartyState } from './party';
import { PartyMover, restPose } from './PartyMover';
import type { AmbienceId } from './sounds';
import { ACTION_TIME, type SoundEvent, World, type WorldEvent } from './World';

/** Monster footsteps: heard within this many cells, at most this many per moment. */
const MONSTER_STEP_RANGE = 10;
const MONSTER_STEPS_AT_ONCE = 2;

export interface GameElements {
  view: HTMLElement;
  panel: HTMLElement;
  debug: HTMLElement | null;
}

export interface GameAssets {
  textures: TextureSet;
  icons: ReadonlyMap<string, Texture>;
  monsters: ReadonlyMap<MonsterKind, MonsterModel>;
  props: PropSet;
  env: EnvKit;
  /** The party's 3D heroes, by hero id. */
  heroes: ReadonlyMap<string, HeroModel>;
}

/** How a run is played: the hand-made first floor, or random floors from the very start. */
export interface RunConfig {
  seed: number;
  /** Floor to start on. */
  depth: number;
  /** A fixed level for the starting floor (story start); otherwise it is generated. */
  firstLevel?: LevelDef;
  /** Force one generator for every floor (debug). */
  kind?: GenKind;
}

/** Generator used for a floor: they take turns so every floor feels different. */
export function kindForDepth(depth: number): GenKind {
  return GEN_KINDS[(depth - 1) % GEN_KINDS.length];
}

/**
 * The game: party, HUD, input and sound live for the whole run; the world, its meshes,
 * torches, objects and monsters are rebuilt for every floor.
 */
export class Game {
  readonly party: PartyState;
  depth: number;
  dungeon!: Dungeon;
  world!: World;
  mover!: PartyMover;
  level!: LevelDef;
  /** Turn counter: every resolved action is one turn. */
  turn = 0;

  private readonly view: View;
  private readonly partyView: PartyView;
  private readonly input = new Input();
  private readonly hud: Hud;
  private readonly automap: Automap;
  private readonly raycaster = new Raycaster();
  private dungeonMesh!: DungeonMesh;
  private torches!: Torches;
  private entities!: EntityViews;
  private monsterViews!: MonsterViews;
  private over = false;
  private descending = false;
  private ambience: AmbienceId | null = null;
  private shake = 0;
  /** The party's centre at chest height: what lights, sounds and visibility are measured from. */
  private readonly focus = new Vector3();
  private lastTime = 0;
  private time = 0;
  private fps = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;

  constructor(
    private readonly run: RunConfig,
    private readonly assets: GameAssets,
    private readonly els: GameElements,
    private readonly sound: Sound,
  ) {
    this.party = createParty();
    this.depth = run.depth;
    this.view = new View(els.view);
    this.partyView = new PartyView(this.party, assets.heroes, assets.icons);
    this.view.scene.add(this.partyView.group);

    this.hud = new Hud(els.panel, els.view, this.party);
    this.hud.onSound = (id, volume) => this.sound.play(id, { volume });
    this.hud.canAttack = (hero, hand) => this.world.canAttackWith(hero, hand);
    this.hud.onAttack = (hero, hand) => this.attack(hero, hand);
    this.hud.onTimeSpent = (ticks) => this.spendTime(ticks);
    this.hud.now = () => this.world.time;
    this.createSoundButton();
    this.automap = new Automap(els.view);
    this.automap.onSound = (id, volume) => this.sound.play(id, { volume });
    this.createWaitButton();

    this.input.onCommand = (cmd) => {
      if (!this.over && !this.descending) this.mover.command(cmd);
    };
    this.input.attachSwipes(els.view, (x, y) => this.tap(x, y));
    createDpad(els.view, this.input);

    this.loadLevel(run.firstLevel ?? this.makeLevel(this.depth));
  }

  private makeLevel(depth: number): LevelDef {
    return generateLevel({ seed: hashSeed(`${this.run.seed}:${depth}`), depth, kind: this.run.kind ?? kindForDepth(depth) });
  }

  /** Tear down the current floor (if any) and build `level`. */
  private loadLevel(level: LevelDef): void {
    const scene = this.view.scene;
    if (this.world) {
      scene.remove(this.dungeonMesh.group, this.entities.group, this.monsterViews.group);
      this.dungeonMesh.dispose();
      this.entities.dispose();
      this.monsterViews.dispose();
      this.torches.dispose(scene);
    }
    this.level = level;
    this.dungeon = Dungeon.fromAscii(level.map);
    this.world = new World(this.dungeon, this.party, level);
    // Time restarts on every floor: so do the heroes' cooldowns.
    for (const h of this.party.heroes) h.ready = [0, 0];
    const holes = new Set(this.world.stairs ? [`${this.world.stairs.x},${this.world.stairs.y}`] : []);
    this.dungeonMesh = buildDungeonMesh(this.dungeon, this.assets.env, holes);
    scene.add(this.dungeonMesh.group);
    this.torches = new Torches(level.torches, scene, this.assets.props.get('torch')!);
    this.entities = new EntityViews(this.world, this.assets.textures, this.assets.icons, this.assets.props, this.assets.env);
    scene.add(this.entities.group);
    this.monsterViews = new MonsterViews(this.world, this.assets.monsters);
    scene.add(this.monsterViews.group);

    this.mover = new PartyMover(this.world, level.start);
    this.mover.onAction = (r) => this.onAction(r);
    this.mover.holding = (cmd) => this.input.isHeld(cmd);
    this.partyView.setDoors([...this.world.doors.values()].map((d) => `${d.def.x},${d.def.y}`));
    this.automap.setLevel(this.dungeon, this.world);
    this.automap.reveal(this.mover.pos);
    this.hud.setFacing(this.mover.pos.dir);
    this.sound.setListener(this.mover.pos);
    // A new floor judges its ambience afresh (no bias towards the floor above).
    this.ambience = null;
    this.updateAmbience(this.mover.pos.x, this.mover.pos.y);
    this.refreshLights();
    const pose = this.mover.pose();
    setCut(pose.x, pose.z, pose.yaw);
    this.view.follow(pose);
    this.hud.refresh();
    this.hud.showToast(level.name, 3);
  }

  /** Down the stairs: fade out, build the next floor, fade in. */
  private descend(): void {
    if (this.descending) return;
    this.descending = true;
    this.sound.play('stairs');
    const fade = document.createElement('div');
    fade.className = 'fade';
    document.body.appendChild(fade);
    requestAnimationFrame(() => fade.classList.add('on'));
    setTimeout(() => {
      this.depth++;
      this.loadLevel(this.makeLevel(this.depth));
      fade.classList.remove('on');
      setTimeout(() => {
        fade.remove();
        this.descending = false;
      }, 500);
    }, 450);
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
      this.sound.play(floor === 'dirt' ? 'step_dirt' : floor === 'bones' ? 'step_bones' : 'step_stone');
      this.updateAmbience(r.to.x, r.to.y);
      this.handle(this.world.enter(r.to.x, r.to.y, r.from));
      this.spendTime(ACTION_TIME.step);
    }
    this.automap.reveal(r.to);
    this.refreshLights();
  }

  /** Let game time pass (monsters act); time stands still otherwise. */
  private spendTime(ticks: number): void {
    if (this.over || this.descending) return;
    this.world.syncParty(this.mover.pos);
    this.handle(this.world.advance(ticks));
  }

  private attack(hero: number, hand: 0 | 1): void {
    if (this.over || this.descending) return;
    const r = this.world.heroAttack(hero, hand, this.mover.pos);
    if (r.ok) this.partyView.attack(hero);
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
    if (this.over || this.descending) return;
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
    if (hits.includes('stairs')) {
      this.hud.showToast('Лестница вниз. Шагни на неё, чтобы спуститься глубже.');
      return;
    }
    const target = reachable ?? (hits.length ? null : this.world.frontTarget(pos));
    if (target) {
      if (this.world.reachable(target, pos)) this.partyView.interact();
      this.handle(this.world.interact(target, pos));
      this.spendTime(ACTION_TIME.interact);
    } else if (hits.length) this.hud.showToast('Слишком далеко.');
  }

  private updateAmbience(x: number, y: number): void {
    this.ambience = ambienceAt(this.dungeon, x, y, this.ambience);
    this.sound.setAmbience(this.ambience);
  }

  /** Monster footsteps worth hearing: the nearest few within earshot. */
  private audibleSteps(events: WorldEvent[]): Set<WorldEvent> {
    const p = this.mover.pos;
    const steps = events
      .filter((e): e is SoundEvent => e.type === 'sound' && e.id.endsWith('_move'))
      .map((e) => ({ e, d: Math.hypot(e.x - p.x, e.y - p.y) }))
      .filter((s) => s.d <= MONSTER_STEP_RANGE)
      .sort((a, b) => a.d - b.d);
    return new Set(steps.slice(0, MONSTER_STEPS_AT_ONCE).map((s) => s.e));
  }

  private handle(events: WorldEvent[]): void {
    const messages: string[] = [];
    let down = false;
    let levelUp = false;
    const steps = this.audibleSteps(events);
    for (const e of events) {
      if (e.type === 'message') messages.push(e.text);
      else if (e.type === 'sound') {
        if (!e.id.endsWith('_move')) this.sound.play(e.id, { at: { x: e.x, y: e.y }, delay: e.delay });
        // Monsters step a beat after the party, not on top of its own footstep.
        else if (steps.has(e)) this.sound.play(e.id, { at: { x: e.x, y: e.y }, delay: 0.12 + Math.random() * 0.25 });
      } else if (e.type === 'damage') {
        const hero = this.party.heroes[e.hero];
        const pitch = hero.def.voicePitch ?? 1;
        this.sound.play(hero.hp <= 0 ? `death_${hero.def.voice}` : `hurt_${hero.def.voice}`, {
          rate: pitch * (1 + (Math.random() - 0.5) * 0.06),
        });
        this.hud.flashDamage(e.hero, e.amount);
        this.partyView.hurt(e.hero);
        this.shake = Math.max(this.shake, 0.6);
        navigator.vibrate?.(60);
      } else if (e.type === 'monsterHit') {
        this.floatAt(e.id, e.amount > 0 ? `-${e.amount}` : 'промах', e.amount === 0);
      } else if (e.type === 'rumble') {
        this.shake = Math.max(this.shake, 1);
        navigator.vibrate?.([40, 60, 40]);
      } else if (e.type === 'levelUp') {
        levelUp = true;
      } else if (e.type === 'stairs') {
        down = true;
      }
    }
    // Several heroes may level up from one kill: one fanfare.
    if (levelUp) this.sound.play('levelup');
    if (messages.length) this.hud.showToast(messages.join('\n'));
    this.hud.refresh();
    if (!this.over && partyDead(this.party)) {
      this.over = true;
      this.sound.stopMusic();
      this.sound.play('gameover');
      this.hud.showGameOver(() => location.reload());
      return;
    }
    if (down) this.descend();
  }

  private refreshLights(): void {
    const p = restPose(this.mover.pos);
    this.torches.assignLights(new Vector3(p.x, 1.2, p.z));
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
    setCut(pose.x, pose.z, pose.yaw);
    this.view.follow(pose, this.shake * 0.06);
    this.shake = Math.max(0, this.shake - dt * 2.2);
    this.focus.set(pose.x, 1.2, pose.z);
    this.dungeonMesh.cull(this.view.ground.x, this.view.ground.z, pose.yaw);
    this.sound.setTorchDistance(this.torches.nearestDistance(this.focus));
    this.view.partyLight.intensity = PARTY_LIGHT * (0.96 + Math.sin(this.time * 5.3) * 0.025 + Math.sin(this.time * 12.9) * 0.015);
    this.torches.update(this.time, dt, this.focus);
    this.entities.update(this.time, dt, this.focus);
    this.monsterViews.update(this.time, dt, this.focus);
    this.partyView.update(pose, dt);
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
        this.els.debug.textContent = `${this.fps} fps · ${this.view.rendererInfo} · ${p.x},${p.y} · этаж ${this.depth} · ход ${this.turn}`;
      }
    }
  }
}
