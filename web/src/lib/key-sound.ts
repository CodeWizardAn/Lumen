let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;

function audio() {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function noiseBuffer(c: AudioContext) {
  if (!noise) {
    noise = c.createBuffer(1, Math.floor(c.sampleRate * 0.12), c.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return noise;
}

function burst(c: AudioContext, at: number, freq: number, level: number, length: number) {
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = freq * (0.94 + Math.random() * 0.12);
  filter.Q.value = 1.2;
  const gain = c.createGain();
  gain.gain.setValueAtTime(level, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  src.connect(filter).connect(gain).connect(c.destination);
  src.start(at);
  src.stop(at + length + 0.02);
}

function thock(c: AudioContext, at: number, from: number, to: number, level: number) {
  const osc = c.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + 0.07);
  const gain = c.createGain();
  gain.gain.setValueAtTime(level, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.09);
  osc.connect(gain).connect(c.destination);
  osc.start(at);
  osc.stop(at + 0.1);
}

/** A clicky mechanical switch: a bright clack on the way down, a softer tick on release. */
export function playKey(kind: "down" | "up") {
  const c = audio();
  if (!c) return;
  const t = c.currentTime;
  if (kind === "down") {
    burst(c, t, 2800, 0.5, 0.045);
    burst(c, t + 0.011, 4200, 0.22, 0.03);
    thock(c, t, 200, 95, 0.4);
  } else {
    burst(c, t, 2000, 0.26, 0.032);
    thock(c, t, 250, 150, 0.18);
  }
}

let listen: HTMLAudioElement | null = null;

/** The app's own "I'm listening" cue, played when both keys are held. */
export function playListen() {
  if (typeof window === "undefined") return;
  listen ??= Object.assign(new Audio("/sounds/listen.mp3"), { volume: 0.35 });
  listen.currentTime = 0;
  void listen.play().catch(() => {});
}

let gotIt: HTMLAudioElement | null = null;

/** The app's "got it" cue, for confirming a choice. */
export function playGotIt() {
  if (typeof window === "undefined") return;
  gotIt ??= Object.assign(new Audio("/sounds/got-it.mp3"), { volume: 0.4 });
  gotIt.currentTime = 0;
  void gotIt.play().catch(() => {});
}
