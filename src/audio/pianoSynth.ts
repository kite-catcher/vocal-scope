import { midiToHz } from './musicTheory';

/**
 * 纯 Web Audio API 温暖电钢琴合成器与节拍器：
 * 用于钢琴卷帘按键试听、校准示范音、开声音阶伴奏引导与节拍提示。
 */
class PianoSynth {
  private ctx: AudioContext | null = null;
  private guideGain: GainNode | null = null;
  private keysGain: GainNode | null = null;
  private masterGain: GainNode | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
      this.guideGain = null;
      this.keysGain = null;
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.32;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public clock(): number {
    return this.ensureContext().currentTime;
  }

  public stopGuide(): void {
    this.guideGain?.disconnect();
    this.guideGain = null;
  }

  public playGuide(midi: number, durationSec: number, volume: number, a4Hz: number, at?: number) {
    const ctx = this.ensureContext();
    if (!this.guideGain) {
      this.guideGain = ctx.createGain();
      this.guideGain.connect(this.masterGain!);
    }
    this.soundNote(ctx, this.guideGain, midi, durationSec, volume, a4Hz, at);
  }

  public stopKeys(): void {
    this.keysGain?.disconnect();
    this.keysGain = null;
  }

  public playNote(midi: number, durationSec = 0.65, volume = 0.7, a4Hz = 440): void {
    const ctx = this.ensureContext();
    if (!this.keysGain) {
      this.keysGain = ctx.createGain();
      this.keysGain.connect(this.masterGain!);
    }
    this.soundNote(ctx, this.keysGain, midi, durationSec, volume, a4Hz);
  }

  private soundNote(ctx: AudioContext, out: GainNode, midi: number, durationSec: number,
    volume: number, a4Hz: number, at?: number): void {
    const freq = midiToHz(midi, a4Hz);
    const now = at ?? ctx.currentTime;

    const noteGain = ctx.createGain();
    noteGain.gain.setValueAtTime(0.0001, now);
    noteGain.gain.exponentialRampToValueAtTime(Math.max(0.01, volume), now + 0.012);
    noteGain.gain.exponentialRampToValueAtTime(Math.max(0.008, volume * 0.45), now + 0.14);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec + 0.18);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(6000, freq * 6.5), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(500, freq * 2.2), now + durationSec);

    noteGain.connect(filter);
    filter.connect(out);

    const partials: Array<{ mul: number; amp: number; type: OscillatorType }> = [
      { mul: 1, amp: 0.7, type: 'triangle' },
      { mul: 2, amp: 0.22, type: 'sine' },
      { mul: 3, amp: 0.08, type: 'sine' },
    ];

    for (const p of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(freq * p.mul, now);
      g.gain.value = p.amp;
      osc.connect(g);
      g.connect(noteGain);
      osc.start(now);
      osc.stop(now + durationSec + 0.22);
    }
  }

  public playMetronomeClick(accent = false): void {
    const ctx = this.ensureContext();
    const out = this.masterGain!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1320 : 880, now);
    osc.frequency.exponentialRampToValueAtTime(accent ? 660 : 440, now + 0.04);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.28, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.08);
  }
}

export const pianoSynth = new PianoSynth();
