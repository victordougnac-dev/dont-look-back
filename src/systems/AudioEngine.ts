import { HorrorPacingState } from '../types';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private tensionOsc: OscillatorNode | null = null;
  private tensionGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private started = false;
  private ambientClankTimer = 9;
  private danceBeatTimer = 0;
  muted = false;
  masterVolume = 0.78;
  musicVolume = 0.75;
  sfxVolume = 0.85;

  initOnUserGesture(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
    this.masterGain.connect(this.ctx.destination);

    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = this.musicVolume;
    this.musicGain.connect(this.masterGain);

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = this.sfxVolume;
    this.sfxGain.connect(this.masterGain);

    const length = Math.floor(this.ctx.sampleRate * 1.5);
    this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this.startAmbientLayer();
    this.started = true;
  }

  setVolumes(master: number, music: number, sfx: number): void {
    this.masterVolume = Math.max(0, Math.min(1, master));
    this.musicVolume = Math.max(0, Math.min(1, music));
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, now, 0.05);
    }
    if (this.musicGain) {
      this.musicGain.gain.setTargetAtTime(this.musicVolume, now, 0.05);
    }
    if (this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.05);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.05
      );
    }
  }

  private startAmbientLayer(): void {
    if (!this.ctx || !this.musicGain) return;
    const now = this.ctx.currentTime;

    this.droneFilter = this.ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.setValueAtTime(160, now);
    this.droneFilter.Q.value = 3.2;

    this.droneGain = this.ctx.createGain();
    this.droneGain.gain.setValueAtTime(0.14, now);

    this.droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.musicGain);

    const freqs = [46.25, 47.1, 69.3];
    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = f < 50 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.connect(this.droneFilter);
      osc.start(now);
    }

    this.tensionOsc = this.ctx.createOscillator();
    this.tensionOsc.type = 'sine';
    this.tensionOsc.frequency.setValueAtTime(131.0, now);

    this.tensionGain = this.ctx.createGain();
    this.tensionGain.gain.setValueAtTime(0.0, now);
    this.tensionOsc.connect(this.tensionGain);
    this.tensionGain.connect(this.musicGain);
    this.tensionOsc.start(now);
  }

  updateAtmosphere(
    pacing: HorrorPacingState,
    entityDistance: number,
    quietAfterDisappear = false,
    dt = 0.016,
    isDancing = false,
    isStaring = false
  ): void {
    if (
      !this.ctx ||
      !this.droneFilter ||
      !this.droneGain ||
      !this.tensionGain ||
      !this.tensionOsc
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const prox = Math.max(0, 1 - entityDistance / 18);

    let filterFreq = 145 + prox * 160;
    let droneVol = 0.13 + prox * 0.08;
    let tensionVol = prox * 0.05;
    let tensionFreq = 131;

    if (quietAfterDisappear || isStaring) {
      // Quiet eerie silence drop after disappearance or during THE STARE
      filterFreq = isStaring ? 96 : 88;
      droneVol = isStaring ? 0.065 : 0.055;
      tensionVol = isStaring ? 0.025 : 0.005;
    } else if (pacing === 'STALKING') {
      filterFreq = 250 + prox * 250;
      droneVol = 0.18 + prox * 0.11;
      tensionVol = 0.055 + prox * 0.085;
      tensionFreq = 138.6;
    } else if (pacing === 'CHASE') {
      filterFreq = 580 + prox * 440;
      droneVol = 0.27;
      tensionVol = 0.15;
      tensionFreq = 185;
    }

    this.droneFilter.frequency.setTargetAtTime(filterFreq, now, 0.25);
    this.droneGain.gain.setTargetAtTime(droneVol, now, 0.25);
    this.tensionGain.gain.setTargetAtTime(tensionVol, now, 0.2);
    this.tensionOsc.frequency.setTargetAtTime(tensionFreq, now, 0.35);

    // Sync subtle rhythmic eerie music pulse with DANCE animation
    if (isDancing && !isStaring && entityDistance < 22) {
      this.danceBeatTimer -= dt;
      if (this.danceBeatTimer <= 0) {
        this.danceBeatTimer = 0.383; // matches 4.6s / 12 beats dance cadence!
        this.playDancePulse(entityDistance);
      }
    }

    // Distant environmental building clanks / pipe groans
    this.ambientClankTimer -= dt;
    if (this.ambientClankTimer <= 0) {
      this.ambientClankTimer = 11 + Math.random() * 14;
      if (pacing !== 'CHASE' && !isStaring) {
        this.playDistantIndustrialGroan();
      }
    }
  }

  private playDancePulse(distance: number): void {
    if (!this.ctx || !this.musicGain || this.muted) return;
    const atten = Math.max(0.05, 1 - distance / 22);
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const notes = [293.66, 311.13, 392.0, 277.18];
    const f = notes[Math.floor(now * 2.6) % notes.length];
    osc.frequency.setValueAtTime(f, now);
    gain.gain.setValueAtTime(0.032 * atten, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  playStareSound(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Subtle neck-turn creak/breath
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(620, now);
    filter.Q.value = 3.5;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.06, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.sfxGain);
    src.start(now, 0, 0.38);

    // Low unsettling stare hum
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(84, now);
    osc.frequency.linearRampToValueAtTime(76, now + 1.4);
    oGain.gain.setValueAtTime(0.001, now);
    oGain.gain.linearRampToValueAtTime(0.11, now + 0.18);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
    osc.connect(oGain);
    oGain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 1.55);
  }

  private playDistantIndustrialGroan(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    const base = 75 + Math.random() * 55;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.62, now + 0.85);

    filter.type = 'lowpass';
    filter.frequency.value = 280;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.15);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.95);
  }

  playFlashlightClick(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1400, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.035);
    gain.gain.setValueAtTime(0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playFootstep(sprinting: boolean, crouching: boolean): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = crouching ? 180 : sprinting ? 340 : 250;
    filter.Q.value = 1.6;

    const gain = this.ctx.createGain();
    const vol = crouching ? 0.03 : sprinting ? 0.11 : 0.06;
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now, Math.random() * 0.5, 0.1);
  }

  playPickup(kind: 'battery' | 'fuse'): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = kind === 'fuse' ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(kind === 'fuse' ? 220 : 520, now);
    osc.frequency.exponentialRampToValueAtTime(kind === 'fuse' ? 440 : 860, now + 0.18);
    gain.gain.setValueAtTime(0.13, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  playEntityStep(distance: number): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted) return;
    const atten = Math.max(0, 1 - distance / 20);
    if (atten <= 0.04) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(165 + Math.random() * 45, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.07);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.1 * atten, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  playObserveCue(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [415.3, 392.0, 311.1];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.sfxGain) return;
      const start = now + idx * 0.26;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.linearRampToValueAtTime(freq * 0.96, start + 0.35);
      gain.gain.setValueAtTime(0.05, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(start);
      osc.stop(start + 0.45);
    });
  }

  playChaseStart(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const now = this.ctx.currentTime;

    for (const freq of [110, 116.5, 311, 622]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.65);
      gain.gain.setValueAtTime(0.075, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.72);
    }
  }

  playPreJumpscareCue(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.28);
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.25);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  playScareSting(intense = false): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(intense ? 1300 : 850, now);
    filter.Q.value = 1.1;

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(intense ? 0.28 : 0.13, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + (intense ? 0.7 : 0.32));

    src.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.sfxGain);
    src.start(now, 0, intense ? 0.75 : 0.35);

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = intense ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(intense ? 480 : 260, now);
    osc.frequency.exponentialRampToValueAtTime(intense ? 78 : 110, now + (intense ? 0.65 : 0.35));
    oscGain.gain.setValueAtTime(intense ? 0.2 : 0.09, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + (intense ? 0.7 : 0.38));
    osc.connect(oscGain);
    oscGain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + (intense ? 0.75 : 0.4));
  }

  /**
   * Synchronized full-screen jumpscare roar (capped to avoid harsh clipping).
   */
  playJumpscareRoar(variant: number): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Sub impact thud
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.55);
    subGain.gain.setValueAtTime(0.32, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.68);

    // Dissonant shriek layer (slightly pitched per variant)
    const pitchShift = 1 + (variant % 3) * 0.11;
    for (const f of [370, 523, 742]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * pitchShift, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.42, now + 0.85);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.92);
    }

    // Burst noise breath
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1550;
    filter.Q.value = 0.85;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.28, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.82);
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.sfxGain);
    src.start(now, 0, 0.85);
  }

  playFlickerCrackle(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted) return;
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
    gain.connect(this.sfxGain);
    src.start(now, Math.random() * 0.4, 0.15);
  }

  updateIntroAudio(
    phase: 'hum' | 'corridor' | 'dance' | 'freeze' | 'title' | 'black',
    dt: number,
    distance: number
  ): void {
    if (
      !this.ctx ||
      !this.droneFilter ||
      !this.droneGain ||
      !this.tensionGain ||
      !this.tensionOsc
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    if (phase === 'hum') {
      this.droneFilter.frequency.setTargetAtTime(115, now, 0.18);
      this.droneGain.gain.setTargetAtTime(0.11, now, 0.18);
      this.tensionGain.gain.setTargetAtTime(0.012, now, 0.2);
      this.tensionOsc.frequency.setTargetAtTime(60, now, 0.2);
    } else if (phase === 'corridor') {
      this.droneFilter.frequency.setTargetAtTime(195, now, 0.22);
      this.droneGain.gain.setTargetAtTime(0.14, now, 0.22);
      this.tensionGain.gain.setTargetAtTime(0.028, now, 0.22);
      this.tensionOsc.frequency.setTargetAtTime(120, now, 0.2);
    } else if (phase === 'dance') {
      this.droneFilter.frequency.setTargetAtTime(240, now, 0.2);
      this.droneGain.gain.setTargetAtTime(0.15, now, 0.2);
      this.tensionGain.gain.setTargetAtTime(0.045, now, 0.2);
      this.tensionOsc.frequency.setTargetAtTime(138.6, now, 0.25);
      this.danceBeatTimer -= dt;
      if (this.danceBeatTimer <= 0) {
        this.danceBeatTimer = 0.383;
        this.playDancePulse(distance);
      }
    } else if (phase === 'freeze' || phase === 'title') {
      // Abrupt silence hold so the freeze and title sting hit with full tension
      this.droneFilter.frequency.setTargetAtTime(75, now, 0.04);
      this.droneGain.gain.setTargetAtTime(phase === 'freeze' ? 0.012 : 0.004, now, 0.04);
      this.tensionGain.gain.setTargetAtTime(0.0, now, 0.03);
    } else {
      this.droneGain.gain.setTargetAtTime(0.0, now, 0.05);
      this.tensionGain.gain.setTargetAtTime(0.0, now, 0.05);
    }
  }

  playIntroMusicCut(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    // Subtle tape-stop electrical click + faint neck creak
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 880;
    filter.Q.value = 2.4;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now, 0, 0.18);
  }

  playIntroSting(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(92, now);
    sub.frequency.exponentialRampToValueAtTime(31, now + 0.75);
    subGain.gain.setValueAtTime(0.32, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.88);

    const dissonant = this.ctx.createOscillator();
    const disGain = this.ctx.createGain();
    dissonant.type = 'sawtooth';
    dissonant.frequency.setValueAtTime(246.94, now);
    dissonant.frequency.exponentialRampToValueAtTime(116.54, now + 0.65);
    disGain.gain.setValueAtTime(0.09, now);
    disGain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    dissonant.connect(disGain);
    disGain.connect(this.sfxGain);
    dissonant.start(now);
    dissonant.stop(now + 0.72);
  }

  playWakeUpSound(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Soft startled breath / fabric rustle waking on the office floor
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(980, now + 0.35);
    filter.Q.value = 1.4;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now, 0.1, 0.7);

    // Muffled heartbeat pulse
    for (const offset of [0.02, 0.28]) {
      const thump = this.ctx.createOscillator();
      const tGain = this.ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(64, now + offset);
      thump.frequency.exponentialRampToValueAtTime(36, now + offset + 0.18);
      tGain.gain.setValueAtTime(0.18, now + offset);
      tGain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.2);
      thump.connect(tGain);
      tGain.connect(this.sfxGain);
      thump.start(now + offset);
      thump.stop(now + offset + 0.22);
    }
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.started = false;
  }
}
