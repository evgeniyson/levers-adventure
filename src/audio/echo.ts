/**
 * Impulse response of the shared dungeon echo: a short pre-delay, a dense burst of early
 * reflections and an exponentially decaying tail that darkens as it fades (stone soaks up the
 * highs first). The two channels are independent noise, so the echo spreads wide in stereo.
 *
 * Each channel is scaled to unit energy: a send of `s` puts the echo s² (in energy) under the
 * dry sound, whatever the length or sample rate.
 */
export function echoImpulse(rate: number, seconds: number, predelay: number, seed = 0x2545f491): [Float32Array, Float32Array] {
  const pre = Math.round(predelay * rate);
  const n = pre + Math.round(seconds * rate);
  let s = seed | 0 || 1;
  const rnd = () => {
    // xorshift32: the same echo on every device and every run.
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < 2; ch++) {
    const d = new Float32Array(n);
    let lp = 0;
    let energy = 0;
    for (let i = 0; i < n - pre; i++) {
      const t = i / rate;
      // One-pole low-pass, bright at first and duller as the tail decays; `norm` keeps the
      // filtered noise at a constant level so only `env` shapes the loudness.
      const a = 0.85 * Math.exp(-2.2 * t) + 0.12;
      lp += a * (rnd() - lp);
      const norm = Math.sqrt((2 - a) / a);
      // -60 dB after `seconds`, plus a short burst of early reflections and a 4 ms fade-in.
      const env = Math.exp((-6.91 * t) / seconds) * (1 + 1.5 * Math.exp(-t / 0.03)) * Math.min(1, t / 0.004);
      const v = lp * norm * env;
      d[pre + i] = v;
      energy += v * v;
    }
    const k = energy > 0 ? 1 / Math.sqrt(energy) : 0;
    for (let i = pre; i < n; i++) d[i] *= k;
    channels.push(d);
  }
  return [channels[0], channels[1]];
}
