import { type Dir, dirDx, dirDy, turn } from '../core/grid';
import {
  AMBIENCE_IDS,
  type AmbienceId,
  LOOP_PAD,
  LOOP_PERIOD,
  type LoopId,
  reverbSend,
  SFX_VARIANTS,
  SFX_VOLUME,
  type SfxId,
} from '../game/sounds';
import { assetUrl } from '../render/assets';
import { echoImpulse } from './echo';

export type SoundMode = 'all' | 'sfx' | 'off';

const MODE_KEY = 'levers.soundMode';
const MUSIC = ['music_dungeon', 'music_isawit'];
const MUSIC_VOLUME = 0.32;
const SFX_BUS_VOLUME = 0.9;
/** Quiet stretch between music tracks, seconds. */
const MUSIC_GAP: [number, number] = [25, 50];
/** Background ambience level and how long one zone's ambience takes to blend into the next. */
const AMBIENCE_VOLUME = 0.55;
const AMBIENCE_FADE = 3;
/** The shared dungeon echo: decay time to -60 dB and the gap before it starts, seconds. */
const ECHO_SECONDS = 1.4;
const ECHO_PREDELAY = 0.012;
/** Placed sounds farther than this many cells are not played at all. */
const MAX_DISTANCE = 24;

interface Listener {
  x: number;
  y: number;
  dir: Dir;
}

export interface PlayOptions {
  /** Grid cell the sound comes from: farther = quieter and wetter, panned by the party's facing. */
  at?: { x: number; y: number };
  volume?: number;
  /** Playback rate; by default a random ±4% so repeats do not sound identical. */
  rate?: number;
  /** Seconds from now. */
  delay?: number;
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
 * relative to where the party faces) with a shared dungeon echo, a looping torch crackle,
 * a background ambience per kind of place and a music playlist.
 * Nothing plays until `unlock()` runs inside a user gesture (browser autoplay rules).
 */
export class Sound {
  mode: SoundMode = loadMode();
  private ctx: AudioContext | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private echo: GainNode | null = null;
  private torchGain: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly loops = new Map<LoopId, AudioBuffer>();
  private readonly loopLoads = new Map<LoopId, Promise<AudioBuffer | null>>();
  private bed: { id: AmbienceId; src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private lastBed: AmbienceId | null = null;
  private wantBed: AmbienceId | null = null;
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
    this.echo = this.createEcho(ctx, this.sfxBus);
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

  /** One convolution echo for every sound: a send feeds it, its output joins the effects bus. */
  private createEcho(ctx: AudioContext, out: AudioNode): GainNode | null {
    try {
      const input = ctx.createGain();
      const conv = ctx.createConvolver();
      conv.normalize = false; // the impulse is already scaled to unit energy
      const [l, r] = echoImpulse(ctx.sampleRate, ECHO_SECONDS, ECHO_PREDELAY);
      const ir = ctx.createBuffer(2, l.length, ctx.sampleRate);
      ir.getChannelData(0).set(l);
      ir.getChannelData(1).set(r);
      conv.buffer = ir;
      input.connect(conv);
      conv.connect(out);
      return input;
    } catch (e) {
      console.warn('echo unavailable', e);
      return null;
    }
  }

  private async decode(name: string): Promise<AudioBuffer> {
    const res = await fetch(assetUrl(`audio/${name}.mp3`));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return this.ctx!.decodeAudioData(await res.arrayBuffer());
  }

  private async loadAll(): Promise<void> {
    void this.loadLoop('torch').then((buf) => buf && this.startTorch(buf));
    this.updateBed();
    const names: string[] = [];
    for (const [id, n] of Object.entries(SFX_VARIANTS)) for (let i = 0; i < n; i++) names.push(`${id}_${i}`);
    let next = 0;
    const worker = async () => {
      while (next < names.length) {
        const name = names[next++];
        try {
          this.buffers.set(name, await this.decode(name));
        } catch (e) {
          console.warn('sound failed to load', name, e);
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  /** Decoded loop buffer, fetched once (concurrent callers share the request). */
  private loadLoop(id: LoopId): Promise<AudioBuffer | null> {
    const have = this.loops.get(id);
    if (have) return Promise.resolve(have);
    let p = this.loopLoads.get(id);
    if (!p) {
      p = this.decode(id).then(
        (buf) => {
          this.loops.set(id, buf);
          return buf;
        },
        (e) => {
          console.warn('sound failed to load', id, e);
          return null;
        },
      );
      p.finally(() => this.loopLoads.delete(id));
      this.loopLoads.set(id, p);
    }
    return p;
  }

  /** A source looping one period of a padded loop file, started at a random point of it. */
  private loopSource(id: LoopId, buf: AudioBuffer): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = LOOP_PAD;
    src.loopEnd = LOOP_PAD + LOOP_PERIOD[id];
    src.start(0, LOOP_PAD + Math.random() * LOOP_PERIOD[id]);
    return src;
  }

  setListener(l: Listener): void {
    this.listener = l;
  }

  /**
   * Play an effect. `at` places it in a grid cell: farther = quieter (its echo fades more
   * slowly, so distant sounds are wetter), panned left/right relative to the party's facing.
   */
  play(id: SfxId, opts: PlayOptions = {}): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus || this.mode === 'off') return;
    const n = SFX_VARIANTS[id];
    const buf = this.buffers.get(`${id}_${Math.floor(Math.random() * n)}`) ?? this.buffers.get(`${id}_0`);
    if (!buf) return;
    const base = (SFX_VOLUME[id] ?? 1) * (opts.volume ?? 1);
    let dry = base;
    let wet = base * reverbSend(id);
    let pan: number | null = null;
    if (opts.at) {
      const dx = opts.at.x - this.listener.x;
      const dy = opts.at.y - this.listener.y;
      const dist = Math.hypot(dx, dy);
      if (dist > MAX_DISTANCE) return;
      dry *= 1 / (1 + 0.28 * dist ** 1.15);
      wet *= 1 / (1 + 0.12 * dist);
      const r = turn(this.listener.dir, 1);
      const right = dx * dirDx(r) + dy * dirDy(r);
      pan = Math.max(-1, Math.min(1, right / Math.max(1, dist))) * 0.7;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1 + (Math.random() - 0.5) * 0.08;
    const g = ctx.createGain();
    src.connect(g);
    if (pan !== null && ctx.createStereoPanner) {
      // Equal-power panning puts a mono sound at -3 dB per side in the centre; √2 makes a
      // placed sound exactly as loud straight ahead as an unplaced one, and keeps its total
      // power the same wherever it pans.
      g.gain.value = buf.numberOfChannels === 1 ? dry * Math.SQRT2 : dry;
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      p.connect(this.sfxBus);
    } else {
      g.gain.value = dry;
      g.connect(this.sfxBus);
    }
    if (this.echo && wet > 0.002) {
      const w = ctx.createGain();
      w.gain.value = wet;
      src.connect(w);
      w.connect(this.echo);
    }
    src.start(ctx.currentTime + Math.max(0, opts.delay ?? 0));
  }

  // ----------------------------------------------------------------- torch

  private startTorch(buf: AudioBuffer): void {
    if (!this.ctx || !this.sfxBus || this.torchGain) return;
    this.torchGain = this.ctx.createGain();
    this.torchGain.gain.value = 0;
    this.torchGain.connect(this.sfxBus);
    this.loopSource('torch', buf).connect(this.torchGain);
  }

  /** Distance (metres) to the nearest burning torch; the crackle fades with it. */
  setTorchDistance(metres: number): void {
    if (!this.ctx || !this.torchGain) return;
    const v = Math.max(0, 1 - metres / 7) ** 1.5 * 0.45;
    this.torchGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.25);
  }

  // -------------------------------------------------------------- ambience

  /** The background for where the party is (see game/ambience.ts); zones blend over a few seconds. */
  setAmbience(id: AmbienceId): void {
    if (this.wantBed === id) return;
    this.wantBed = id;
    this.updateBed();
  }

  private updateBed(): void {
    const id = this.wantBed;
    if (!this.ctx || !id || this.bed?.id === id) return;
    void this.loadLoop(id).then((buf) => {
      if (buf && this.wantBed === id && this.bed?.id !== id) this.crossfadeBed(id, buf);
    });
  }

  private crossfadeBed(id: AmbienceId, buf: AudioBuffer): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const old = this.bed;
    if (old) {
      const g = old.gain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0, now + AMBIENCE_FADE);
      old.src.stop(now + AMBIENCE_FADE + 0.05);
      this.lastBed = old.id;
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(AMBIENCE_VOLUME, now + AMBIENCE_FADE);
    gain.connect(this.sfxBus!);
    const src = this.loopSource(id, buf);
    src.connect(gain);
    src.onended = () => gain.disconnect();
    this.bed = { id, src, gain };
    // A decoded 20 s stereo bed is several megabytes: keep only this one and the last one
    // (walking back is common); the fading source holds its own reference until it stops.
    for (const k of AMBIENCE_IDS) if (k !== id && k !== this.lastBed) this.loops.delete(k);
  }

  /** Which ambience is playing (for the debug hook and tests). */
  get ambience(): AmbienceId | null {
    return this.bed?.id ?? null;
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
