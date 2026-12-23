/**
 * Tiny synthesized sounds for the adventurer: a squeaky gibberish voice
 * (sawtooth through vowel formant filters) and soft thuds in the snow.
 * No audio files. The AudioContext is created on the first user gesture.
 */

type Vowel = readonly [number, number];
/** First and second formants (Hz) of a few vowels. */
const VOWELS: readonly Vowel[] = [
  [800, 1200], // a
  [500, 900], // o
  [350, 700], // u
  [450, 1900], // e
  [300, 2300], // i
];

export interface Voice {
  /** Call from a user gesture (pointerdown) so browsers allow audio. */
  unlock(): void;
  muted: boolean;
  /** Startled "hey!" when snatched up. */
  yelp(): void;
  /** Feet in the snow (soft) or belly in the snow (hard). */
  thud(hard: boolean): void;
  /** Angry gibberish burst. */
  swear(): void;
  /** Low muttering. */
  grumble(): void;
}

export function createVoice(random: () => number = Math.random): Voice {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;

  function ready(): AudioContext | null {
    if (!ctx || !master || voice.muted || ctx.state !== 'running') return null;
    return ctx;
  }

  /** One syllable: a pitched buzz shaped into a vowel. */
  function syllable(at: number, f0: number, f0End: number, length: number, vowel: Vowel, volume: number): void {
    const c = ctx!;
    const osc = c.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f0, at);
    osc.frequency.exponentialRampToValueAtTime(f0End, at + length);
    const env = c.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(volume, at + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(env);
    // Small person, small vocal tract: formants shifted up.
    for (const [i, f] of vowel.entries()) {
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f * 1.35;
      bp.Q.value = 7;
      const g = c.createGain();
      g.gain.value = i === 0 ? 1.6 : 0.9;
      env.connect(bp).connect(g).connect(master!);
    }
    osc.start(at);
    osc.stop(at + length + 0.02);
  }

  function babble(count: number, pitch: number, speed: number, volume: number, falling: boolean): void {
    const c = ready();
    if (!c) return;
    let t = c.currentTime + 0.01;
    for (let i = 0; i < count; i++) {
      const len = speed * (0.7 + random() * 0.6);
      const f = pitch * (0.85 + random() * 0.35) * (falling ? 1 - (0.25 * i) / count : 1);
      const vowel = VOWELS[Math.floor(random() * VOWELS.length)];
      syllable(t, f, f * (0.8 + random() * 0.3), len, vowel, volume);
      t += len + speed * 0.25 * random();
    }
  }

  const voice: Voice = {
    muted: false,
    unlock() {
      if (!ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        ctx = new Ctor();
        master = ctx.createGain();
        master.gain.value = 0.5;
        const comp = ctx.createDynamicsCompressor();
        master.connect(comp).connect(ctx.destination);
        noise = ctx.createBuffer(1, ctx.sampleRate * 0.4, ctx.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = random() * 2 - 1;
      }
      if (ctx.state === 'suspended') void ctx.resume();
    },
    yelp() {
      const c = ready();
      if (!c) return;
      const t = c.currentTime + 0.01;
      syllable(t, 520, 820, 0.16, VOWELS[3], 0.22);
    },
    thud(hard) {
      const c = ready();
      if (!c || !noise) return;
      const t = c.currentTime + 0.005;
      // Snow crunch: filtered noise burst.
      const src = c.createBufferSource();
      src.buffer = noise;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = hard ? 1400 : 2200;
      const g = c.createGain();
      g.gain.setValueAtTime(hard ? 0.5 : 0.18, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (hard ? 0.22 : 0.1));
      src.connect(lp).connect(g).connect(master!);
      src.start(t);
      src.stop(t + 0.3);
      if (hard) {
        const osc = c.createOscillator();
        osc.frequency.setValueAtTime(140, t);
        osc.frequency.exponentialRampToValueAtTime(45, t + 0.15);
        const og = c.createGain();
        og.gain.setValueAtTime(0.5, t);
        og.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        osc.connect(og).connect(master!);
        osc.start(t);
        osc.stop(t + 0.2);
      }
    },
    swear() {
      babble(7 + Math.floor(random() * 4), 470, 0.075, 0.3, false);
    },
    grumble() {
      babble(4, 260, 0.11, 0.16, true);
    },
  };
  return voice;
}
