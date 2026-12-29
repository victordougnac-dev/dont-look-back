import { HorrorPacingState } from '../types';
import introDanceUrl from '../assets/intro_dance.mp3';

export type FootstepSurface = 'office' | 'wet_tile' | 'tile' | 'concrete' | 'metal';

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
  private screamCurve: Float32Array<ArrayBuffer> | null = null;

  private introTrackBuffer: AudioBuffer | null = null;
  private introTrackLoading = false;
  private introTrackSource: AudioBufferSourceNode | null = null;
  private introTrackGain: GainNode | null = null;
  private introTrackFilter: BiquadFilterNode | null = null;
  private introTrackWanted = false;
  private introTrackOffset = 0;
  private introTrackTempo = 1.0;
  private introTrackFade = 1.0;

  private introFallbackEl: HTMLAudioElement | null = null;
  private introFallbackVerified = false;
  private introFallbackPlayInFlight = false;
  private introFallbackFailed = false;
  private introFallbackReadOnlyVolume = false;
  private introFallbackPlaying = false;
  private introFallbackPausedByOrientation = false;
  private introTrackArmed = false;

  private started = false;
  private ambientClankTimer = 9;
  private danceBeatTimer = 0;
  private playerStepParity = false;
  muted = false;
  private sdkMuted = false;
  private adMuted = false;
  private hiddenMuted = false;
  private orientationMuted = false;
  masterVolume = 0.78;
  musicVolume = 0.75;
  sfxVolume = 0.85;

  constructor() {
    // Pre-warm metadata/buffering of intro track early without attempting autoplay before gesture
    if (typeof window !== 'undefined') {
      this.ensureIntroFallbackEl();
    }
  }

  get isEffectivelyMuted(): boolean {
    return (
      this.muted ||
      this.sdkMuted ||
      this.adMuted ||
      this.hiddenMuted ||
      this.orientationMuted
    );
  }

  isSdkMuted(): boolean {
    return this.sdkMuted;
  }

  isRunning(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  isIntroFallbackActive(): boolean {
    return Boolean(
      this.introFallbackEl &&
        this.introFallbackVerified &&
        this.introFallbackPlaying &&
        !this.introFallbackEl.paused
    );
  }

  private isMobileOrTouchDevice(): boolean {
    if (typeof window === 'undefined') return false;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const mobileUa = /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua);
    const coarse = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
    const hasTouch =
      typeof navigator !== 'undefined' &&
      ((navigator.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window);
    return mobileUa || (coarse && hasTouch);
  }

  private refreshMasterOutput(): void {
    const muteNow = this.isEffectivelyMuted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muteNow ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.03
      );
    }
    if (this.introFallbackEl) {
      if (this.introFallbackPlaying) {
        this.introFallbackEl.muted = muteNow;
        this.introFallbackEl.volume = muteNow
          ? 0
          : Math.max(0, Math.min(1, this.masterVolume * this.musicVolume * 0.72 * this.introTrackFade));
      } else if (this.introTrackArmed) {
        this.introFallbackEl.muted = muteNow;
        this.introFallbackEl.volume = muteNow ? 0 : 0.015;
      }
    }
  }

  setSdkMuted(muted: boolean): void {
    this.sdkMuted = muted;
    this.refreshMasterOutput();
  }

  setAdMuted(muted: boolean): void {
    this.adMuted = muted;
    this.refreshMasterOutput();
  }

  setVisibilityMuted(hidden: boolean): void {
    this.hiddenMuted = hidden;
    this.refreshMasterOutput();
    if (!hidden && !this.orientationMuted && this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
      void this.ctx.resume().catch(() => {});
    }
  }

  setOrientationPaused(paused: boolean): void {
    this.orientationMuted = paused;
    this.refreshMasterOutput();
    if (paused) {
      if (this.introFallbackEl && !this.introFallbackEl.paused) {
        this.introFallbackPausedByOrientation = true;
        try {
          this.introFallbackEl.pause();
        } catch {
          // ignore
        }
      }
      if (this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    } else {
      if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
        void this.ctx.resume().catch(() => {});
      }
      if (this.introFallbackPausedByOrientation && this.introFallbackEl) {
        this.introFallbackPausedByOrientation = false;
        this.introFallbackEl.muted = this.isEffectivelyMuted;
        const p = this.introFallbackEl.play();
        if (p && typeof p.catch === 'function') {
          void p.catch(() => {});
        }
      }
    }
  }

  private ensureIntroFallbackEl(): HTMLAudioElement | null {
    if (typeof Audio === 'undefined') return null;
    if (!this.introFallbackEl) {
      const el = new Audio(introDanceUrl);
      el.preload = 'auto';
      el.loop = true;
      el.muted = false;
      el.volume = 0.015;
      // On iOS Safari, volume is read-only and remains 1.0 even after assigning 0.015
      this.introFallbackReadOnlyVolume = el.volume > 0.5;
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');
      el.style.display = 'none';
      const anyEl = el as unknown as {
        preservesPitch?: boolean;
        mozPreservesPitch?: boolean;
        webkitPreservesPitch?: boolean;
      };
      anyEl.preservesPitch = false;
      anyEl.mozPreservesPitch = false;
      anyEl.webkitPreservesPitch = false;
      try {
        if (typeof document !== 'undefined' && document.body && !el.parentElement) {
          document.body.appendChild(el);
        }
        el.load();
      } catch {
        // Ignore DOM/preload edge errors
      }
      this.introFallbackEl = el;
    } else if (typeof document !== 'undefined' && document.body && !this.introFallbackEl.parentElement) {
      try {
        document.body.appendChild(this.introFallbackEl);
      } catch {
        // ignore
      }
    }
    return this.introFallbackEl;
  }

  private unlockIosAudioSession(): void {
    try {
      const nav = navigator as unknown as { audioSession?: { type: string } };
      if (nav?.audioSession && nav.audioSession.type !== 'playback') {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // Ignore unsupported audioSession API
    }
  }

  private playSilentUnlockPulse(): void {
    if (!this.ctx || this.ctx.state === 'closed') return;
    try {
      if (this.ctx.state !== 'running' && !this.orientationMuted) {
        void this.ctx.resume().catch(() => {});
      }
      const silentBuf = this.ctx.createBuffer(1, 1, 22050);
      const src = this.ctx.createBufferSource();
      src.buffer = silentBuf;
      src.connect(this.ctx.destination);
      src.start(0);
    } catch {
      // Ignore gesture unlock errors
    }
  }

  /**
   * Call synchronously inside a real user gesture (click / keydown / touchend) right before
   * the intro starts. Never starts muted so iOS WebKit authorizes audible playback.
   */
  armIntroDanceOnGesture(): void {
    this.unlockIosAudioSession();
    const el = this.ensureIntroFallbackEl();
    if (!el) return;
    this.introTrackArmed = true;
    this.introFallbackFailed = false;
    try {
      el.loop = true;
      el.playbackRate = 1.0;
      if (!this.introFallbackPlaying) {
        el.muted = this.isEffectivelyMuted;
        el.volume = this.isEffectivelyMuted ? 0 : 0.015;
        if (el.paused && el.readyState >= 1) {
          try {
            el.currentTime = 0;
          } catch {
            // Ignore seek before metadata is ready
          }
        }
      }
      if (el.paused && !this.introFallbackPlayInFlight) {
        this.introFallbackPlayInFlight = true;
        const p = el.play();
        if (p && typeof p.then === 'function') {
          void p
            .then(() => {
              this.introFallbackPlayInFlight = false;
              this.introFallbackVerified = true;
              this.introFallbackFailed = false;
            })
            .catch(() => {
              this.introFallbackPlayInFlight = false;
              this.introFallbackVerified = false;
              this.introFallbackFailed = true;
              if (!this.introFallbackPlaying) {
                this.introTrackArmed = false;
              }
            });
        } else {
          this.introFallbackPlayInFlight = false;
          this.introFallbackVerified = true;
        }
      }
    } catch {
      this.introFallbackPlayInFlight = false;
      this.introFallbackFailed = true;
      if (!this.introFallbackPlaying) {
        this.introTrackArmed = false;
      }
    }
  }

  initOnUserGesture(allowMediaBlessing = true): void {
    this.unlockIosAudioSession();
    if (allowMediaBlessing) {
      this.ensureIntroFallbackEl();
    }

    if (this.started) {
      if (allowMediaBlessing || (this.ctx && this.ctx.state === 'running')) {
        this.playSilentUnlockPulse();
      }
      void this.ensureIntroTrackLoaded();
      if (allowMediaBlessing && (this.introTrackWanted || this.introTrackArmed)) {
        if (this.introFallbackEl?.paused) {
          this.armIntroDanceOnGesture();
        }
        if (this.introTrackWanted) {
          this.updateIntroDanceTrack(
            this.introTrackOffset,
            this.introTrackTempo,
            this.introTrackFade
          );
        }
      }
      return;
    }

    // On touch devices, wait for touchend/click rather than pointerdown so iOS WebKit unlocks cleanly
    if (!allowMediaBlessing) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    void this.ctx.resume().catch(() => {});
    this.playSilentUnlockPulse();

    const limiter = this.ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.knee.value = 10;
    limiter.ratio.value = 10;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    limiter.connect(this.ctx.destination);

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.isEffectivelyMuted ? 0 : this.masterVolume;
    this.masterGain.connect(limiter);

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

    // Asymmetric soft vocal overdrive curve for organic screech harmonics
    const curveLen = 512;
    const curveBuffer = new ArrayBuffer(curveLen * Float32Array.BYTES_PER_ELEMENT);
    this.screamCurve = new Float32Array(curveBuffer);
    for (let i = 0; i < curveLen; i++) {
      const x = (i * 2) / (curveLen - 1) - 1;
      this.screamCurve[i] = Math.tanh(x * 3.9 + 0.18 * x * x);
    }

    this.startAmbientLayer();
    this.started = true;
    void this.ensureIntroTrackLoaded();
  }

  setVolumes(master: number, music: number, sfx: number): void {
    this.masterVolume = Math.max(0, Math.min(1, master));
    this.musicVolume = Math.max(0, Math.min(1, music));
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    this.refreshMasterOutput();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.musicGain) {
      this.musicGain.gain.setTargetAtTime(this.musicVolume, now, 0.05);
    }
    if (this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.05);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.refreshMasterOutput();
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

    // Varied unsettling ambient sounds (creaking doors, metal scrapes, whispers, building groans)
    this.ambientClankTimer -= dt;
    if (this.ambientClankTimer <= 0) {
      this.ambientClankTimer = 8.5 + Math.random() * 9.5;
      if (pacing !== 'CHASE' && !isStaring) {
        const r = Math.random();
        if (r < 0.36) {
          this.playCreakingDoor();
        } else if (r < 0.62) {
          this.playDistantMetalScrape();
        } else if (r < 0.82) {
          this.playEerieWhisperBreath();
        } else {
          this.playDistantIndustrialGroan();
        }
      }
    }
  }

  private playDancePulse(distance: number): void {
    if (!this.ctx || !this.musicGain || this.isEffectivelyMuted) return;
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
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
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
    if (!this.ctx || !this.sfxGain || this.isEffectivelyMuted) return;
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
    if (!this.ctx || !this.sfxGain || this.isEffectivelyMuted) return;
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

  playFootstep(
    sprinting: boolean,
    crouching: boolean,
    surface: FootstepSurface = 'office',
    onStairs = false
  ): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;

    this.playerStepParity = !this.playerStepParity;
    const parityPitch = this.playerStepParity ? 0.96 : 1.04;
    const jitter = 0.96 + Math.random() * 0.08;
    const intensity = crouching ? 0.45 : sprinting ? 1.32 : 0.95;

    let dest: AudioNode = this.sfxGain;
    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(this.playerStepParity ? -0.14 : 0.14, now);
      panner.connect(this.sfxGain);
      dest = panner;
    }

    // Clean hard-stone shoe resonance per floor (no long noise rustle)
    const profile =
      surface === 'wet_tile'
        ? { heel: 210, click: 540, tap: 1180, tapGain: 0.13 }
        : surface === 'tile'
        ? { heel: 198, click: 510, tap: 1120, tapGain: 0.12 }
        : surface === 'metal'
        ? { heel: 230, click: 640, tap: 1380, tapGain: 0.14 }
        : surface === 'concrete'
        ? { heel: 192, click: 485, tap: 1020, tapGain: 0.12 }
        : { heel: 180, click: 450, tap: 940, tapGain: 0.105 };

    const rateScale =
      parityPitch * jitter * (sprinting ? 1.1 : crouching ? 0.9 : 1.0) * (onStairs ? 1.06 : 1.0);

    // 1. Tight heel-to-stone body thud (clean 38ms pitched drop, zero mud)
    const heelOsc = this.ctx.createOscillator();
    const heelGain = this.ctx.createGain();
    heelOsc.type = 'sine';
    const heelStart = profile.heel * rateScale;
    heelOsc.frequency.setValueAtTime(heelStart, now);
    heelOsc.frequency.exponentialRampToValueAtTime(Math.max(52, heelStart * 0.34), now + 0.036);
    heelGain.gain.setValueAtTime(0.001, now);
    heelGain.gain.linearRampToValueAtTime(0.28 * intensity, now + 0.003);
    heelGain.gain.exponentialRampToValueAtTime(0.001, now + 0.044);
    heelOsc.connect(heelGain);
    heelGain.connect(dest);
    heelOsc.start(now);
    heelOsc.stop(now + 0.05);

    // 2. Crisp hard shoe-heel click on stone (18ms percussive wood/stone "tock")
    const clickOsc = this.ctx.createOscillator();
    const clickGain = this.ctx.createGain();
    clickOsc.type = 'triangle';
    const clickStart = profile.click * rateScale;
    clickOsc.frequency.setValueAtTime(clickStart, now);
    clickOsc.frequency.exponentialRampToValueAtTime(clickStart * 0.42, now + 0.018);
    clickGain.gain.setValueAtTime(0.001, now);
    clickGain.gain.linearRampToValueAtTime(0.14 * intensity, now + 0.002);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);
    clickOsc.connect(clickGain);
    clickGain.connect(dest);
    clickOsc.start(now);
    clickOsc.stop(now + 0.026);

    // 3. Ultra-brief 16ms mineral contact tick (sharp Q=3.6 impulse — NO leafy rustle tail)
    const tickSrc = this.ctx.createBufferSource();
    tickSrc.buffer = this.noiseBuffer;
    const tickFilter = this.ctx.createBiquadFilter();
    tickFilter.type = 'bandpass';
    tickFilter.frequency.setValueAtTime(profile.tap * rateScale, now);
    tickFilter.Q.value = 3.6;
    const tickGain = this.ctx.createGain();
    tickGain.gain.setValueAtTime(0.001, now);
    tickGain.gain.linearRampToValueAtTime(profile.tapGain * intensity, now + 0.002);
    tickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.017);
    tickSrc.connect(tickFilter);
    tickFilter.connect(tickGain);
    tickGain.connect(dest);
    tickSrc.start(now, Math.random() * 0.5, 0.022);

    // 4. Clean second sole-ball tap ~30ms later (authentic shoe-on-stone "klack-tupp")
    if (!crouching) {
      const toeAt = now + (sprinting ? 0.024 : 0.032);
      const toeOsc = this.ctx.createOscillator();
      const toeGain = this.ctx.createGain();
      toeOsc.type = 'sine';
      const toeFreq = profile.heel * 0.84 * rateScale;
      toeOsc.frequency.setValueAtTime(toeFreq, toeAt);
      toeOsc.frequency.exponentialRampToValueAtTime(Math.max(48, toeFreq * 0.4), toeAt + 0.026);
      toeGain.gain.setValueAtTime(0.001, toeAt);
      toeGain.gain.linearRampToValueAtTime((sprinting ? 0.17 : 0.12) * intensity, toeAt + 0.003);
      toeGain.gain.exponentialRampToValueAtTime(0.001, toeAt + 0.032);
      toeOsc.connect(toeGain);
      toeGain.connect(dest);
      toeOsc.start(toeAt);
      toeOsc.stop(toeAt + 0.036);

      const toeTick = this.ctx.createBufferSource();
      toeTick.buffer = this.noiseBuffer;
      const toeFilter = this.ctx.createBiquadFilter();
      toeFilter.type = 'bandpass';
      toeFilter.frequency.value = profile.tap * 0.82 * rateScale;
      toeFilter.Q.value = 3.8;
      const toeTickGain = this.ctx.createGain();
      toeTickGain.gain.setValueAtTime(0.001, toeAt);
      toeTickGain.gain.linearRampToValueAtTime(0.065 * intensity, toeAt + 0.002);
      toeTickGain.gain.exponentialRampToValueAtTime(0.001, toeAt + 0.013);
      toeTick.connect(toeFilter);
      toeFilter.connect(toeTickGain);
      toeTickGain.connect(dest);
      toeTick.start(toeAt, Math.random() * 0.5, 0.018);
    }

    // 5. Hollow stairwell shaft echo when descending/ascending stairs
    if (onStairs) {
      const stairEcho = this.ctx.createOscillator();
      const stairGain = this.ctx.createGain();
      stairEcho.type = 'triangle';
      stairEcho.frequency.setValueAtTime(profile.heel * 1.48 * parityPitch, now + 0.015);
      stairEcho.frequency.exponentialRampToValueAtTime(profile.heel * 0.65, now + 0.14);
      stairGain.gain.setValueAtTime(0.001, now + 0.015);
      stairGain.gain.linearRampToValueAtTime(0.055 * intensity, now + 0.025);
      stairGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      stairEcho.connect(stairGain);
      stairGain.connect(dest);
      stairEcho.start(now + 0.015);
      stairEcho.stop(now + 0.17);
    }
  }

  playPickup(kind: 'battery' | 'fuse'): void {
    if (!this.ctx || !this.sfxGain || this.isEffectivelyMuted) return;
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
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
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

  playNearbyRoomSteps(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    const count = 3 + Math.floor(Math.random() * 2);
    for (let i = 0; i < count; i++) {
      const start = now + i * 0.42 + Math.random() * 0.05;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 320 + Math.random() * 90;

      const gain = this.ctx.createGain();
      const vol = 0.042 * (1 - i * 0.14);
      gain.gain.setValueAtTime(Math.max(0.015, vol), start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);
      src.start(start, Math.random() * 0.4, 0.16);
    }
  }

  playBehindWhisperCue(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(920, now);
    filter.frequency.linearRampToValueAtTime(480, now + 0.55);
    filter.Q.value = 4.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now, 0.1, 0.65);
  }

  playObserveCue(): void {
    if (!this.ctx || !this.sfxGain || this.isEffectivelyMuted) return;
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
    if (!this.ctx || !this.sfxGain || this.isEffectivelyMuted) return;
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
    if (!this.ctx || !this.sfxGain || this.isEffectivelyMuted) return;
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
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(intense ? 1950 : 950, now);
    filter.frequency.exponentialRampToValueAtTime(intense ? 920 : 520, now + (intense ? 0.55 : 0.3));
    filter.Q.value = intense ? 2.2 : 1.1;

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(intense ? 0.34 : 0.14, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + (intense ? 0.62 : 0.32));

    src.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.sfxGain);
    src.start(now, 0, intense ? 0.65 : 0.35);

    const osc = this.ctx.createOscillator();
    const fm = this.ctx.createOscillator();
    const fmGain = this.ctx.createGain();
    const oscGain = this.ctx.createGain();

    osc.type = intense ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(intense ? 560 : 280, now);
    if (intense) {
      osc.frequency.exponentialRampToValueAtTime(860, now + 0.06);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.58);
      fm.type = 'sine';
      fm.frequency.value = 92;
      fmGain.gain.setValueAtTime(190, now);
      fm.connect(fmGain);
      fmGain.connect(osc.frequency);
      fm.start(now);
      fm.stop(now + 0.62);
    } else {
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.35);
    }

    oscGain.gain.setValueAtTime(intense ? 0.28 : 0.1, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + (intense ? 0.6 : 0.38));
    osc.connect(oscGain);
    oscGain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + (intense ? 0.62 : 0.4));
  }

  /**
   * Short piercing vocal shriek cut abruptly by the intro blackout.
   */
  playIntroJumpShriek(): void {
    this.playFormantScream(0, 0.32, 0.82);
  }

  /**
   * Full-screen lethal jumpscare terrifying scream (3 distinct vocal-formant shriek variants).
   */
  playJumpscareRoar(variant: number): void {
    this.playFormantScream(variant, 1.18, 1.0);
  }

  private playFormantScream(variant: number, duration: number, intensity: number): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;
    const v = ((variant % 3) + 3) % 3;

    // 1. Visceral chest-thump impact + sharp attack crack
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + Math.min(0.55, duration * 0.6));
    subGain.gain.setValueAtTime(0.42 * intensity, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + Math.min(0.65, duration * 0.72));
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + Math.min(0.68, duration * 0.75));

    const snapSrc = this.ctx.createBufferSource();
    snapSrc.buffer = this.noiseBuffer;
    const snapHp = this.ctx.createBiquadFilter();
    snapHp.type = 'highpass';
    snapHp.frequency.value = 1400;
    const snapGain = this.ctx.createGain();
    snapGain.gain.setValueAtTime(0.42 * intensity, now);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    snapSrc.connect(snapHp);
    snapHp.connect(snapGain);
    snapGain.connect(this.sfxGain);
    snapSrc.start(now, 0, 0.075);

    // 2. Vocal saturation + parallel open-mouth formant bank (F1 throat, F2 piercing shriek, F3 raw air edge)
    const screamBus = this.ctx.createGain();
    screamBus.gain.setValueAtTime(0.02, now);
    screamBus.gain.linearRampToValueAtTime(0.62 * intensity, now + 0.035);
    screamBus.gain.setValueAtTime(0.58 * intensity, now + duration * 0.42);
    screamBus.gain.exponentialRampToValueAtTime(0.001, now + duration);

    let shaperIn: AudioNode = screamBus;
    if (this.screamCurve) {
      const shaper = this.ctx.createWaveShaper();
      shaper.curve = this.screamCurve;
      shaper.oversample = '2x';
      screamBus.connect(shaper);
      shaperIn = shaper;
    }

    const formants: Array<{ fStart: number; fEnd: number; q: number; gain: number }> = [
      { fStart: 880, fEnd: 620, q: 2.6, gain: 0.48 },
      { fStart: 2250 + v * 180, fEnd: 1620, q: 4.1, gain: 0.56 },
      { fStart: 3550, fEnd: 2700, q: 3.4, gain: 0.34 },
    ];

    for (const fmDef of formants) {
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(fmDef.fStart, now);
      bp.frequency.exponentialRampToValueAtTime(fmDef.fEnd, now + duration * 0.92);
      bp.Q.value = fmDef.q;

      const fGain = this.ctx.createGain();
      fGain.gain.value = fmDef.gain;
      shaperIn.connect(bp);
      bp.connect(fGain);
      fGain.connect(this.sfxGain);
    }

    // 3. Torn vocal-cord carrier(s) with spike-and-drop contour, chaotic vibrato, and FM glottal rasp
    const baseStart = v === 0 ? 520 : v === 1 ? 470 : 580;
    const basePeak = v === 0 ? 960 : v === 1 ? 840 : 1040;
    const baseEnd = v === 0 ? 330 : v === 1 ? 290 : 370;

    const vibrato = this.ctx.createOscillator();
    const vibratoDepth = this.ctx.createGain();
    vibrato.type = 'sine';
    vibrato.frequency.value = v === 2 ? 42 : 34;
    vibratoDepth.gain.setValueAtTime(62, now);
    vibrato.connect(vibratoDepth);
    vibrato.start(now);
    vibrato.stop(now + duration + 0.04);

    const fmRasp = this.ctx.createOscillator();
    const fmRaspDepth = this.ctx.createGain();
    fmRasp.type = 'sawtooth';
    fmRasp.frequency.setValueAtTime(94 + v * 19, now);
    fmRasp.frequency.linearRampToValueAtTime(68, now + duration);
    fmRaspDepth.gain.setValueAtTime(290, now);
    fmRaspDepth.gain.exponentialRampToValueAtTime(95, now + duration);
    fmRasp.connect(fmRaspDepth);
    fmRasp.start(now);
    fmRasp.stop(now + duration + 0.04);

    const voiceRatios = v === 1 ? [1.0, 1.18, 0.51] : [1.0, 0.51];
    for (let idx = 0; idx < voiceRatios.length; idx++) {
      const ratio = voiceRatios[idx];
      const cord = this.ctx.createOscillator();
      const cordGain = this.ctx.createGain();
      cord.type = idx === voiceRatios.length - 1 ? 'square' : 'sawtooth';
      cord.frequency.setValueAtTime(baseStart * ratio, now);
      cord.frequency.exponentialRampToValueAtTime(basePeak * ratio, now + 0.055);
      cord.frequency.exponentialRampToValueAtTime(baseEnd * ratio, now + duration * 0.94);

      vibratoDepth.connect(cord.frequency);
      fmRaspDepth.connect(cord.frequency);

      cordGain.gain.value = idx === 0 ? 0.52 : 0.28;
      cord.connect(cordGain);
      cordGain.connect(screamBus);
      cord.start(now);
      cord.stop(now + duration + 0.03);
    }

    // 4. Turbulent screaming breath / lung-hiss modulated with throat flutter
    const breathSrc = this.ctx.createBufferSource();
    breathSrc.buffer = this.noiseBuffer;
    const breathFilter = this.ctx.createBiquadFilter();
    breathFilter.type = 'bandpass';
    breathFilter.frequency.setValueAtTime(2600, now);
    breathFilter.frequency.exponentialRampToValueAtTime(1250, now + duration);
    breathFilter.Q.value = 1.4;

    const breathGain = this.ctx.createGain();
    breathGain.gain.setValueAtTime(0.45 * intensity, now);
    breathGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    breathSrc.connect(breathFilter);
    breathFilter.connect(breathGain);
    breathGain.connect(screamBus);
    breathSrc.start(now, 0, Math.min(1.45, duration + 0.05));
  }

  playFlickerCrackle(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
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

  private introBeatIdx = 0;

  private playOriginalDanceNote(distance: number, tempo: number): void {
    if (!this.ctx || !this.musicGain || this.isEffectivelyMuted) return;
    const atten = Math.max(0.08, 1 - distance / 24);
    const now = this.ctx.currentTime;
    const pitchScale = 0.48 + 0.52 * Math.max(0.12, Math.min(1.0, tempo));

    // Original eerie-playful 108 BPM syncopated synth bass + hollow marimba lead (inspired by meme bounce, original composition)
    const bassPattern = [110.0, 0, 130.81, 146.83, 110.0, 0, 164.81, 130.81];
    const leadPattern = [329.63, 392.0, 329.63, 293.66, 329.63, 440.0, 392.0, 311.13];
    const step = this.introBeatIdx % 8;
    this.introBeatIdx++;

    const bassF = bassPattern[step];
    if (bassF > 0) {
      const bOsc = this.ctx.createOscillator();
      const bGain = this.ctx.createGain();
      bOsc.type = 'triangle';
      bOsc.frequency.setValueAtTime(bassF * pitchScale, now);
      bOsc.frequency.exponentialRampToValueAtTime(bassF * pitchScale * 0.88, now + 0.19);
      bGain.gain.setValueAtTime(0.075 * atten, now);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      bOsc.connect(bGain);
      bGain.connect(this.musicGain);
      bOsc.start(now);
      bOsc.stop(now + 0.24);
    }

    const leadF = leadPattern[step];
    const lOsc = this.ctx.createOscillator();
    const lGain = this.ctx.createGain();
    lOsc.type = 'sine';
    lOsc.frequency.setValueAtTime(leadF * pitchScale, now);
    lGain.gain.setValueAtTime(0.038 * atten, now);
    lGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18 / Math.max(0.25, tempo));
    lOsc.connect(lGain);
    lGain.connect(this.musicGain);
    lOsc.start(now);
    lOsc.stop(now + 0.22 / Math.max(0.25, tempo));
  }

  private async decodeIntroTrackBytes(): Promise<ArrayBuffer> {
    if (introDanceUrl.startsWith('data:')) {
      const commaIdx = introDanceUrl.indexOf(',');
      if (commaIdx !== -1) {
        const meta = introDanceUrl.slice(0, commaIdx);
        const raw = introDanceUrl.slice(commaIdx + 1);
        if (meta.includes(';base64')) {
          const bin = atob(raw);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
          }
          return bytes.buffer;
        }
      }
    }
    const resp = await fetch(introDanceUrl);
    return resp.arrayBuffer();
  }

  private async ensureIntroTrackLoaded(): Promise<void> {
    if (!this.ctx || this.introTrackBuffer || this.introTrackLoading) return;
    this.introTrackLoading = true;
    try {
      const buf = await this.decodeIntroTrackBytes();
      if (!this.ctx) return;
      this.introTrackBuffer = await this.ctx.decodeAudioData(buf);
      if (this.introTrackWanted && !this.introTrackSource) {
        this.updateIntroDanceTrack(
          this.introTrackOffset,
          this.introTrackTempo,
          this.introTrackFade
        );
      }
    } catch {
      // Fall back to HTMLAudio or procedural intro synth if WebAudio decoding fails
    } finally {
      this.introTrackLoading = false;
    }
  }

  updateIntroDanceTrack(offsetSec: number, tempo: number, fadeGain = 1.0): void {
    const clampedTempo = Math.max(0.18, Math.min(1.0, tempo));
    const clampedFade = Math.max(0, Math.min(1, fadeGain));
    this.introTrackWanted = true;
    this.introTrackOffset = offsetSec;
    this.introTrackTempo = clampedTempo;
    this.introTrackFade = clampedFade;

    if (this.isEffectivelyMuted) {
      if (this.introFallbackEl) {
        this.introFallbackEl.muted = true;
        this.introFallbackEl.volume = 0;
      }
      return;
    }

    const canUseWebAudio =
      Boolean(this.ctx && this.musicGain && this.introTrackBuffer && this.ctx.state === 'running');

    if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
      void this.ctx.resume().catch(() => {});
    }
    if (this.ctx && !this.introTrackBuffer) {
      void this.ensureIntroTrackLoaded();
    }

    const preferHtmlIntro = this.isMobileOrTouchDevice();
    const htmlAllowed = !this.introFallbackFailed;
    const shouldDriveHtml =
      htmlAllowed &&
      ((preferHtmlIntro && !this.introTrackSource) ||
        !canUseWebAudio ||
        !this.ctx ||
        !this.musicGain ||
        !this.introTrackBuffer);

    if (shouldDriveHtml) {
      const el = this.ensureIntroFallbackEl();
      if (el) {
        // Mobile media engines mute <audio> if playbackRate < 0.5; clamp rate >= 0.5 and taper volume smoothly
        const htmlRate = Math.max(0.5, clampedTempo);
        const slowTaper = clampedTempo < 0.45 ? 0.65 + 0.35 * (clampedTempo / 0.45) : 1.0;
        const vol = Math.max(
          0,
          Math.min(1, this.masterVolume * this.musicVolume * 0.72 * clampedFade * slowTaper)
        );
        const wasPlaying = this.introFallbackPlaying;
        if (!wasPlaying) {
          this.introFallbackPlaying = true;
          try {
            if (!this.introFallbackReadOnlyVolume && el.readyState >= 1) {
              if (Number.isFinite(el.duration) && el.duration > 0.2) {
                const targetTime = ((offsetSec % el.duration) + el.duration) % el.duration;
                if (!this.introTrackArmed || Math.abs(el.currentTime - targetTime) > 0.28) {
                  el.currentTime = targetTime;
                }
              } else if (this.introTrackArmed && el.currentTime > 0.35) {
                el.currentTime = 0;
              }
            }
          } catch {
            // Ignore seek before metadata ready
          }
        }
        el.muted = false;
        el.volume = vol;
        el.playbackRate = htmlRate;
        if (el.paused && !this.introFallbackPlayInFlight) {
          this.introFallbackPlayInFlight = true;
          const p = el.play();
          if (p && typeof p.then === 'function') {
            void p
              .then(() => {
                this.introFallbackPlayInFlight = false;
                this.introFallbackVerified = true;
                this.introFallbackFailed = false;
              })
              .catch(() => {
                this.introFallbackPlayInFlight = false;
                this.introFallbackPlaying = false;
                this.introFallbackFailed = true;
              });
          } else {
            this.introFallbackPlayInFlight = false;
            this.introFallbackVerified = true;
          }
        }
        if ((!el.paused && !this.introFallbackFailed) || !canUseWebAudio) {
          return;
        }
      } else if (!canUseWebAudio) {
        return;
      }
    }

    if (!canUseWebAudio || !this.ctx || !this.musicGain || !this.introTrackBuffer) return;

    // Desktop Web Audio buffer is ready & running — silence fallback element if it started first
    if (this.introFallbackEl && (this.introFallbackPlaying || this.introTrackArmed)) {
      this.introFallbackPlaying = false;
      this.introTrackArmed = false;
      this.introFallbackEl.muted = true;
      this.introFallbackEl.volume = 0;
      try {
        this.introFallbackEl.pause();
      } catch {
        // ignore
      }
    }

    const now = this.ctx.currentTime;
    const cutoff = 1100 + 14900 * Math.pow(clampedTempo, 1.15);
    const targetGain = 0.72 * clampedFade;

    if (!this.introTrackSource) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.introTrackBuffer;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.85;
      filter.frequency.setValueAtTime(cutoff, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(Math.max(0.0001, targetGain), now);

      src.playbackRate.setValueAtTime(clampedTempo, now);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);

      const dur = Math.max(0.1, this.introTrackBuffer.duration);
      const startAt = ((offsetSec % dur) + dur) % dur;
      src.start(now, startAt);

      this.introTrackSource = src;
      this.introTrackFilter = filter;
      this.introTrackGain = gain;
    } else {
      this.introTrackSource.playbackRate.setTargetAtTime(clampedTempo, now, 0.045);
      if (this.introTrackFilter) {
        this.introTrackFilter.frequency.setTargetAtTime(cutoff, now, 0.06);
      }
      if (this.introTrackGain) {
        this.introTrackGain.gain.setTargetAtTime(Math.max(0.0001, targetGain), now, 0.05);
      }
    }
  }

  stopIntroDanceTrack(hard = false): void {
    this.introTrackWanted = false;
    this.introTrackArmed = false;
    this.introFallbackPausedByOrientation = false;
    this.introFallbackPlayInFlight = false;
    if (this.introFallbackEl) {
      this.introFallbackPlaying = false;
      this.introFallbackEl.muted = true;
      this.introFallbackEl.volume = 0;
      try {
        this.introFallbackEl.pause();
        this.introFallbackEl.currentTime = 0;
      } catch {
        // ignore
      }
    }
    const src = this.introTrackSource;
    const gain = this.introTrackGain;
    const filter = this.introTrackFilter;
    this.introTrackSource = null;
    this.introTrackGain = null;
    this.introTrackFilter = null;

    if (!src || !this.ctx) return;
    const now = this.ctx.currentTime;
    const stopDelay = hard ? 0.025 : 0.08;
    try {
      if (gain) {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + stopDelay);
      }
      src.stop(now + stopDelay + 0.01);
      src.onended = () => {
        src.disconnect();
        filter?.disconnect();
        gain?.disconnect();
      };
    } catch {
      // Already stopped
    }
  }

  updateIntroAudio(
    phase: 'hum' | 'dance' | 'face_change' | 'title' | 'corridor_flash' | 'black',
    dt: number,
    distance: number,
    tempo = 1.0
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
      this.droneFilter.frequency.setTargetAtTime(110, now, 0.2);
      this.droneGain.gain.setTargetAtTime(0.11, now, 0.2);
      this.tensionGain.gain.setTargetAtTime(0.014, now, 0.2);
      this.tensionOsc.frequency.setTargetAtTime(60, now, 0.2);
    } else if (phase === 'dance') {
      const clampedTempo = Math.max(0.14, Math.min(1.0, tempo));
      this.droneFilter.frequency.setTargetAtTime(140 + 130 * clampedTempo, now, 0.15);
      this.droneGain.gain.setTargetAtTime(
        this.introTrackBuffer ? 0.045 : 0.12 + (1 - clampedTempo) * 0.08,
        now,
        0.15
      );
      this.tensionGain.gain.setTargetAtTime(
        this.introTrackBuffer ? 0.015 + (1 - clampedTempo) * 0.04 : 0.02 + (1 - clampedTempo) * 0.06,
        now,
        0.15
      );
      this.tensionOsc.frequency.setTargetAtTime(98 + 40 * clampedTempo, now, 0.2);
      if (!this.introTrackBuffer) {
        this.danceBeatTimer -= dt * clampedTempo;
        if (this.danceBeatTimer <= 0) {
          this.danceBeatTimer = 0.275; // fallback procedural bounce if MP3 not loaded
          this.playOriginalDanceNote(distance, clampedTempo);
        }
      }
    } else if (phase === 'face_change') {
      // Uncanny low silence with creeping sub-pressure as head tilts & jaw widens
      this.droneFilter.frequency.setTargetAtTime(84, now, 0.08);
      this.droneGain.gain.setTargetAtTime(0.045, now, 0.08);
      this.tensionGain.gain.setTargetAtTime(0.055, now, 0.25);
      this.tensionOsc.frequency.setTargetAtTime(74, now, 0.25);
    } else if (phase === 'title') {
      this.droneFilter.frequency.setTargetAtTime(72, now, 0.08);
      this.droneGain.gain.setTargetAtTime(0.02, now, 0.08);
      this.tensionGain.gain.setTargetAtTime(0.0, now, 0.06);
    } else if (phase === 'corridor_flash') {
      this.droneFilter.frequency.setTargetAtTime(420, now, 0.03);
      this.droneGain.gain.setTargetAtTime(0.22, now, 0.03);
      this.tensionGain.gain.setTargetAtTime(0.12, now, 0.03);
      this.tensionOsc.frequency.setTargetAtTime(164, now, 0.05);
    } else {
      // Exact dead silence during 2-second blackout
      this.droneGain.gain.setTargetAtTime(0.0, now, 0.02);
      this.tensionGain.gain.setTargetAtTime(0.0, now, 0.02);
    }
  }

  playIntroFlashBang(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;

    // Sharp electrical arc + breaker snap
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1850;
    filter.Q.value = 0.7;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.3, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now, 0, 0.36);

    const thud = this.ctx.createOscillator();
    const tGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(140, now);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.42);
    tGain.gain.setValueAtTime(0.28, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    thud.connect(tGain);
    tGain.connect(this.sfxGain);
    thud.start(now);
    thud.stop(now + 0.46);
  }

  playIntroMusicCut(): void {
    this.stopIntroDanceTrack(true);
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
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
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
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
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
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

  playAppearanceCue(kind: 'still' | 'headturn' | 'corner'): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;

    if (kind === 'still') {
      // Hollow metallic corridor chime + low sub pressure
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(196, now);
      osc.frequency.exponentialRampToValueAtTime(92, now + 0.9);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.98);
    } else if (kind === 'headturn') {
      // Dry bone/neck creak + rising tension tone
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.linearRampToValueAtTime(310, now + 1.1);
      gain.gain.setValueAtTime(0.02, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.7);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.25);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 1.28);
    } else {
      // Sudden corner breath hiss
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1100;
      filter.Q.value = 2.2;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);
      src.start(now, 0, 0.38);
    }
  }

  playChargeRush(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(350, now);
    filter.frequency.exponentialRampToValueAtTime(1900, now + 0.75);
    filter.Q.value = 1.1;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.linearRampToValueAtTime(0.26, now + 0.65);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now, 0, 0.98);
  }

  playBlackoutCut(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    const sub = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.25);
    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    sub.connect(gain);
    gain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.3);
  }

  /**
   * Creepy slow wooden/hinge door creaking open somewhere nearby in the dark building.
   */
  playCreakingDoor(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;

    // Resonant metallic hinge groan with slow pitch bend + irregular stick-slip vibrato
    const hinge = this.ctx.createOscillator();
    const vib = this.ctx.createOscillator();
    const vibGain = this.ctx.createGain();
    const bp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    hinge.type = 'sawtooth';
    const base = 185 + Math.random() * 65;
    hinge.frequency.setValueAtTime(base, now);
    hinge.frequency.linearRampToValueAtTime(base * 1.48, now + 0.55);
    hinge.frequency.linearRampToValueAtTime(base * 1.12, now + 1.05);
    hinge.frequency.exponentialRampToValueAtTime(base * 0.72, now + 1.55);

    vib.type = 'triangle';
    vib.frequency.setValueAtTime(16, now);
    vib.frequency.linearRampToValueAtTime(7.5, now + 1.3);
    vibGain.gain.setValueAtTime(28, now);
    vib.connect(vibGain);
    vibGain.connect(hinge.frequency);

    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(520, now);
    bp.frequency.linearRampToValueAtTime(920, now + 0.7);
    bp.Q.value = 4.2;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.16);
    gain.gain.setValueAtTime(0.072, now + 0.85);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.6);

    hinge.connect(bp);
    bp.connect(gain);
    gain.connect(this.sfxGain);
    hinge.start(now);
    vib.start(now);
    hinge.stop(now + 1.64);
    vib.stop(now + 1.64);

    // Subtle soft latch click just before the door begins swinging open
    const click = this.ctx.createBufferSource();
    click.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 1800;
    hp.Q.value = 2.0;
    const clickGain = this.ctx.createGain();
    clickGain.gain.setValueAtTime(0.09, now);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    click.connect(hp);
    hp.connect(clickGain);
    clickGain.connect(this.sfxGain);
    click.start(now, 0, 0.06);
  }

  /**
   * Distant echoing metal scrape down an unseen corridor.
   */
  playDistantMetalScrape(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1150, now);
    bp.frequency.exponentialRampToValueAtTime(420, now + 1.35);
    bp.Q.value = 8.5;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.25);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.4);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now, 0.1, 1.45);
  }

  /**
   * Soft eerie inhuman breath / whisper behind the walls.
   */
  playEerieWhisperBreath(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1600, now);
    bp.frequency.linearRampToValueAtTime(880, now + 1.1);
    bp.Q.value = 3.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.068, now + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.25);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now, 0.2, 1.3);
  }

  private elevatorHumOsc: OscillatorNode | null = null;
  private elevatorHumGain: GainNode | null = null;

  playElevatorDing(): void {
    if (!this.ctx || !this.sfxGain || this.isEffectivelyMuted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;
    const notes = [880, 659.25];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.sfxGain) return;
      const start = now + idx * 0.14;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.16, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.65);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(start);
      osc.stop(start + 0.68);
    });
  }

  playElevatorDoors(opening: boolean): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;
    const dur = opening ? 0.6 : 1.35;

    const motor = this.ctx.createOscillator();
    const mGain = this.ctx.createGain();
    motor.type = 'sawtooth';
    motor.frequency.setValueAtTime(opening ? 88 : 96, now);
    motor.frequency.linearRampToValueAtTime(opening ? 118 : 68, now + dur);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 280;

    mGain.gain.setValueAtTime(0.001, now);
    mGain.gain.linearRampToValueAtTime(0.075, now + 0.08);
    mGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    motor.connect(lp);
    lp.connect(mGain);
    mGain.connect(this.sfxGain);
    motor.start(now);
    motor.stop(now + dur + 0.03);

    const track = this.ctx.createBufferSource();
    track.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 640;
    bp.Q.value = 2.6;
    const tGain = this.ctx.createGain();
    tGain.gain.setValueAtTime(0.001, now);
    tGain.gain.linearRampToValueAtTime(0.055, now + 0.08);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    track.connect(bp);
    bp.connect(tGain);
    tGain.connect(this.sfxGain);
    track.start(now, 0.1, dur + 0.03);
  }

  playElevatorSlam(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;

    const thud = this.ctx.createOscillator();
    const tGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(132, now);
    thud.frequency.exponentialRampToValueAtTime(30, now + 0.34);
    tGain.gain.setValueAtTime(0.45, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    thud.connect(tGain);
    tGain.connect(this.sfxGain);
    thud.start(now);
    thud.stop(now + 0.4);

    const clang = this.ctx.createOscillator();
    const cGain = this.ctx.createGain();
    clang.type = 'triangle';
    clang.frequency.setValueAtTime(310, now);
    clang.frequency.exponentialRampToValueAtTime(118, now + 0.24);
    cGain.gain.setValueAtTime(0.24, now);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    clang.connect(cGain);
    cGain.connect(this.sfxGain);
    clang.start(now);
    clang.stop(now + 0.3);

    const snap = this.ctx.createBufferSource();
    snap.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 920;
    bp.Q.value = 1.4;
    const sGain = this.ctx.createGain();
    sGain.gain.setValueAtTime(0.28, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    snap.connect(bp);
    bp.connect(sGain);
    sGain.connect(this.sfxGain);
    snap.start(now, 0, 0.18);
  }

  startElevatorRideHum(): void {
    if (!this.ctx || !this.sfxGain || this.isEffectivelyMuted || this.elevatorHumOsc) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(54, now);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 155;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.25);
    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    this.elevatorHumOsc = osc;
    this.elevatorHumGain = gain;
  }

  stopElevatorRideHum(): void {
    const osc = this.elevatorHumOsc;
    const gain = this.elevatorHumGain;
    this.elevatorHumOsc = null;
    this.elevatorHumGain = null;
    if (!osc || !this.ctx) return;
    const now = this.ctx.currentTime;
    try {
      if (gain) {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
      }
      osc.stop(now + 0.18);
    } catch {
      // Already stopped
    }
  }

  /**
   * Crisp mechanical typewriter strike (hammer tap + platen paper snap + chassis clack),
   * or a heavier mechanical carriage-return shift click between lines.
   */
  playTypewriterKey(isCarriageReturn = false): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.isEffectivelyMuted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const now = this.ctx.currentTime;
    const pitchJitter = 0.92 + Math.random() * 0.16;

    // 1. Metallic keybar / hammer impact
    const tapOsc = this.ctx.createOscillator();
    const tapGain = this.ctx.createGain();
    tapOsc.type = 'triangle';
    const fStart = (isCarriageReturn ? 620 : 1080) * pitchJitter;
    tapOsc.frequency.setValueAtTime(fStart, now);
    tapOsc.frequency.exponentialRampToValueAtTime(fStart * 0.24, now + 0.022);
    tapGain.gain.setValueAtTime(0.001, now);
    tapGain.gain.linearRampToValueAtTime(isCarriageReturn ? 0.22 : 0.18, now + 0.0015);
    tapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.026);
    tapOsc.connect(tapGain);
    tapGain.connect(this.sfxGain);
    tapOsc.start(now);
    tapOsc.stop(now + 0.03);

    // 2. Platen/paper crisp transient snap
    const snapSrc = this.ctx.createBufferSource();
    snapSrc.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime((isCarriageReturn ? 1900 : 3400) * pitchJitter, now);
    bp.Q.value = 3.0;
    const snapGain = this.ctx.createGain();
    snapGain.gain.setValueAtTime(0.001, now);
    snapGain.gain.linearRampToValueAtTime(isCarriageReturn ? 0.24 : 0.21, now + 0.0015);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + (isCarriageReturn ? 0.036 : 0.018));
    snapSrc.connect(bp);
    bp.connect(snapGain);
    snapGain.connect(this.sfxGain);
    snapSrc.start(now, Math.random() * 0.4, 0.04);

    // 3. Low chassis mechanical clack (slightly heavier on carriage return)
    const bodyOsc = this.ctx.createOscillator();
    const bodyGain = this.ctx.createGain();
    bodyOsc.type = 'sine';
    bodyOsc.frequency.setValueAtTime(isCarriageReturn ? 155 : 210, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(58, now + (isCarriageReturn ? 0.065 : 0.028));
    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(isCarriageReturn ? 0.24 : 0.12, now + 0.002);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + (isCarriageReturn ? 0.072 : 0.032));
    bodyOsc.connect(bodyGain);
    bodyGain.connect(this.sfxGain);
    bodyOsc.start(now);
    bodyOsc.stop(now + (isCarriageReturn ? 0.08 : 0.038));
  }

  dispose(): void {
    this.stopIntroDanceTrack(true);
    this.stopElevatorRideHum();
    if (this.introFallbackEl?.parentElement) {
      this.introFallbackEl.parentElement.removeChild(this.introFallbackEl);
    }
    this.introFallbackEl = null;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.started = false;
  }
}
