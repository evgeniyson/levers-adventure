import { describe, expect, it } from 'vitest';
import { echoImpulse } from '../src/audio/echo';
import { ambienceAt } from '../src/game/ambience';
import { generateLevel } from '../src/world/gen/populate';
import { Dungeon } from '../src/world/Dungeon';

describe('dungeon echo impulse', () => {
  const rate = 48000;
  const [l, r] = echoImpulse(rate, 1.4, 0.012);

  it('is finite, starts after the pre-delay and has unit energy per channel', () => {
    for (const ch of [l, r]) {
      expect(ch.length).toBe(Math.round(0.012 * rate) + Math.round(1.4 * rate));
      expect(ch.every(Number.isFinite)).toBe(true);
      expect(ch.subarray(0, Math.round(0.012 * rate)).every((v) => v === 0)).toBe(true);
      expect(ch.reduce((s, v) => s + v * v, 0)).toBeCloseTo(1, 4);
    }
  });

  it('decays by about 60 dB over its length', () => {
    const energy = (a: Float32Array, from: number, to: number) => a.subarray(from, to).reduce((s, v) => s + v * v, 0);
    const n = l.length;
    const tenth = Math.floor(n / 10);
    const head = energy(l, 0, tenth);
    const tail = energy(l, n - tenth, n);
    expect(10 * Math.log10(tail / head)).toBeLessThan(-40);
  });

  it('is wide: left and right are uncorrelated', () => {
    let lr = 0;
    for (let i = 0; i < l.length; i++) lr += l[i] * r[i];
    expect(Math.abs(lr)).toBeLessThan(0.05);
  });

  it('is the same on every run', () => {
    const [l2] = echoImpulse(rate, 1.4, 0.012);
    expect(l2).toEqual(l);
  });
});

describe('ambience zones', () => {
  // Four themed areas side by side: dungeon | crypt | cave | mine.
  const rows = [
    '##########KKKKKKKKKRRRRRRRRREEEEEEEEE',
    '#........#KbbbbbbbKR:::::::RE,,,,,,,E',
    '#........#KbbbbbbbKR:::::::RE,,,,,,,E',
    '#.........bbbbbbbbb:::::::::,,,,,,,,E',
    '#........#KbbbbbbbKR:::::::RE,,,,,,,E',
    '#........#KbbbbbbbKR:::::::RE,,,,,,,E',
    '##########KKKKKKKKKRRRRRRRRREEEEEEEEE',
  ];
  const d = Dungeon.fromAscii(rows);

  it('names the place by what it is built of', () => {
    expect(ambienceAt(d, 4, 3)).toBe('amb_dungeon');
    expect(ambienceAt(d, 14, 3)).toBe('amb_crypt');
    expect(ambienceAt(d, 23, 3)).toBe('amb_caves');
    expect(ambienceAt(d, 32, 3)).toBe('amb_mine');
  });

  it('switches a little way past a border, and back a little way before it', () => {
    // Walk along the middle row from the dungeon into the crypt and back.
    let current = ambienceAt(d, 2, 3);
    let inAt = -1;
    for (let x = 3; x <= 17; x++) {
      const next = ambienceAt(d, x, 3, current);
      if (next !== current && inAt < 0) inAt = x;
      current = next;
    }
    expect(current).toBe('amb_crypt');
    let outAt = -1;
    for (let x = 16; x >= 1; x--) {
      const next = ambienceAt(d, x, 3, current);
      if (next !== current && outAt < 0) outAt = x;
      current = next;
    }
    expect(current).toBe('amb_dungeon');
    // The doorway is x = 10: both switches happen near it, with room to step back and forth.
    expect(inAt).toBeGreaterThanOrEqual(10);
    expect(inAt).toBeLessThanOrEqual(13);
    expect(outAt).toBeGreaterThanOrEqual(6);
    expect(outAt).toBeLessThanOrEqual(9);
    expect(inAt - outAt).toBeGreaterThanOrEqual(3);
  });

  it('does not flicker while wandering through generated levels', () => {
    const D = [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ];
    for (const kind of ['rooms', 'caves', 'catacombs', 'mine', 'mixed'] as const) {
      const level = generateLevel({ seed: 7, depth: 3, kind });
      const dg = Dungeon.fromAscii(level.map);
      let { x, y } = level.start;
      let seed = 12345;
      const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
      let dir = 0;
      let current = ambienceAt(dg, x, y);
      const history: string[] = [];
      let flickers = 0;
      for (let step = 0; step < 3000; step++) {
        // Walk on mostly straight, turning now and then and at walls, like a player exploring.
        const ok = (k: number) => dg.cell(x + D[k][0], y + D[k][1]).floor !== null;
        if (!ok(dir) || rnd() < 0.25) {
          const opts = [0, 1, 2, 3].filter(ok);
          dir = opts[Math.floor(rnd() * opts.length)];
        }
        x += D[dir][0];
        y += D[dir][1];
        const next = ambienceAt(dg, x, y, current);
        // Back to a zone left only a couple of steps ago: the background would audibly flap.
        if (next !== current && history.slice(-2).includes(next)) flickers++;
        current = next;
        history.push(current);
      }
      expect(flickers, kind).toBe(0);
    }
  });
});
