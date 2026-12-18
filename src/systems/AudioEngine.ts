import { HorrorPacingState } from '../types';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private tensionOsc: OscillatorNode | null = null;
  private tensionGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private started = false;
  muted = false;

  initOnUserGesture(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.72;
    this.masterGain.connect(this.ctx.destination);

    // Pre-build reusable 1.5s white noise buffer for footsteps, whispers & crackles
    const length = Math.floor(this.ctx.sampleRate * 1.5);
    this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this.startAmbientLayer();
    this.started = true;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.05);
    }
  }

  private startAmbientLayer(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    this.droneFilter = this.ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.setValueAtTime(160, now);
    this.droneFilter.Q.value = 3.2;

    this.droneGain = this.ctx.createGain();
    this.droneGain.gain.setValueAtTime(0.14, now);

    this.droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.masterGain);

    // Deep detuned horror drone
    const freqs = [46.25, 47.1, 69.3];
    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = f < 50 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.connect(this.droneFilter);
      osc.start(now);
    }

    // Subtle unsettled tritone tension layer (responds to STALKING / CHASE)
    this.tensionOsc = this.ctx.createOscillator();
    this.tensionOsc.type = 'sine';
    this.tensionOsc.frequency.setValueAtTime(131.0, now);

    this.tensionGain = this.ctx.createGain();
    this.tensionGain.gain.setValueAtTime(0.0, now);
    this.tensionOsc.connect(this.tensionGain);
    this.tensionGain.connect(this.masterGain);
    this.tensionOsc.start(now);
  }

  updateAtmosphere(pacing: HorrorPacingState, entityDistance: number): void {
    if (!this.ctx || !this.droneFilter || !this.droneGain || !this.tensionGain || !this.tensionOsc) {
      return;
    }
    const now = this.ctx.currentTime;
    const prox = Math.max(0, 1 - entityDistance / 18);

    let filterFreq = 150 + prox * 160;
    let droneVol = 0.13 + prox * 0.08;
    let tensionVol = prox * 0.05;
    let tensionFreq = 131;

    if (pacing === 'STALKING') {
      filterFreq = 240 + prox * 240;
      droneVol = 0.18 + prox * 0.1;
      tensionVol = 0.05 + prox * 0.08;
      tensionFreq = 138.6;
    } else if (pacing === 'CHASE') {
      filterFreq = 540 + prox * 420;
      droneVol = 0.25;
      tensionVol = 0.14;
      tensionFreq = 185;
    }

    this.droneFilter.frequency.setTargetAtTime(filterFreq, now, 0.25);
    this.droneGain.gain.setTargetAtTime(droneVol, now, 0.25);
    this.tensionGain.gain.setTargetAtTime(tensionVol, now, 0.2);
    this.tensionOsc.frequency.setTargetAtTime(tensionFreq, now, 0.35);
  }

  playFlashlightClick(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1400, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.035);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playFootstep(sprinting: boolean, crouching: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = crouching ? 180 : sprinting ? 340 : 250;
    filter.Q.value = 1.6;

    const gain = this.ctx.createGain();
    const vol = crouching ? 0.03 : sprinting ? 0.12 : 0.065;
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.5, 0.1);
  }

  playPickup(kind: 'battery' | 'fuse'): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = kind === 'fuse' ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(kind === 'fuse' ? 220 : 520, now);
    osc.frequency.exponentialRampToValueAtTime(kind === 'fuse' ? 440 : 860, now + 0.18);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  // Strange clicking / wet stride unique to The Green Entity
  playEntityStep(distance: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const atten = Math.max(0, 1 - distance / 20);
    if (atten <= 0.04) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(165 + Math.random() * 45, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.07);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.11 * atten, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  // Subtle warped music-box / whisper cue when observing or dancing
  playObserveCue(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [415.3, 392.0, 311.1];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const start = now + idx * 0.26;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.linearRampToValueAtTime(freq * 0.96, start + 0.35);
      gain.gain.setValueAtTime(0.055, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.45);
    });
  }

  // Distinct jarring chord when Green Entity initiates a chase
  playChaseStart(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    for (const freq of [110, 116.5, 311, 622]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.65);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.72);
    }
  }

  // Synchronized scare sting (mild for glances/crossings, intense for close/SCARE)
  playScareSting(intense = false): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(intense ? 1400 : 850, now);
    filter.Q.value = 1.1;

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(intense ? 0.34 : 0.14, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + (intense ? 0.75 : 0.32));

    src.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.masterGain);
    src.start(now, 0, intense ? 0.8 : 0.35);

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = intense ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(intense ? 520 : 260, now);
    osc.frequency.exponentialRampToValueAtTime(intense ? 78 : 110, now + (intense ? 0.7 : 0.35));
    oscGain.gain.setValueAtTime(intense ? 0.24 : 0.1, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + (intense ? 0.75 : 0.38));
    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (intense ? 0.8 : 0.4));
  }

  playFlickerCrackle(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 2200;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.4, 0.15);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.started = false;
  }
}
