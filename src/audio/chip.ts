import { makeNoiseBuffer, scheduleStep, stepSeconds, TRACKS, trackLength, type TrackId } from './music';

type Wave = 'square' | 'triangle' | 'sawtooth';

const MASTER_VOLUME = 0.5;
const MUSIC_VOLUME = 0.45;
const LOOKAHEAD_SECONDS = 0.25;

/** A tiny chip-style synth: pulse and triangle voices plus a noise channel. No audio files. */
export class Chip {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private musicBus: GainNode | null = null;
  private wantedTrack: TrackId | null = null;
  private musicTimer = 0;
  private nextStepTime = 0;
  private step = 0;
  private playingTrack: TrackId | null = null;
  muted = false;

  /** Browsers only allow audio after a user gesture, so this is called from the first touch. */
  unlock(): void {
    if (!this.ctx) {
      const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      this.ctx = new AudioCtor();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.noise = makeNoiseBuffer(this.ctx);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = MUSIC_VOLUME;
      this.musicBus.connect(this.master);
      this.master.gain.value = this.muted ? 0 : MASTER_VOLUME;
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) void this.ctx?.suspend();
        else void this.ctx?.resume();
      });
      // iOS ignores resume() on pointerdown and can leave the context "interrupted" after a call or
      // app switch, so every completed touch or click gets another chance to wake it.
      for (const type of ['pointerup', 'touchend', 'click'] as const) {
        document.addEventListener(type, () => this.wake(), { capture: true, passive: true });
      }
      this.syncMusic();
    }
    this.wake();
  }

  private wake(): void {
    if (this.ctx && (this.ctx.state as string) !== 'running' && !document.hidden) void this.ctx.resume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : MASTER_VOLUME;
  }

  /** Remembers the track even before audio is unlocked, so it starts on the first touch. */
  playMusic(track: TrackId | null): void {
    this.wantedTrack = track;
    this.syncMusic();
  }

  /** Cuts the music for a dramatic moment. */
  playMusicOff(): void {
    this.playMusic(null);
  }

  get currentTrack(): TrackId | null {
    return this.playingTrack;
  }

  private syncMusic(): void {
    if (!this.ctx || this.wantedTrack === this.playingTrack) return;
    window.clearInterval(this.musicTimer);
    this.playingTrack = this.wantedTrack;
    if (!this.playingTrack) return;
    this.step = 0;
    this.nextStepTime = this.ctx.currentTime + 0.05;
    this.musicTimer = window.setInterval(() => this.scheduleMusic(), 60);
    this.scheduleMusic();
  }

  private scheduleMusic(): void {
    const { ctx, musicBus, noise, playingTrack } = this;
    if (!ctx || !musicBus || !noise || !playingTrack) return;
    const track = TRACKS[playingTrack];
    // A long stall (a backgrounded tab) must not schedule a burst of stale notes.
    if (this.nextStepTime < ctx.currentTime) this.nextStepTime = ctx.currentTime + 0.02;
    while (this.nextStepTime < ctx.currentTime + LOOKAHEAD_SECONDS) {
      scheduleStep(ctx, musicBus, noise, track, this.step, this.nextStepTime);
      this.step = (this.step + 1) % trackLength(track);
      this.nextStepTime += stepSeconds(track);
    }
  }

  private tone(freq: number, duration: number, options: { wave?: Wave; volume?: number; slideTo?: number; delay?: number } = {}): void {
    if (!this.ctx || !this.master) return;
    const { wave = 'square', volume = 0.16, slideTo, delay = 0 } = options;
    const start = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + duration);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.linearRampToValueAtTime(0, start + duration);
    osc.connect(gain).connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.01);
  }

  private burst(duration: number, volume: number, cutoffFrom: number, cutoffTo: number): void {
    if (!this.ctx || !this.master || !this.noise) return;
    const now = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffFrom, now);
    filter.frequency.exponentialRampToValueAtTime(cutoffTo, now + duration);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.linearRampToValueAtTime(0, now + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(now);
    source.stop(now + duration + 0.01);
  }

  swap(): void {
    this.tone(330, 0.05, { volume: 0.08, slideTo: 440 });
  }

  denied(): void {
    this.tone(150, 0.12, { volume: 0.14, slideTo: 90 });
  }

  /** Climbs a scale with each link of the chain, the classic reward for a combo. */
  match(chain: number): void {
    const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
    const step = scale[Math.min(chain - 1, scale.length - 1)];
    const root = 440 * 2 ** (step / 12);
    this.tone(root, 0.09, { volume: 0.14 });
    this.tone(root * 1.5, 0.11, { volume: 0.11, delay: 0.05 });
  }

  explosion(): void {
    this.burst(0.38, 0.5, 3200, 120);
    this.tone(120, 0.26, { wave: 'triangle', volume: 0.3, slideTo: 40 });
  }

  bounce(pitch: number): void {
    this.tone(520 + pitch * 40, 0.04, { volume: 0.09 });
  }

  fuse(): void {
    this.tone(880, 0.03, { volume: 0.06 });
  }

  fall(): void {
    this.tone(200, 0.05, { wave: 'triangle', volume: 0.12, slideTo: 110 });
  }

  codeStep(step: number): void {
    this.tone(392 + step * 55, 0.07, { volume: 0.11 });
  }

  cheat(): void {
    [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => this.tone(f, 0.09, { volume: 0.13, delay: i * 0.05 }));
    this.burst(0.5, 0.25, 6000, 300);
  }

  coin(): void {
    this.tone(988, 0.06, { volume: 0.12 });
    this.tone(1319, 0.14, { volume: 0.12, delay: 0.06 });
  }

  beam(): void {
    this.tone(1400, 0.14, { wave: 'sawtooth', volume: 0.1, slideTo: 220 });
  }

  chomp(): void {
    for (let i = 0; i < 4; i++) this.tone(i % 2 ? 180 : 260, 0.07, { volume: 0.14, delay: i * 0.08 });
  }

  infect(): void {
    this.tone(90, 0.1, { wave: 'sawtooth', volume: 0.09, slideTo: 150 });
  }

  crack(): void {
    this.burst(0.07, 0.25, 4000, 900);
  }

  alarm(): void {
    this.tone(660, 0.12, { volume: 0.15 });
    this.tone(440, 0.16, { volume: 0.15, delay: 0.13 });
  }

  bossAppear(): void {
    [110, 104, 98, 92].forEach((f, i) => this.tone(f, 0.22, { wave: 'sawtooth', volume: 0.16, delay: i * 0.18 }));
  }

  insertCartridge(): void {
    this.burst(0.05, 0.3, 2400, 800);
    this.tone(180, 0.06, { wave: 'triangle', volume: 0.2, delay: 0.07 });
    this.tone(660, 0.07, { volume: 0.1, delay: 0.15 });
    this.tone(990, 0.1, { volume: 0.1, delay: 0.22 });
  }

  /** Blowing the dust off a cartridge. */
  blow(): void {
    this.burst(0.55, 0.3, 5000, 700);
  }

  tvStatic(seconds: number): void {
    this.burst(seconds, 0.22, 9000, 7000);
  }

  bootTune(): void {
    [392, 523, 659, 784].forEach((f, i) => this.tone(f, 0.1, { volume: 0.13, delay: i * 0.08 }));
  }

  /** The running damage total climbing: each step sounds higher than the last. */
  tally(step: number): void {
    this.tone(440 * 2 ** (Math.min(step, 24) / 12), 0.05, { volume: 0.09 });
  }

  /** The moment a big hit freezes the screen. */
  bigHit(): void {
    this.burst(0.3, 0.45, 6000, 200);
    this.tone(110, 0.3, { wave: 'sawtooth', volume: 0.2, slideTo: 55 });
  }

  /** The killing blow, held in slow motion: a long rise, then the blast comes after. */
  finisher(): void {
    this.tone(220, 0.5, { wave: 'sawtooth', volume: 0.14, slideTo: 1760 });
  }

  /** One line of the results screen rolling in. */
  scoreLine(step: number): void {
    this.tone(660 + step * 80, 0.05, { volume: 0.1 });
  }

  /** The rating landing. */
  stamp(good: boolean): void {
    this.burst(0.08, 0.4, 2400, 400);
    if (good) [784, 988, 1319].forEach((f, i) => this.tone(f, 0.1, { volume: 0.12, delay: 0.08 + i * 0.07 }));
  }

  /** A card leaving the hand. */
  card(): void {
    this.tone(520, 0.05, { volume: 0.1, slideTo: 780 });
  }

  /** The enemy taking damage. Bigger hits sound lower and heavier. */
  hit(amount: number): void {
    this.burst(0.07, 0.2, 3000, 700);
    this.tone(Math.max(110, 300 - amount * 8), 0.09, { volume: 0.16, slideTo: 80 });
  }

  shield(): void {
    this.tone(700, 0.05, { volume: 0.08 });
    this.tone(1050, 0.08, { volume: 0.07, delay: 0.04 });
  }

  heal(): void {
    this.tone(660, 0.07, { wave: 'triangle', volume: 0.14 });
    this.tone(880, 0.1, { wave: 'triangle', volume: 0.14, delay: 0.06 });
  }

  /** The player taking damage. */
  hurt(): void {
    this.burst(0.18, 0.4, 1600, 100);
    this.tone(160, 0.2, { volume: 0.2, slideTo: 60 });
  }

  /** Shield soaking up a whole attack. */
  blocked(): void {
    this.burst(0.05, 0.25, 6000, 2000);
    this.tone(1200, 0.06, { volume: 0.08, slideTo: 600 });
  }

  levelClear(): void {
    [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.11, { delay: i * 0.1 }));
  }

  levelFail(): void {
    [392, 349, 311, 262].forEach((f, i) => this.tone(f, 0.18, { delay: i * 0.16, volume: 0.13 }));
  }
}
