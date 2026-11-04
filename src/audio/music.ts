/**
 * Original chiptune loops built from simple arpeggios. A step is a sixteenth note; a value is a
 * MIDI note number, and 0 is a rest. Everything is scheduled on an AudioContext, so the same code
 * also runs in an OfflineAudioContext, where a test can measure the output.
 */
export type TrackId = 'world1' | 'world2' | 'world3' | 'boss';

export interface Track {
  bpm: number;
  lead: number[];
  bass: number[];
  /** 1 = kick, 2 = snare, 0 = nothing. */
  drums: number[];
}

/** Turns chord tones into a repeating pattern, one chord per bar of sixteen steps. */
function arpeggio(chords: number[][], pattern: number[]): number[] {
  const out: number[] = [];
  for (const chord of chords) {
    for (const index of pattern) out.push(index < 0 ? 0 : chord[index % chord.length] + 12 * Math.floor(index / chord.length));
  }
  return out;
}

function bassLine(roots: number[], pattern: number[]): number[] {
  const out: number[] = [];
  for (const root of roots) for (const step of pattern) out.push(step < 0 ? 0 : root + step);
  return out;
}

function drumLoop(bars: number, pattern: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < bars; i++) out.push(...pattern);
  return out;
}

const BASS_STEADY = [0, -1, 0, -1, 12, -1, 0, -1, 0, -1, 0, -1, 12, -1, 7, -1];
const BASS_DRIVE = [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 7, 0, 12, 0];
const DRUMS_STEADY = [1, 0, 0, 0, 2, 0, 0, 0, 1, 0, 1, 0, 2, 0, 0, 0];
const DRUMS_DRIVE = [1, 0, 2, 0, 1, 0, 2, 0, 1, 1, 2, 0, 1, 0, 2, 2];

export const TRACKS: Record<TrackId, Track> = {
  world1: {
    bpm: 132,
    lead: arpeggio(
      [[72, 76, 79], [69, 72, 76], [65, 69, 72], [67, 71, 74]],
      [0, -1, 1, 2, 3, -1, 2, 1, 0, 1, 2, -1, 4, 3, 2, -1],
    ),
    bass: bassLine([36, 33, 29, 31], BASS_STEADY),
    drums: drumLoop(4, DRUMS_STEADY),
  },
  world2: {
    bpm: 140,
    lead: arpeggio(
      [[69, 72, 76], [65, 69, 72], [62, 65, 69], [64, 68, 71]],
      [0, 2, -1, 1, 3, -1, 2, -1, 4, 3, -1, 2, 1, -1, 0, -1],
    ),
    bass: bassLine([33, 29, 26, 28], BASS_STEADY),
    drums: drumLoop(4, DRUMS_STEADY),
  },
  world3: {
    bpm: 150,
    lead: arpeggio(
      [[62, 65, 69], [58, 62, 65], [60, 64, 67], [57, 61, 64]],
      [3, -1, 2, 1, 0, 1, 2, 3, 5, -1, 4, 3, 2, 3, 4, -1],
    ),
    bass: bassLine([26, 34, 36, 33], BASS_DRIVE),
    drums: drumLoop(4, DRUMS_DRIVE),
  },
  boss: {
    bpm: 168,
    lead: arpeggio(
      [[64, 67, 71], [64, 67, 71], [60, 64, 67], [62, 66, 69]],
      [0, 0, 3, 0, 2, 0, 3, 4, 0, 0, 3, 0, 5, 4, 3, 2],
    ),
    bass: bassLine([28, 28, 24, 26], BASS_DRIVE),
    drums: drumLoop(4, DRUMS_DRIVE),
  },
};

export function trackLength(track: Track): number {
  return track.lead.length;
}

export function stepSeconds(track: Track): number {
  return 60 / track.bpm / 4;
}

function midiToHz(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

export function makeNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // A held random value gives the coarse, crunchy texture of an 8-bit noise channel.
  let value = 0;
  for (let i = 0; i < data.length; i++) {
    if (i % 12 === 0) value = Math.random() * 2 - 1;
    data[i] = value;
  }
  return buffer;
}

function note(ctx: BaseAudioContext, out: AudioNode, wave: OscillatorType, midi: number, time: number, length: number, volume: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.value = midiToHz(midi);
  gain.gain.setValueAtTime(volume, time);
  gain.gain.linearRampToValueAtTime(volume * 0.5, time + length * 0.5);
  gain.gain.linearRampToValueAtTime(0, time + length);
  osc.connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + length + 0.01);
}

function drum(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, kind: number, time: number): void {
  if (kind === 1) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(150, time);
    osc.frequency.exponentialRampToValueAtTime(45, time + 0.08);
    gain.gain.setValueAtTime(0.32, time);
    gain.gain.linearRampToValueAtTime(0, time + 0.09);
    osc.connect(gain).connect(out);
    osc.start(time);
    osc.stop(time + 0.1);
    return;
  }
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.16, time);
  gain.gain.linearRampToValueAtTime(0, time + 0.08);
  source.connect(gain).connect(out);
  source.start(time);
  source.stop(time + 0.09);
}

/** Schedules every voice for one step of a track. */
export function scheduleStep(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, track: Track, step: number, time: number): void {
  const index = step % trackLength(track);
  const length = stepSeconds(track);
  if (track.lead[index]) note(ctx, out, 'square', track.lead[index], time, length * 0.9, 0.09);
  if (track.bass[index]) note(ctx, out, 'triangle', track.bass[index], time, length * 1.1, 0.24);
  if (track.drums[index]) drum(ctx, out, noise, track.drums[index], time);
}
