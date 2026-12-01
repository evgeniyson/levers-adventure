import { type Dir, dirDx, dirDy, turn } from '../core/grid';
import { SFX_VARIANTS, SFX_VOLUME, type SfxId } from '../game/sounds';
import { assetUrl } from '../render/assets';

export type SoundMode = 'all' | 'sfx' | 'off';

const MODE_KEY = 'levers.soundMode';
const MUSIC = ['music_dungeon', 'music_isawit'];
const MUSIC_VOLUME = 0.32;
const SFX_BUS_VOLUME = 0.9;
/** Quiet stretch between music tracks, seconds. */
const MUSIC_GAP: [number, number] = [25, 50];

interface Listener {
  x: number;
  y: number;
  dir: Dir;
}

function loadMode(): SoundMode {
  try {
    const m = localStorage.getItem(MODE_KEY);
    if (m === 'all' || m === 'sfx' || m === 'off') return m;
  } catch {
    /* storage blocked */
  }
  return 'all';
}

/**
 * Web Audio sound system: one-shot effects (optionally placed in the dungeon and panned
 * relative to where the party faces), a looping torch crackle and a music playlist.
 * Nothing plays until `unlock()` runs inside a user gesture (browser autoplay rules).
 */
export class Sound {
  mode: SoundMode = loadMode();
  private ctx: AudioContext | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private torchGain: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private listener: Listener = { x: 0, y: 0, dir: 0 };
  private music: HTMLAudioElement | null = null;
  private musicIndex = 0;
  private musicTimer = 0;
  private musicStopped = false;

  /** Create/resume the audio context. Call from a tap/click handler. */
  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      // Respect the iPhone silent switch and mix with other apps, like most games.
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'ambient';
    } catch {
      /* not supported */
    }
    const ctx = new AC();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.connect(ctx.destination);
    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(master);
    this.musicBus = ctx.createGain();
    this.musicBus.connect(master);
    this.applyMode();
    void ctx.resume();
    this.startMusic();
    void this.loadAll();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        void ctx.suspend();
        this.music?.pause();
      } else {
        void ctx.resume();
        if (this.mode === 'all' && !this.musicStopped && this.music && this.musicTimer === 0) void this.music.play().catch(() => {});
      }
    });
  }

  private async loadAll(): Promise<void> {
    const names: string[] = ['torch'];
    for (const [id, n] of Object.entries(SFX_VARIANTS)) for (let i = 0; i < n; i++) names.push(`${id}_${i}`);
    let next = 0;
    const worker = async () => {
      while (next < names.length) {
        const name = names[next++];
        try {
          const res = await fetch(assetUrl(`audio/${name}.mp3`));
          const data = await res.arrayBuffer();
          this.buffers.set(name, await this.ctx!.decodeAudioData(data));
          if (name === 'torch') this.startTorch();
        } catch (e) {
          console.warn('sound failed to load', name, e);
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  setListener(l: Listener): void {
    this.listener = l;
  }

  /**
   * Play an effect. `at` places it in a grid cell: farther = quieter, panned left/right
   * relative to the party's facing.
   */
  play(id: SfxId, opts: { at?: { x: number; y: number }; volume?: number; rate?: number } = {}): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus || this.mode === 'off') return;
    const n = SFX_VARIANTS[id];
    const buf = this.buffers.get(`${id}_${Math.floor(Math.random() * n)}`) ?? this.buffers.get(`${id}_0`);
    if (!buf) return;
    let gain = (SFX_VOLUME[id] ?? 1) * (opts.volume ?? 1);
    let pan = 0;
    if (opts.at) {
      const dx = opts.at.x - this.listener.x;
      const dy = opts.at.y - this.listener.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 24) return;
      gain *= 1 / (1 + 0.28 * dist ** 1.15);
      const r = turn(this.listener.dir, 1);
      const right = dx * dirDx(r) + dy * dirDy(r);
      pan = Math.max(-1, Math.min(1, right / Math.max(1, dist))) * 0.7;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1 + (Math.random() - 0.5) * 0.08;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g);
    if (pan !== 0 && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      p.connect(this.sfxBus);
    } else {
      g.connect(this.sfxBus);
    }
    src.start();
  }

  // ----------------------------------------------------------------- torch

  private startTorch(): void {
    const ctx = this.ctx!;
    const buf = this.buffers.get('torch')!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    // Skip MP3 encoder padding at both ends so the loop has no gap.
    src.loopStart = 0.05;
    src.loopEnd = buf.duration - 0.05;
    this.torchGain = ctx.createGain();
    this.torchGain.gain.value = 0;
    src.connect(this.torchGain);
    this.torchGain.connect(this.sfxBus!);
    src.start(0, 0.05);
  }

  /** Distance (metres) to the nearest burning torch; the crackle fades with it. */
  setTorchDistance(metres: number): void {
    if (!this.ctx || !this.torchGain) return;
    const v = Math.max(0, 1 - metres / 7) ** 1.5 * 0.45;
    this.torchGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.25);
  }

  // ----------------------------------------------------------------- music

  private startMusic(): void {
    if (!this.ctx || !this.musicBus) return;
    const el = new Audio();
    el.preload = 'auto';
    this.music = el;
    try {
      this.ctx.createMediaElementSource(el).connect(this.musicBus);
    } catch {
      el.volume = MUSIC_VOLUME; // fallback: plain element volume
    }
    el.addEventListener('ended', () => {
      // A quiet stretch between tracks keeps the dungeon eerie.
      const gap = MUSIC_GAP[0] + Math.random() * (MUSIC_GAP[1] - MUSIC_GAP[0]);
      this.musicTimer = window.setTimeout(() => {
        this.musicTimer = 0;
        this.musicIndex = (this.musicIndex + 1) % MUSIC.length;
        this.playTrack();
      }, gap * 1000);
    });
    this.playTrack();
  }

  private playTrack(): void {
    if (!this.music || this.musicStopped) return;
    this.music.src = assetUrl(`audio/${MUSIC[this.musicIndex]}.mp3`);
    if (this.mode === 'all') void this.music.play().catch(() => {});
  }

  stopMusic(): void {
    this.musicStopped = true;
    this.music?.pause();
    if (this.musicTimer) clearTimeout(this.musicTimer);
  }

  // ------------------------------------------------------------------ mode

  /** Cycle: everything → effects only → silent. Returns the new mode. */
  cycleMode(): SoundMode {
    this.mode = this.mode === 'all' ? 'sfx' : this.mode === 'sfx' ? 'off' : 'all';
    try {
      localStorage.setItem(MODE_KEY, this.mode);
    } catch {
      /* storage blocked */
    }
    this.applyMode();
    return this.mode;
  }

  private applyMode(): void {
    if (!this.ctx || !this.sfxBus || !this.musicBus) return;
    const t = this.ctx.currentTime;
    this.sfxBus.gain.setTargetAtTime(this.mode === 'off' ? 0 : SFX_BUS_VOLUME, t, 0.05);
    this.musicBus.gain.setTargetAtTime(this.mode === 'all' ? MUSIC_VOLUME : 0, t, 0.3);
    if (this.music) {
      if (this.mode === 'all' && !this.musicStopped && this.musicTimer === 0) void this.music.play().catch(() => {});
      else if (this.mode !== 'all') this.music.pause();
    }
  }
}
