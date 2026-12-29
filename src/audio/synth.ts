import type { SfxCueId } from "./cues";

/**
 * Minimal WebAudio subset used by the cue engine. Narrow structural types keep the synth
 * testable with a fake context in jsdom (which has no `AudioContext`) and avoid coupling the
 * engine to DOM implementation details.
 */
export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
}

export interface AudioNodeLike {
  connect(destination: unknown): AudioNodeLike;
  disconnect?(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: string;
  readonly frequency: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: string;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly state: string;
  readonly destination: unknown;
  createGain(): GainNodeLike;
  createOscillator(): OscillatorNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  resume?(): Promise<void> | void;
  close?(): Promise<void> | void;
}

export interface AmbienceHandle {
  readonly stop: () => void;
}

const MIN_GAIN = 0.0001;
const NOISE_SECONDS = 1;

export function createDefaultAudioContext(): AudioContextLike | null {
  const scope = globalThis as unknown as {
    AudioContext?: new () => unknown;
    webkitAudioContext?: new () => unknown;
  };
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
  if (typeof Ctor !== "function") return null;
  return new Ctor() as AudioContextLike;
}

function safeSet(param: AudioParamLike, value: number, at: number): void {
  param.setValueAtTime(Math.max(MIN_GAIN, value), at);
}

function safeLinearRamp(param: AudioParamLike, value: number, at: number): void {
  param.linearRampToValueAtTime(Math.max(MIN_GAIN, value), at);
}

function safeExpRamp(param: AudioParamLike, value: number, at: number): void {
  param.exponentialRampToValueAtTime(Math.max(MIN_GAIN, value), at);
}

function scheduleOscillator(
  context: AudioContextLike,
  destination: AudioNodeLike,
  options: {
    readonly type: "sine" | "triangle" | "sawtooth" | "square";
    readonly frequency: number;
    readonly endFrequency?: number;
    readonly start: number;
    readonly duration: number;
    readonly peak: number;
    readonly attack?: number;
  },
): void {
  const peak = Math.max(MIN_GAIN, options.peak);
  if (peak <= MIN_GAIN) return;
  const attack = Math.min(options.attack ?? 0.008, options.duration * 0.5);
  const osc = context.createOscillator();
  osc.type = options.type;
  safeSet(osc.frequency, options.frequency, options.start);
  if (options.endFrequency !== undefined) {
    safeExpRamp(osc.frequency, options.endFrequency, options.start + options.duration);
  }
  const gain = context.createGain();
  safeSet(gain.gain, MIN_GAIN, options.start);
  safeLinearRamp(gain.gain, peak, options.start + attack);
  safeExpRamp(gain.gain, MIN_GAIN, options.start + options.duration);
  osc.connect(gain);
  gain.connect(destination);
  osc.start(options.start);
  osc.stop(options.start + options.duration + 0.03);
}

const noiseBuffers = new WeakMap<AudioContextLike, AudioBufferLike>();

function noiseBufferFor(context: AudioContextLike): AudioBufferLike {
  const cached = noiseBuffers.get(context);
  if (cached) return cached;
  const length = Math.max(1, Math.ceil(context.sampleRate * NOISE_SECONDS));
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x9e3779b9;
  for (let i = 0; i < data.length; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  noiseBuffers.set(context, buffer);
  return buffer;
}

function scheduleNoise(
  context: AudioContextLike,
  destination: AudioNodeLike,
  options: {
    readonly start: number;
    readonly duration: number;
    readonly peak: number;
    readonly filterType: "lowpass" | "bandpass" | "highpass";
    readonly frequency: number;
    readonly endFrequency?: number;
    readonly q?: number;
    readonly attack?: number;
  },
): void {
  const peak = Math.max(MIN_GAIN, options.peak);
  if (peak <= MIN_GAIN) return;
  const source = context.createBufferSource();
  source.buffer = noiseBufferFor(context);
  const filter = context.createBiquadFilter();
  filter.type = options.filterType;
  safeSet(filter.frequency, options.frequency, options.start);
  if (options.endFrequency !== undefined) {
    safeExpRamp(filter.frequency, options.endFrequency, options.start + options.duration);
  }
  filter.Q.value = options.q ?? 0.7;
  const gain = context.createGain();
  const attack = Math.min(options.attack ?? 0.01, options.duration * 0.4);
  safeSet(gain.gain, MIN_GAIN, options.start);
  safeLinearRamp(gain.gain, peak, options.start + attack);
  safeExpRamp(gain.gain, MIN_GAIN, options.start + options.duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);
  source.start(options.start);
  source.stop(options.start + options.duration + 0.03);
}

export interface SfxSynthOptions {
  readonly pitch: number;
  readonly gain: number;
}

/**
 * Schedules one procedural cue on the context's sfx bus. Mirrors the five package B cue
 * designs (short hit transient + body, filtered sweep, arpeggio chime, low stab + sub).
 */
export function playProceduralSfx(
  context: AudioContextLike,
  cue: SfxCueId,
  destination: AudioNodeLike,
  options: SfxSynthOptions,
): void {
  const t = context.currentTime + 0.005;
  const pitch = Math.min(2, Math.max(0.5, Number.isFinite(options.pitch) ? options.pitch : 1));
  const gain = Math.max(0, Number.isFinite(options.gain) ? options.gain : 0);
  if (gain <= 0) return;

  switch (cue) {
    case "melee-impact": {
      // Hit transient + low body + band-passed blade ring.
      scheduleOscillator(context, destination, { type: "triangle", frequency: 210 * pitch, endFrequency: 80 * pitch, start: t, duration: 0.14, peak: 0.5 * gain });
      scheduleOscillator(context, destination, { type: "sine", frequency: 900 * pitch, endFrequency: 620 * pitch, start: t, duration: 0.06, peak: 0.16 * gain });
      scheduleNoise(context, destination, { start: t, duration: 0.18, peak: 0.32 * gain, filterType: "bandpass", frequency: 1200 * pitch, endFrequency: 800 * pitch, q: 1.1 });
      return;
    }
    case "floor-ascent": {
      // Updraft sweep + stair riser + threshold sparkle.
      scheduleNoise(context, destination, { start: t, duration: 0.75, peak: 0.26 * gain, filterType: "bandpass", frequency: 220 * pitch, endFrequency: 1900 * pitch, q: 0.9, attack: 0.08 });
      scheduleOscillator(context, destination, { type: "triangle", frequency: 110 * pitch, endFrequency: 440 * pitch, start: t, duration: 0.8, peak: 0.16 * gain, attack: 0.12 });
      scheduleOscillator(context, destination, { type: "sine", frequency: 1320 * pitch, endFrequency: 1760 * pitch, start: t + 0.42, duration: 0.3, peak: 0.08 * gain, attack: 0.02 });
      return;
    }
    case "floor-descent": {
      scheduleNoise(context, destination, { start: t, duration: 0.75, peak: 0.26 * gain, filterType: "bandpass", frequency: 1600 * pitch, endFrequency: 180 * pitch, q: 0.9, attack: 0.06 });
      scheduleOscillator(context, destination, { type: "triangle", frequency: 440 * pitch, endFrequency: 110 * pitch, start: t, duration: 0.8, peak: 0.16 * gain, attack: 0.05 });
      scheduleOscillator(context, destination, { type: "sine", frequency: 660 * pitch, endFrequency: 330 * pitch, start: t + 0.35, duration: 0.35, peak: 0.07 * gain, attack: 0.02 });
      return;
    }
    case "reward-chime": {
      // Reward arpeggio + gold shimmer.
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((note, index) => {
        const start = t + index * 0.07;
        scheduleOscillator(context, destination, { type: "sine", frequency: note * pitch, start, duration: 0.55, peak: 0.16 * gain, attack: 0.006 });
        scheduleOscillator(context, destination, { type: "triangle", frequency: note * pitch * 2, start, duration: 0.25, peak: 0.04 * gain, attack: 0.006 });
      });
      scheduleOscillator(context, destination, { type: "sine", frequency: 2093 * pitch, start: t + 0.32, duration: 0.6, peak: 0.06 * gain, attack: 0.02 });
      return;
    }
    case "boss-stinger": {
      // Dark brass stab + war drum + tension riser + dread gong.
      scheduleOscillator(context, destination, { type: "sawtooth", frequency: 58 * pitch, endFrequency: 44 * pitch, start: t, duration: 1.0, peak: 0.3 * gain, attack: 0.02 });
      scheduleOscillator(context, destination, { type: "sine", frequency: 72 * pitch, endFrequency: 34 * pitch, start: t, duration: 0.38, peak: 0.4 * gain, attack: 0.005 });
      scheduleNoise(context, destination, { start: t, duration: 0.32, peak: 0.22 * gain, filterType: "lowpass", frequency: 420, endFrequency: 160, q: 0.6 });
      scheduleOscillator(context, destination, { type: "triangle", frequency: 300 * pitch, endFrequency: 720 * pitch, start: t + 0.1, duration: 0.85, peak: 0.1 * gain, attack: 0.08 });
      scheduleOscillator(context, destination, { type: "sine", frequency: 110 * pitch, endFrequency: 96 * pitch, start: t + 0.05, duration: 1.35, peak: 0.14 * gain, attack: 0.01 });
      return;
    }
  }
}

/**
 * Starts the low drone ambience bed (two detuned low oscillators + filtered shimmer with a
 * slow LFO swell). Caller owns routing to the music bus and stops the handle on dispose.
 */
export function startProceduralAmbience(context: AudioContextLike, destination: AudioNodeLike): AmbienceHandle | null {
  const t = context.currentTime + 0.01;
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 260;
  filter.Q.value = 0.5;
  const bed = context.createGain();
  bed.gain.value = 0.8;
  filter.connect(bed);
  bed.connect(destination);

  const oscillators: OscillatorNodeLike[] = [];
  const layers: { readonly frequency: number; readonly type: "sine" | "triangle"; readonly gain: number }[] = [
    { frequency: 55, type: "sine", gain: 0.06 },
    { frequency: 55.6, type: "sine", gain: 0.05 },
    { frequency: 110, type: "triangle", gain: 0.018 },
    { frequency: 660, type: "sine", gain: 0.0035 },
  ];
  for (const layer of layers) {
    const osc = context.createOscillator();
    osc.type = layer.type;
    osc.frequency.value = layer.frequency;
    const layerGain = context.createGain();
    layerGain.gain.value = layer.gain;
    osc.connect(layerGain);
    layerGain.connect(filter);
    osc.start(t);
    oscillators.push(osc);
  }
  // Slow LFO swell (0.11 Hz) on the bed gain; connects to an AudioParam, standard WebAudio.
  const lfo = context.createOscillator();
  lfo.type = "sine";
  lfo.frequency.value = 0.11;
  const lfoDepth = context.createGain();
  lfoDepth.gain.value = 0.2;
  lfo.connect(lfoDepth);
  lfoDepth.connect(bed.gain);
  lfo.start(t);
  oscillators.push(lfo);

  let stopped = false;
  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      try {
        const stopAt = context.currentTime + 0.05;
        safeExpRamp(bed.gain, MIN_GAIN, stopAt);
        for (const osc of oscillators) {
          try {
            osc.stop(stopAt);
          } catch {
            // Oscillator already stopped or the context is closed.
          }
        }
      } catch {
        // Best effort teardown; never throw from audio into the render loop.
      }
    },
  };
}
