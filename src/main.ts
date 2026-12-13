import '@fontsource/tiny5/400.css';
import './ui/style.css';
import { Sound } from './audio/Sound';
import { MODEL_CREDITS, SOUND_PACKS } from './credits';
import { Game, type RunConfig } from './game/Game';
import { MONSTER_KINDS } from './game/monsters';
import { hashSeed } from './core/rng';
import { GEN_KINDS, type GenKind } from './world/gen/generators';
import { HEROES } from './game/party';
import { ITEMS } from './game/items';
import { assetUrl, loadIconTextures, loadSurfaceTextures } from './render/assets';
import { loadMonsterModels } from './render/monsterModels';
import { loadEnvKit } from './render/envKit';
import { loadHeroModels } from './render/heroModels';
import { loadPropModels } from './render/propModels';
import { parseDir } from './core/grid';
import { LEVEL_1 } from './world/levels/level1';

const VERSION = '0.11 · эффекты заклинаний';

/** Strip the origin and hash noise so the location fits on a phone screen. */
function shortStack(stack: string | undefined): string {
  if (!stack) return '';
  return stack
    .split('\n')
    .slice(0, 4)
    .map((l) => l.replace(location.origin, '').trim())
    .join('\n');
}

function showFatal(message: string, details = ''): void {
  let box = document.getElementById('fatal');
  if (!box) {
    box = document.createElement('div');
    box.id = 'fatal';
    box.addEventListener('click', () => box!.remove());
    document.body.appendChild(box);
  }
  box.textContent =
    `Ошибка: ${message}\n${details ? `${details}\n` : ''}` +
    `Сборка ${__BUILD__}. Сделай скриншот и пришли мне. (Тап — закрыть)`;
}

window.addEventListener('error', (e) => {
  // Opaque "Script error." events come from other origins (browser extensions, injected
  // scripts). They carry no details and are not the game's errors.
  if (!e.error && (!e.filename || e.message === 'Script error.')) {
    console.warn('Ignored foreign script error:', e.message, e.filename);
    return;
  }
  const where = e.filename ? `${e.filename.replace(location.origin, '')}:${e.lineno}:${e.colno}` : '';
  showFatal(e.message || String(e.error), shortStack(e.error?.stack) || where);
});
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  showFatal(String(r?.message ?? r), shortStack(r?.stack));
});

function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

function preloadImage(src: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve();
    img.src = src;
  });
}

async function enterFullscreen(): Promise<void> {
  const root = document.documentElement;
  try {
    if (!document.fullscreenElement && root.requestFullscreen) await root.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    /* not allowed (iOS Safari) — fine */
  }
  try {
    await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape');
  } catch {
    /* orientation lock unsupported — fine */
  }
}

function showCredits(): void {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const rows = (list: typeof MODEL_CREDITS) =>
    list
      .map((c) => `<li><b>${esc(c.what)}</b> — <a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.title)}</a>, ${esc(c.author)} <i>(${esc(c.license)})</i></li>`)
      .join('');
  const box = document.createElement('div');
  box.className = 'credits';
  box.innerHTML = `<div class="credits-inner">
      <h2>Авторы</h2>
      <p>Портреты, предметы и текстуры — созданы для этой игры.<br/>Четыре героя в 3D (Торвик, Изольда, Лиорен, Альдрик) — модели с анимациями, сделаны для этой игры.<br/>Двери, решётки, сундуки, рычаги и факелы — воксельный набор «Ash Vault», сделан для этой игры.<br/>Стены, полы, потолки и колонны — модульный воксельный набор «Камень и рельеф», сделан для этой игры.<br/>Оружие, щиты, доспехи, кольца, зелья, еда и материалы — 180 воксельных 3D-моделей, сделаны для этой игры.<br/>Голоса героев, фоновые звуки подземелий, факел, шаги и многие эффекты — созданы для этой игры в <a href="https://elevenlabs.io" target="_blank" rel="noopener">ElevenLabs</a>.</p>
      <h3>3D-модели</h3><ul>${rows(MODEL_CREDITS)}</ul>
      <h3>Звук, музыка, шрифт</h3><ul>${rows(SOUND_PACKS)}</ul>
      <button class="btn" type="button">Закрыть</button>
    </div>`;
  box.querySelector('button')!.addEventListener('click', () => box.remove());
  document.body.appendChild(box);
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const debug = params.has('debug');
  const app = document.getElementById('app')!;
  app.innerHTML = `
    <main class="layout">
      <section class="view" id="view">
        <div class="vignette"></div>
        ${debug ? '<div class="debug no-swipe" id="debug"></div>' : ''}
      </section>
      <aside class="panel" id="panel"></aside>
    </main>
    <div class="title" id="title">
      <div class="title-inner">
        <h1>Levers<br/>Adventure</h1>
        <p class="subtitle">пре-альфа · ${VERSION}<br/><span class="build">сборка ${__BUILD__}</span></p>
        <div class="progress"><i id="progress"></i></div>
        <div class="title-buttons">
          <button class="btn" id="start" type="button" disabled>Загрузка…</button>
          <button class="btn btn-alt" id="start-random" type="button" disabled>Случайное подземелье</button>
        </div>
        <p class="hint">Крестовина или свайпы — ходьба. Тап по рычагу, двери, сундуку или предмету — действие.<br/>Тап по оружию героя — удар, долгое нажатие — взять предмет. Часы — ждать.<br/>Тап по портрету — лист героя. Свиток слева — карта. Лестница ведёт глубже.</p>
        <button class="link-btn" id="credits-btn" type="button">Авторы</button>
      </div>
    </div>
    <div class="rotate"><div>Поверни телефон<br/>горизонтально</div></div>
  `;

  if (!hasWebGL2()) {
    const btn = document.getElementById('start')!;
    btn.textContent = 'Не поддерживается';
    showFatal('Браузер не поддерживает WebGL2 — 3D-графика не запустится.', 'Обнови браузер или открой в Safari/Chrome.');
    return;
  }

  document.getElementById('credits-btn')!.addEventListener('click', showCredits);

  const bar = document.getElementById('progress')!;
  const images = [
    ...HEROES.map((h) => assetUrl(`portraits/${h.portrait}.png`)),
    ...[...ITEMS.values()].map((d) => assetUrl(`items/${d.icon}.png`)),
  ];
  let imagesDone = 0;
  let texDone = 0;
  let texTotal = 1;
  const report = () => {
    const done = imagesDone + texDone;
    bar.style.width = `${(100 * done) / (images.length + texTotal)}%`;
  };
  const kinds = MONSTER_KINDS;
  const [textures, icons, monsters, props, env, heroes] = await Promise.all([
    loadSurfaceTextures((d, t) => {
      texDone = d;
      texTotal = t;
      report();
    }),
    loadIconTextures([...ITEMS.values()].map((d) => d.icon)),
    loadMonsterModels(kinds),
    loadPropModels(),
    loadEnvKit(),
    loadHeroModels(HEROES.map((h) => h.id)),
    Promise.all(images.map((src) => preloadImage(src).then(() => (imagesDone++, report())))),
  ]);

  // Debug: ?vfx opens the spell-effect tools (?vfx=lab on their test floor, loaded only then);
  // ?at=x,y,dir starts the party elsewhere on the first floor (only with ?debug).
  const vfx = debug ? params.get('vfx') : null;
  const lab = vfx !== null ? await import('./dev/vfxLab') : null;
  let level = vfx === 'lab' ? (await import('./world/levels/vfxLab')).VFX_LAB : LEVEL_1;
  const at = params.get('at');
  if (debug && at) {
    const [x, y, d] = at.split(',');
    level = { ...level, start: { x: Number(x), y: Number(y), dir: parseDir(d ?? 'N') } };
  }
  const seedParam = params.get('seed');
  const gen = params.get('gen') as GenKind | null;

  const sound = new Sound();
  let started = false;
  const begin = (random: boolean) => {
    if (started) return;
    started = true;
    sound.unlock(); // must happen inside the tap for iOS/Chrome autoplay rules
    void enterFullscreen();
    const seed = seedParam ? hashSeed(seedParam) : Math.floor(Math.random() * 2 ** 31);
    const run: RunConfig = random
      ? { seed, depth: Math.max(1, Number(params.get('depth') ?? 1)), kind: gen && GEN_KINDS.includes(gen) ? gen : undefined }
      : { seed, depth: 1, firstLevel: level };
    const game = new Game(
      run,
      { textures, icons, monsters, props, env, heroes },
      {
        view: document.getElementById('view')!,
        panel: document.getElementById('panel')!,
        debug: document.getElementById('debug'),
      },
      sound,
    );
    game.start();
    if (debug) Object.assign(window, { __game: game, __sound: sound });
    if (lab) Object.assign(window, { __vfx: lab.installVfxLab(game, document.getElementById('view')!) });
    document.getElementById('title')!.classList.add('hidden');
  };

  const startBtn = document.getElementById('start') as HTMLButtonElement;
  const randomBtn = document.getElementById('start-random') as HTMLButtonElement;
  startBtn.disabled = false;
  randomBtn.disabled = false;
  startBtn.textContent = 'Начать';
  startBtn.addEventListener('click', () => begin(false), { once: true });
  randomBtn.addEventListener('click', () => begin(true), { once: true });
}

boot().catch((e: unknown) => showFatal(e instanceof Error ? e.message : String(e)));
