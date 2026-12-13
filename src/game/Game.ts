import type { PropSet } from '../render/propModels';
import { type PerspectiveCamera, Raycaster, type Texture, Vector2, Vector3 } from 'three';
import type { Sound } from '../audio/Sound';
import { hashSeed } from '../core/rng';
import { Input } from '../input/Input';
import type { TextureSet } from '../render/assets';
import { buildDecorMesh } from '../render/DecorMesh';
import { buildDungeonMesh, type DungeonMesh } from '../render/DungeonMesh';
import type { EnvKit } from '../render/envKit';
import { setCut } from '../render/cutaway';
import { EntityViews } from '../render/EntityViews';
import { ItemModels } from '../render/itemModels';
import type { HeroModel } from '../render/heroModels';
import type { MonsterModel } from '../render/monsterModels';
import { MonsterViews } from '../render/MonsterViews';
import { cellPoint, Particles } from '../render/Particles';
import { PartyView } from '../render/PartyView';
import { type Column, type Opening, SPELL_FX, type SpellProfile } from '../render/spellFx';
import { Torches } from '../render/Torches';
import { PARTY_LIGHT, View } from '../render/View';
import { Automap } from '../ui/Automap';
import { createDpad } from '../ui/Controls';
import { type CraftOp, CraftPanel } from '../ui/CraftPanel';
import { Hud } from '../ui/Hud';
import { Dungeon } from '../world/Dungeon';
import { GEN_KINDS, type GenKind } from '../world/gen/generators';
import { generateLevel } from '../world/gen/populate';
import type { LevelDef } from '../world/level';
import { ambienceAt } from './ambience';
import type { CraftResult } from './craft';
import { partyDead } from './inventory';
import { item } from './items';
import type { MonsterKind } from './monsters';
import type { MoveResult } from './movement';
import { createParty, type PartyState } from './party';
import { CELL, PartyMover, restPose } from './PartyMover';
import type { StationKind } from './recipes';
import type { AmbienceId, SfxId } from './sounds';
import { ACTION_TIME, type SoundEvent, World, type WorldEvent } from './World';

/** How brightly each kind of workstation lights its corner. */
const STATION_LIGHT: Readonly<Record<StationKind, number>> = { forge: 9, alchemy: 5, altar: 6 };

/** Chest height (m): where a spell leaves from when no hero can be found to cast it. */
const CHEST_Y = 1.05;
/** Height of a target's middle when its model cannot be found (as the hit sparks use). */
const BODY_Y = 0.95;

type ShotEvent = Extract<WorldEvent, { type: 'shot' }>;
type HitEvent = Extract<WorldEvent, { type: 'monsterHit' }>;

/** Weaker devices (or ?low) get one spell light instead of two and smaller spell heads. */
function spellProfile(): SpellProfile {
  if (new URLSearchParams(location.search).has('low')) return 'low';
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return memory !== undefined && memory <= 2 ? 'low' : 'normal';
}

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
  private decorMesh!: DungeonMesh;
  private readonly particles = new Particles(spellProfile());
  /**
   * Spells cast since the last frame, with where they will land (the target's body as it was at
   * the cast) and whether they miss. They leave the hand in the next frame, once the heroes'
   * pose is updated (see frame): the hand is where the drawn hand is.
   */
  private readonly casts: { e: ShotEvent; at: Vector3; miss: boolean }[] = [];
  private readonly castFrom = new Vector3();
  /** Dev (vfx lab): places the camera after the rig does, e.g. orbiting a frozen spell. */
  devCamera: ((camera: PerspectiveCamera) => void) | null = null;
  /** The 3D item models, loaded as items turn up (shared by every floor of the run). */
  private readonly itemModels = new ItemModels();
  private readonly craftPanel: CraftPanel;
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
    this.partyView = new PartyView(this.party, assets.heroes, assets.icons, this.itemModels);
    this.view.scene.add(this.partyView.group);

    this.hud = new Hud(els.panel, els.view, this.party);
    this.hud.onSound = (id, volume) => this.sound.play(id, { volume });
    this.hud.canAttack = (hero, hand) => this.world.canAttackWith(hero, hand);
    this.hud.onAttack = (hero, hand) => this.attack(hero, hand);
    this.hud.onTimeSpent = (ticks) => this.spendTime(ticks);
    this.hud.now = () => this.world.time;
    this.hud.onUsed = (hero, id) => {
      const d = item(id);
      this.particles.drink(this.partyView.heroPoint(hero), !!d.heal, !!d.mana, !!d.perm);
    };
    this.view.scene.add(this.particles.group);
    this.craftPanel = new CraftPanel(els.view, this.party, {
      stations: () => this.world.stationsNear(this.mover.pos),
      selected: () => this.hud.selection,
      clearSelection: () => this.hud.clearSelection(),
      depth: () => this.depth,
      done: (op, r, station) => this.crafted(op, r, station),
      sound: (id, volume) => this.sound.play(id, { volume }),
      say: (text) => this.hud.showToast(text, 3),
    });
    this.hud.onSelectionChange = () => this.craftPanel.selectionChanged();
    this.createSoundButton();
    this.automap = new Automap(els.view);
    this.automap.onSound = (id, volume) => this.sound.play(id, { volume });
    this.createWaitButton();
    this.createCraftButton();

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
      scene.remove(this.dungeonMesh.group, this.decorMesh.group, this.entities.group, this.monsterViews.group);
      this.dungeonMesh.dispose();
      this.decorMesh.dispose();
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
    this.decorMesh = buildDecorMesh(this.world);
    scene.add(this.decorMesh.group);
    this.torches = new Torches(level.torches, scene, this.assets.props.get('torch')!);
    this.entities = new EntityViews(this.world, this.assets.textures, this.assets.icons, this.assets.props, this.assets.env, this.itemModels);
    scene.add(this.entities.group);
    // Forges, alchemy tables and altars glow: they borrow the torches' lights.
    for (const s of this.entities.stationLights) this.torches.addEmitter(s.pos, s.color, STATION_LIGHT[s.kind]);
    this.casts.length = 0;
    this.particles.setScene(
      this.entities.stationLights.map((s) => ({ pos: s.pos, kind: s.kind })),
      this.torches.flamePoints,
      (x, y) => this.world.isOpenForSight(x, y),
    );
    this.craftPanel.close();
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
    // Walking away from a workstation changes what can be made.
    if (r.kind === 'step') this.craftPanel.refresh();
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

  private createCraftButton(): void {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'craft-btn no-swipe';
    btn.setAttribute('aria-label', 'Ремесло');
    // Pixel hammer over an anvil.
    btn.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h6v3H6v4H4V5H2z M2 11h10v1h-2v1h1v2H3v-2h1v-1H2z M9 5l4 4-1 1-4-4z"/></svg>';
    btn.addEventListener('click', () => {
      this.hud.sheet.close();
      this.craftPanel.toggle();
    });
    this.els.view.appendChild(btn);
  }

  /** Something was made, taken apart, enchanted or purified in the crafting panel. */
  private crafted(op: CraftOp, r: CraftResult, station: StationKind | null): void {
    this.hud.showToast(r.message, 3);
    const used = station ? this.world.stationUsed(station, this.mover.pos) : null;
    const at = used ? cellPoint(used.def.x, used.def.y, 1.1) : this.partyView.heroPoint(0).lerp(this.partyView.heroPoint(1), 0.5);
    this.particles.crafted(at, used ? used.def.kind : null);
    const sounds: SfxId[] =
      op === 'salvage' ? ['item_wood', 'item_metal'] : station === 'forge' ? ['hit', 'item_metal'] : station === 'alchemy' ? ['item_glass', 'drink'] : station === 'altar' ? ['spell', 'item_gem'] : ['item_leather'];
    sounds.forEach((id, i) => this.sound.play(id, { delay: i * 0.18 }));
    if (r.made?.length && op === 'craft') {
      const d = item(r.made[0]);
      if (!d.material) this.sound.play(d.sound, { delay: 0.45 });
    }
    this.partyView.interact();
    this.hud.refresh();
    this.turn++;
    this.spendTime(ACTION_TIME.craft);
  }

  /** Floating combat text above a monster. */
  private floatAt(id: string, text: string, kind: string): void {
    const p = this.monsterViews.headPosition(id);
    if (!p) return;
    p.project(this.view.camera);
    if (p.z > 1) return;
    const rect = this.els.view.getBoundingClientRect();
    const div = document.createElement('div');
    div.className = `floater ${kind}`;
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
      const ticks = this.world.actionTime(target);
      if (this.world.reachable(target, pos)) this.partyView.interact();
      this.handle(this.world.interact(target, pos));
      if (ticks > 0) this.spendTime(ticks);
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
    // A spell lands on its target's body as it is now (the monster may step away in flight);
    // its own blow (no cause) says whether it hits.
    const spells = new Map<string, { at: Vector3; miss: boolean }>();
    for (const e of events) {
      if (e.type !== 'shot' || e.kind !== 'spell') continue;
      const blow = events.find((h): h is HitEvent => h.type === 'monsterHit' && h.id === e.target && !h.cause);
      const at = this.monsterViews.bodyPoint(e.target) ?? cellPoint(e.to.x, e.to.y, BODY_Y);
      spells.set(e.target, { at, miss: !blow || blow.amount <= 0 });
    }
    for (const e of events) {
      if (e.type === 'message') messages.push(e.text);
      else if (e.type === 'sound') {
        if (!e.id.endsWith('_move')) this.sound.play(e.id, { at: { x: e.x, y: e.y }, delay: e.delay });
        // Monsters step a beat after the party, not on top of its own footstep.
        else if (steps.has(e)) this.sound.play(e.id, { at: { x: e.x, y: e.y }, delay: 0.12 + Math.random() * 0.25 });
      } else if (e.type === 'damage') {
        this.particles.heroHurt(this.partyView.heroPoint(e.hero));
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
        const hit = e;
        const kind = this.world.monsters.get(hit.id)?.def.kind ?? '';
        const spell = hit.cause ? undefined : spells.get(hit.id);
        this.particles.later(hit.delay, () => {
          // A spell's blow bursts where its flight ends; a missed spell fizzles out by itself.
          const at = spell ? spell.at : this.monsterViews.bodyPoint(hit.id);
          if (at && !(spell && hit.amount <= 0)) this.particles.hit(at, hit.amount, kind, hit.element, hit.cause);
          const tone = hit.amount === 0 ? 'miss' : hit.cause === 'burn' ? 'fire' : hit.cause === 'poison' ? 'poison' : (hit.element ?? '');
          this.floatAt(hit.id, hit.amount > 0 ? `-${hit.amount}` : 'промах', tone);
        });
      } else if (e.type === 'shot' && e.kind === 'spell') {
        const spell = spells.get(e.target)!;
        this.casts.push({ e, at: spell.at, miss: spell.miss });
      } else if (e.type === 'shot') {
        const from = this.partyView.handPoint(e.hero, e.hand);
        // A bomb or an axe flies as itself.
        const own = (e.kind === 'bomb' || e.kind === 'axe') && !!e.item && this.itemModels.ready(e.item);
        const model = own ? this.itemModels.thrownInstance(e.item!) : null;
        this.particles.shoot(e.kind, from, cellPoint(e.to.x, e.to.y, 0.95), e.flight, e.element, model);
      } else if (e.type === 'fx') {
        const fx = e;
        this.particles.later(fx.delay, () => this.particles.fx(fx.kind, fx.x, fx.y, { element: fx.element, what: fx.what, side: fx.side }));
      } else if (e.type === 'craft') {
        this.hud.sheet.close();
        this.craftPanel.open(e.station);
      } else if (e.type === 'rumble') {
        this.shake = Math.max(this.shake, 1);
        navigator.vibrate?.([40, 60, 40]);
      } else if (e.type === 'levelUp') {
        levelUp = true;
        for (const i of e.heroes) this.particles.levelUp(this.partyView.heroPoint(i));
      } else if (e.type === 'stairs') {
        down = true;
      }
    }
    // Several heroes may level up from one kill: one fanfare.
    if (levelUp) this.sound.play('levelup');
    if (messages.length) this.hud.showToast(messages.join('\n'));
    this.hud.refresh();
    this.craftPanel.refresh();
    if (!this.over && partyDead(this.party)) {
      this.over = true;
      this.sound.stopMusic();
      this.sound.play('gameover');
      this.hud.showGameOver(() => location.reload());
      return;
    }
    if (down) this.descend();
  }

  /** Burning, poisoned and chilled monsters show it. */
  private statusEffects(dt: number): void {
    const now = this.world.time;
    for (const m of this.world.monsters.values()) {
      if (m.dead) continue;
      const chilled = m.chilledUntil > now;
      if (!m.burn && !m.poison && !chilled) continue;
      const at = this.monsterViews.bodyPoint(m.id, this.statusPoint);
      if (at) this.particles.status(at, m.burn > 0, m.poison > 0, chilled, dt);
    }
  }

  private readonly statusPoint = new Vector3();

  /**
   * Send off the spells cast since the last frame, from the staff tip or hand as posed this
   * frame, through the doorways on the line of fire; back-row casters arc over the front row.
   */
  private launchSpells(): void {
    for (const c of this.casts) {
      const e = c.e;
      const from = this.partyView.castPoint(e.hero, e.hand, this.castFrom) ?? cellPoint(e.from.x, e.from.y, CHEST_Y, this.castFrom);
      const allies: Column[] = [];
      if (e.hero >= 2) {
        for (const i of [0, 1]) {
          const col = this.partyView.column(i);
          if (col) allies.push(col);
        }
      }
      this.particles.shoot('spell', from, c.at, e.flight, e.element, null, { miss: c.miss, allies, openings: this.openings(from, c.at), home: e.from });
    }
    this.casts.length = 0;
  }

  /**
   * The doorways a shot from `from` to `to` flies through: doors whose cell lies on the line of
   * fire. Shots go straight along the party's facing, so each frame stands across that axis.
   */
  private openings(from: Vector3, to: Vector3): Opening[] {
    const out: Opening[] = [];
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const flat2 = dx * dx + dz * dz;
    if (flat2 < 1e-8) return out;
    const alongX = Math.abs(dx) >= Math.abs(dz);
    for (const d of this.world.doors.values()) {
      const cx = (d.def.x + 0.5) * CELL;
      const cz = (d.def.y + 0.5) * CELL;
      const u = ((cx - from.x) * dx + (cz - from.z) * dz) / flat2;
      if (u <= 0 || u >= 1 || Math.abs((cx - from.x) * dz - (cz - from.z) * dx) / Math.sqrt(flat2) > CELL / 2) continue;
      const w = SPELL_FX.doorway[d.def.kind];
      out.push({ plane: alongX ? 'x' : 'z', at: alongX ? cx : cz, mid: alongX ? cz : cx, half: w.half, top: w.top });
    }
    return out;
  }

  private refreshLights(): void {
    const p = restPose(this.mover.pos);
    this.torches.assignLights(new Vector3(p.x, 1.2, p.z));
  }

  start(): void {
    this.lastTime = performance.now();
    this.view.renderer.setAnimationLoop((now) => this.frame(now));
  }

  /** Dev: hold the animation loop, to drive frames by hand with devStep (recordings, checks). */
  devPause(paused: boolean): void {
    this.view.renderer.setAnimationLoop(paused ? null : (now) => this.frame(now));
    this.lastTime = performance.now();
  }

  /** Dev: one frame, `dt` seconds after the last (the same frame as the loop runs). */
  devStep(dt: number): void {
    this.frame(this.lastTime + dt * 1000);
  }

  /** Dev tools (the vfx lab) reach the game's parts through this. */
  devParts() {
    return {
      particles: this.particles,
      view: this.view,
      partyView: this.partyView,
      monsterViews: this.monsterViews,
      world: this.world,
      mover: this.mover,
      handle: (events: WorldEvent[]) => this.handle(events),
    };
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
    this.devCamera?.(this.view.camera);
    this.shake = Math.max(0, this.shake - dt * 2.2);
    this.focus.set(pose.x, 1.2, pose.z);
    this.dungeonMesh.cull(this.view.ground.x, this.view.ground.z, pose.yaw);
    this.decorMesh.cull(this.view.ground.x, this.view.ground.z, pose.yaw);
    this.sound.setTorchDistance(this.torches.nearestDistance(this.focus));
    this.view.partyLight.intensity = PARTY_LIGHT * (0.96 + Math.sin(this.time * 5.3) * 0.025 + Math.sin(this.time * 12.9) * 0.015);
    this.torches.update(this.time, dt, this.focus);
    this.entities.update(this.time, dt, this.focus);
    this.monsterViews.update(this.time, dt, this.focus);
    this.partyView.update(pose, dt);
    this.launchSpells();
    this.itemModels.update(this.time);
    this.statusEffects(dt);
    this.particles.update(dt, this.view.camera, this.view.renderer.domElement.height, this.focus);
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
        const fx = this.particles.stats();
        this.els.debug.textContent = `${this.fps} fps · ${this.view.rendererInfo} · ${fx.particles + fx.heads} частиц · свет ${fx.lights} · ${p.x},${p.y} · этаж ${this.depth} · ход ${this.turn}`;
      }
    }
  }
}
