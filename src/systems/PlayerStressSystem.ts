import { BuiltLevel } from '../world/LevelBuilder';
import { PlayerBehaviorSignals, PlayerSnapshot, StressLevel, StressSnapshot } from '../types';

/**
 * Hidden, smoothed, lightweight player stress estimator (sampled at ~4.5 Hz).
 * Estimates internal tension solely from gameplay movement & camera behavior,
 * distinguishing deliberate exploration from genuinely erratic panic.
 * Never exposed in normal Play Mode UI.
 */
export class PlayerStressSystem {
  private score = 10; // Starts Calm
  private level: StressLevel = 'Calm';
  private sampleTimer = 0;
  private postScareTimer = 0;
  private stimulusStrength = 0;

  private lastIsNearObjective = false;
  private lastIsDark = false;
  private lastPostScareErratic = false;
  private lastStillDuration = 0;

  reset(): void {
    this.score = 10;
    this.level = 'Calm';
    this.sampleTimer = 0;
    this.postScareTimer = 0;
    this.stimulusStrength = 0;
    this.lastIsNearObjective = false;
    this.lastIsDark = false;
    this.lastPostScareErratic = false;
    this.lastStillDuration = 0;
  }

  /**
   * Called when an eerie sound, monster sighting, or scare occurs so erratic
   * reactions immediately afterward carry extra weight.
   */
  recordScareStimulus(intensity = 1.0): void {
    this.postScareTimer = Math.max(this.postScareTimer, 8.5);
    this.stimulusStrength = Math.max(this.stimulusStrength, Math.min(1.5, intensity));
  }

  /**
   * For Test Mode verification/simulation of Calm / Nervous / Panicked playstyles.
   */
  forceScoreForTesting(targetScore: number): void {
    this.score = Math.max(0, Math.min(100, targetScore));
    this.level = this.classifyWithHysteresis(this.score, this.level, true);
  }

  update(
    dt: number,
    player: PlayerSnapshot,
    level: BuiltLevel,
    isDark: boolean
  ): StressSnapshot {
    this.lastIsDark = isDark;
    if (this.postScareTimer > 0) {
      this.postScareTimer = Math.max(0, this.postScareTimer - dt);
      if (this.postScareTimer <= 0) this.stimulusStrength = 0;
    }

    this.sampleTimer -= dt;
    if (this.sampleTimer > 0) {
      return this.getSnapshot();
    }

    const sampleInterval = 0.22;
    this.sampleTimer = sampleInterval;
    const sig: PlayerBehaviorSignals = player.behaviorSignals ?? {
      moveKeyPressRate: 0,
      directionChanges: 0,
      startStops: 0,
      sprintLoad: player.isSprinting ? 0.5 : 0,
      quickTurns: 0,
      lookBehinds: 0,
      stillDuration: player.isMoving ? 0 : 1.0,
    };

    this.lastStillDuration = sig.stillDuration;
    this.lastIsNearObjective = this.checkNearObjective(player, level);

    // 1. Deliberate exploration baseline vs erratic signals
    const erraticKeySpam = Math.max(0, sig.moveKeyPressRate - 1.4) * 3.8;
    const reversalLoad = Math.min(26, sig.directionChanges * 6.2);
    const jitterLoad = Math.min(20, sig.startStops * 3.4);
    const sprintFactor = Math.min(20, sig.sprintLoad * 22);
    const quickTurnLoad = Math.min(18, Math.max(0, sig.quickTurns - 0.6) * 4.4);
    const lookBehindLoad = Math.min(22, sig.lookBehinds * 5.2);

    // Stillness: prolonged hiding/hesitation raises mild caution (~Alert) rather than Panic,
    // and calms extreme panic slowly if player holds steady in a Safe Room.
    const stillnessTension =
      sig.stillDuration > 5.0
        ? Math.min(16, (sig.stillDuration - 5.0) * 1.45)
        : 0;

    // Post-scare erratic reaction (sudden sprinting, turns, reversals right after a cue)
    const erraticNow =
      sig.directionChanges >= 1.2 ||
      sig.quickTurns >= 1.4 ||
      sig.lookBehinds >= 1.2 ||
      (player.isSprinting && sig.startStops >= 1.4);
    this.lastPostScareErratic = this.postScareTimer > 0 && erraticNow;
    const postScareBoost = this.lastPostScareErratic ? 16 * this.stimulusStrength : 0;

    const darkTension = isDark ? 6 : 0;
    const safeCalmOffset = player.inSafeRoom ? -14 : 0;

    const rawTarget = Math.max(
      4,
      Math.min(
        100,
        8 +
          erraticKeySpam +
          reversalLoad +
          jitterLoad +
          sprintFactor +
          quickTurnLoad +
          lookBehindLoad +
          stillnessTension +
          postScareBoost +
          darkTension +
          safeCalmOffset
      )
    );

    // Gradual exponential smoothing: faster rise only on sustained signals, slow calm-down
    const rate = rawTarget > this.score ? 0.52 : 0.24;
    this.score += (rawTarget - this.score) * (1 - Math.exp(-rate * sampleInterval));
    this.score = Math.max(0, Math.min(100, this.score));
    this.level = this.classifyWithHysteresis(this.score, this.level, false);

    return this.getSnapshot();
  }

  getSnapshot(): StressSnapshot {
    return {
      score: Math.round(this.score * 10) / 10,
      level: this.level,
      isStillLong: this.lastStillDuration >= 5.0,
      isNearObjective: this.lastIsNearObjective,
      isDark: this.lastIsDark,
      postScareErratic: this.lastPostScareErratic,
    };
  }

  private classifyWithHysteresis(
    score: number,
    prev: StressLevel,
    immediate: boolean
  ): StressLevel {
    const h = immediate ? 0 : 4;
    if (score >= 74 + (prev === 'Panicked' ? -h : 0)) return 'Panicked';
    if (score >= 49 + (prev === 'Nervous' ? -h : prev === 'Panicked' ? h : 0)) return 'Nervous';
    if (score >= 24 + (prev === 'Alert' ? -h : prev === 'Nervous' ? h : 0)) return 'Alert';
    return 'Calm';
  }

  private checkNearObjective(player: PlayerSnapshot, level: BuiltLevel): boolean {
    const maxDistSq = 4.0 * 4.0;
    for (const c of level.collectibles) {
      if (c.collected) continue;
      if (c.kind === 'fuse' || c.kind === 'keycard' || c.kind === 'secret_console') {
        const dx = c.position.x - player.position.x;
        const dz = c.position.z - player.position.z;
        if (dx * dx + dz * dz <= maxDistSq) return true;
      }
    }
    if (player.fusesCollected >= player.fusesRequired) {
      const dx = level.exitPosition.x - player.position.x;
      const dz = level.exitPosition.z - player.position.z;
      if (dx * dx + dz * dz <= maxDistSq) return true;
    }
    return false;
  }
}
