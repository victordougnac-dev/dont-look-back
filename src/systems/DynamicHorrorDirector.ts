import {
  AnimationIntentCategory,
  ChaseStyle,
  DistantSightingOutcome,
  EncounterMetrics,
  EncounterRecord,
  HorrorPacingState,
  PlayerSnapshot,
  ScareEventType,
  StressLevel,
  StressSnapshot,
} from '../types';
import { AudioEngine } from './AudioEngine';
import { FlashlightSystem } from './FlashlightSystem';
import { BuiltLevel } from '../world/LevelBuilder';

export interface DirectorDecisionContext {
  stress: StressSnapshot;
  player: PlayerSnapshot;
  levelId: number;
  allowedScares: ScareEventType[];
  perTypeCooldown: Map<ScareEventType, number>;
  isDark: boolean;
  pacing: HorrorPacingState;
  entityDistance: number;
  hasActiveChase: boolean;
  hasActiveScare: boolean;
}

export interface EncounterDecision {
  type: ScareEventType | null;
  intent: AnimationIntentCategory;
  shouldEnforceQuietPeriod: boolean;
  quietDurationSec: number;
  reason: string;
}

interface EncounterRule {
  intent: AnimationIntentCategory;
  minLevel: number;
  allowedStress: StressLevel[];
  cooldownSec: number;
  isLethalAttack: boolean;
  blockNearObjective: boolean;
  baseWeight: number;
}

const ENCOUNTER_RULES: Record<ScareEventType, EncounterRule> = {
  DISTANT_SILHOUETTE: {
    intent: 'Observation',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 26,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 18,
  },
  DISTANT_OBSERVATION: {
    intent: 'Observation',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 28,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 19,
  },
  THE_OBSERVER: {
    intent: 'Observation',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 28,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 20,
  },
  UNEXPECTED_CROSSING: {
    intent: 'SuddenAppearance',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous'],
    cooldownSec: 28,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 14,
  },
  QUICK_CROSSING: {
    intent: 'SuddenAppearance',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous'],
    cooldownSec: 28,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 12,
  },
  THE_PEEKER: {
    intent: 'SuddenAppearance',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 32,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 17,
  },
  PEEKER_DISTANT: {
    intent: 'Observation',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous'],
    cooldownSec: 28,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 18,
  },
  PEEKER_MISSING_OBSERVER: {
    intent: 'SuddenAppearance',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 34,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 18,
  },
  PEEKER_CORNER_CHARGE: {
    intent: 'Attack',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 16,
    isLethalAttack: true,
    blockNearObjective: false,
    baseWeight: 28,
  },
  PEEKER_FALSE_DISAPPEAR: {
    intent: 'Disappearance',
    minLevel: 1,
    allowedStress: ['Alert', 'Nervous', 'Panicked'],
    cooldownSec: 26,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 18,
  },
  BEHIND_YOU: {
    intent: 'Disappearance',
    minLevel: 2,
    allowedStress: ['Alert', 'Nervous', 'Panicked'],
    cooldownSec: 45,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 14,
  },
  DISAPPEARING_FIGURE: {
    intent: 'Disappearance',
    minLevel: 1,
    allowedStress: ['Alert', 'Nervous', 'Panicked'],
    cooldownSec: 28,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 14,
  },
  THE_FLICKER: {
    intent: 'Disappearance',
    minLevel: 1,
    allowedStress: ['Alert', 'Nervous', 'Panicked'],
    cooldownSec: 28,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 10,
  },
  CORNER_APPEARANCE: {
    intent: 'UnsettlingMovement',
    minLevel: 1,
    allowedStress: ['Alert', 'Nervous', 'Panicked'],
    cooldownSec: 26,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 14,
  },
  CORNER_AMBUSH: {
    intent: 'Attack',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 16,
    isLethalAttack: true,
    blockNearObjective: false,
    baseWeight: 30,
  },
  CORNER_AMBUSH_FEINT: {
    intent: 'SuddenAppearance',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 14,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 34,
  },
  CORNER_CROUCH: {
    intent: 'UnsettlingMovement',
    minLevel: 2,
    allowedStress: ['Alert', 'Nervous'],
    cooldownSec: 34,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 12,
  },
  FALSE_SAFE_ROOM: {
    intent: 'SuddenAppearance',
    minLevel: 3,
    allowedStress: ['Alert', 'Nervous', 'Panicked'],
    cooldownSec: 52,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 11,
  },
  SUDDEN_CLOSE: {
    intent: 'SuddenAppearance',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 26,
    isLethalAttack: false, // Non-lethal close-up camera scare!
    blockNearObjective: false,
    baseWeight: 20,
  },
  THE_HEAD_TURN: {
    intent: 'Attack',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 20,
    isLethalAttack: true,
    blockNearObjective: true,
    baseWeight: 22,
  },
  THE_HEAD_NOD: {
    intent: 'Attack',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 22,
    isLethalAttack: true,
    blockNearObjective: true,
    baseWeight: 21,
  },
  CORRIDOR_CHARGE: {
    intent: 'Attack',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 17,
    isLethalAttack: true,
    blockNearObjective: true,
    baseWeight: 26,
  },
  CHASE_INITIATION: {
    intent: 'UnsettlingMovement',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 22,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 24,
  },
};

export interface EncounterMemoryState {
  records: EncounterRecord[];
  elapsedRunTime: number;
  lastSightingTime: number;
  lastJumpscareTime: number;
  lastEncounterTime: number;
  lastChaseTime: number;
  deathsPerLevel: Record<number, number>;
  level1CornerAmbushDone: boolean;
  metrics: EncounterMetrics;
}

export function createEncounterMemory(): EncounterMemoryState {
  return {
    records: [],
    elapsedRunTime: 0,
    lastSightingTime: -999,
    lastJumpscareTime: -999,
    lastEncounterTime: -999,
    lastChaseTime: -999,
    deathsPerLevel: {},
    level1CornerAmbushDone: false,
    metrics: {
      distantSightings: 0,
      cornerEncounters: 0,
      chases: 0,
      nonLethalJumpscares: 0,
      lethalJumpscares: 0,
    },
  };
}

/**
 * Intelligent adaptive horror director combining:
 * - Smoothed PlayerStressLevel (Calm / Alert / Nervous / Panicked)
 * - Persistent playthrough encounter memory (notices, chases, escapes, jumpscares)
 * - Stress-appropriate ambient audio & lighting tension events
 * - Weighted, rule-governed encounter selection that honors quiet pacing & fairness
 */
export class DynamicHorrorDirector {
  private memory: EncounterMemoryState;
  private ambientCueTimer = 8;
  private lastDecisionReason = 'Hunting quietly';

  constructor(sharedMemory?: EncounterMemoryState) {
    this.memory = sharedMemory ?? createEncounterMemory();
    if (!this.memory.deathsPerLevel) {
      this.memory.deathsPerLevel = {};
    }
    if (typeof this.memory.level1CornerAmbushDone !== 'boolean') {
      this.memory.level1CornerAmbushDone = false;
    }
  }

  needsLevel1CornerAmbushFirst(levelId: number): boolean {
    return levelId === 1 && !this.memory.level1CornerAmbushDone;
  }

  getLevelDeathTarget(levelId: number): number {
    if (levelId <= 0) return 3;
    return Math.max(1, Math.min(5, Math.round(levelId)));
  }

  getLevelDeathCount(levelId: number): number {
    return this.memory.deathsPerLevel[levelId] ?? 0;
  }

  hasReachedLevelDeathTarget(levelId: number): boolean {
    if (levelId <= 0) return false;
    return this.getLevelDeathCount(levelId) >= this.getLevelDeathTarget(levelId);
  }

  getMemory(): EncounterMemoryState {
    return this.memory;
  }

  getLastDecisionReason(): string {
    return this.lastDecisionReason;
  }

  tick(dt: number): void {
    this.memory.elapsedRunTime += dt;
  }

  getTimeSinceLastEncounter(): number {
    return this.memory.elapsedRunTime - this.memory.lastEncounterTime;
  }

  getTimeSinceLastSighting(): number {
    return this.memory.elapsedRunTime - this.memory.lastSightingTime;
  }

  getTimeSinceLastJumpscare(): number {
    return this.memory.elapsedRunTime - this.memory.lastJumpscareTime;
  }

  getTimeSinceLastChase(): number {
    return this.memory.elapsedRunTime - this.memory.lastChaseTime;
  }

  recordMonsterSighting(): void {
    this.memory.lastSightingTime = this.memory.elapsedRunTime;
  }

  recordSightingEncounter(): void {
    this.memory.metrics.distantSightings++;
  }

  recordCornerEncounter(): void {
    this.memory.metrics.cornerEncounters++;
  }

  recordChaseStart(): void {
    this.memory.metrics.chases++;
    this.memory.lastChaseTime = this.memory.elapsedRunTime;
  }

  recordNonLethalJumpscare(): void {
    this.memory.metrics.nonLethalJumpscares++;
  }

  recordEncounterStart(type: ScareEventType, levelId?: number): EncounterRecord {
    if (levelId === 1 && type === 'CORNER_AMBUSH') {
      this.memory.level1CornerAmbushDone = true;
    }
    const rec: EncounterRecord = {
      type,
      timestamp: this.memory.elapsedRunTime,
      noticedMonster: false,
      becameChase: false,
      playerEscaped: false,
      jumpscareOccurred: false,
    };
    this.memory.records.push(rec);
    if (this.memory.records.length > 32) {
      this.memory.records.shift();
    }
    this.memory.lastEncounterTime = this.memory.elapsedRunTime;

    if (
      type === 'DISTANT_SILHOUETTE' ||
      type === 'DISTANT_OBSERVATION' ||
      type === 'THE_OBSERVER' ||
      type === 'PEEKER_DISTANT'
    ) {
      this.memory.metrics.distantSightings++;
    }
    if (
      type === 'THE_PEEKER' ||
      type === 'PEEKER_DISTANT' ||
      type === 'PEEKER_MISSING_OBSERVER' ||
      type === 'PEEKER_CORNER_CHARGE' ||
      type === 'PEEKER_FALSE_DISAPPEAR' ||
      type === 'CORNER_APPEARANCE' ||
      type === 'CORNER_AMBUSH' ||
      type === 'CORNER_CROUCH'
    ) {
      this.memory.metrics.cornerEncounters++;
    }
    if (type === 'SUDDEN_CLOSE') {
      this.memory.metrics.nonLethalJumpscares++;
      rec.isNonLethalCloseScare = true;
    }
    if (type === 'CHASE_INITIATION') {
      rec.becameChase = true;
    }
    return rec;
  }

  recordJumpscareOccurred(levelId?: number): void {
    this.memory.lastJumpscareTime = this.memory.elapsedRunTime;
    this.memory.metrics.lethalJumpscares++;
    if (typeof levelId === 'number' && levelId >= 1) {
      this.memory.deathsPerLevel[levelId] =
        (this.memory.deathsPerLevel[levelId] ?? 0) + 1;
    }
    const latest = this.memory.records[this.memory.records.length - 1];
    if (latest && this.memory.elapsedRunTime - latest.timestamp < 14) {
      latest.jumpscareOccurred = true;
    }
  }

  getRecentEncounterCount(windowSec = 90): number {
    const cutoff = this.memory.elapsedRunTime - windowSec;
    let count = 0;
    for (let i = this.memory.records.length - 1; i >= 0; i--) {
      if (this.memory.records[i].timestamp >= cutoff) count++;
      else break;
    }
    return count;
  }

  /**
   * Drives subtle non-monster environmental & audio tension tailored to current StressLevel.
   * Returns true if a notable stimulus occurred (to feed post-scare reactivity).
   */
  updateAmbientEvents(
    dt: number,
    stress: StressSnapshot,
    player: PlayerSnapshot,
    level: BuiltLevel,
    audio: AudioEngine,
    flashlight: FlashlightSystem,
    hasActiveScare: boolean
  ): boolean {
    if (player.inSafeRoom || hasActiveScare) return false;

    this.ambientCueTimer -= dt;
    if (this.ambientCueTimer > 0) return false;

    const lvl = stress.level;
    if (lvl === 'Calm') {
      this.ambientCueTimer = 14 + Math.random() * 9;
      if (Math.random() < 0.55) {
        level.triggerLocalLightFailure(
          player.position.clone().addScaledVector(player.forward, 11),
          0.75
        );
      } else {
        audio.playNearbyRoomSteps();
      }
      return false;
    }

    if (lvl === 'Alert') {
      this.ambientCueTimer = 10 + Math.random() * 6;
      const roll = Math.random();
      if (roll < 0.45) {
        audio.playNearbyRoomSteps();
        return true;
      } else if (roll < 0.78) {
        flashlight.triggerEventFlicker(0.55, 0.56);
        return true;
      } else {
        audio.playBehindWhisperCue();
        return true;
      }
    }

    if (lvl === 'Nervous') {
      this.ambientCueTimer = 7.5 + Math.random() * 5.5;
      const roll = Math.random();
      if (roll < 0.36) {
        audio.playNearbyRoomSteps();
      } else if (roll < 0.68) {
        audio.playBehindWhisperCue();
        flashlight.triggerEventFlicker(0.75, 0.72);
      } else {
        level.triggerLocalLightFailure(
          player.position.clone().addScaledVector(player.forward, 6.5),
          0.95
        );
        flashlight.triggerEventFlicker(0.65, 0.65);
      }
      return true;
    }

    // Panicked: still keep eerie intermittent silence (~26%), otherwise strong environmental pressure
    this.ambientCueTimer = 7.5 + Math.random() * 5.5;
    if (Math.random() < 0.26) {
      return false;
    }
    if (Math.random() < 0.5) {
      audio.playBehindWhisperCue();
      flashlight.triggerEventFlicker(0.9, 0.8);
    } else {
      audio.playNearbyRoomSteps();
      level.triggerLocalLightFailure(
        player.position.clone().addScaledVector(player.forward, 5.5),
        1.15
      );
    }
    return true;
  }

  /**
   * Selects the best encounter (or brief quiet breather) using rule weights,
   * player stress, encounter memory, darkness, and objective fairness.
   */
  selectEncounter(ctx: DirectorDecisionContext): EncounterDecision {
    if (ctx.hasActiveChase || ctx.hasActiveScare || ctx.player.inSafeRoom) {
      this.lastDecisionReason = 'Holding (active encounter or safe room)';
      return {
        type: null,
        intent: 'Observation',
        shouldEnforceQuietPeriod: false,
        quietDurationSec: 0,
        reason: this.lastDecisionReason,
      };
    }

    const sinceJumpscare = this.getTimeSinceLastJumpscare();
    const sinceSighting = this.getTimeSinceLastSighting();
    const sinceChase = this.getTimeSinceLastChase();
    const recentScares = this.getRecentEncounterCount(90);

    // Brief breathing room after a lethal jumpscare / retry
    if (sinceJumpscare < 23) {
      this.lastDecisionReason = 'Quiet decompression after recent jumpscare';
      return {
        type: null,
        intent: 'Observation',
        shouldEnforceQuietPeriod: true,
        quietDurationSec: 12,
        reason: this.lastDecisionReason,
      };
    }

    // Prevent back-to-back flood after 4 rapid encounters
    if (recentScares >= 4) {
      this.lastDecisionReason = 'Brief breather after 4 recent encounters';
      return {
        type: null,
        intent: 'Observation',
        shouldEnforceQuietPeriod: true,
        quietDurationSec: 9,
        reason: this.lastDecisionReason,
      };
    }

    // While Panicked after multiple scares, keep occasional intentional silence (~20%)
    if (ctx.stress.level === 'Panicked' && recentScares >= 2 && Math.random() < 0.2) {
      this.lastDecisionReason = 'Deliberate silence while player is Panicked';
      return {
        type: null,
        intent: 'Observation',
        shouldEnforceQuietPeriod: true,
        quietDurationSec: 7,
        reason: this.lastDecisionReason,
      };
    }

    const last1 = this.memory.records[this.memory.records.length - 1]?.type ?? null;
    const last2 = this.memory.records[this.memory.records.length - 2]?.type ?? null;
    const longDrySpell = sinceSighting > 35;
    const chaseDrySpell = sinceChase > 32;
    const lvl = ctx.levelId > 0 ? ctx.levelId : 3;
    const atLevelDeathCap = this.hasReachedLevelDeathTarget(ctx.levelId);
    const forceL1CornerFirst = this.needsLevel1CornerAmbushFirst(ctx.levelId);
    const minJumpscareGap =
      lvl <= 1 ? 44 : lvl === 2 ? 34 : lvl === 3 ? 26 : lvl === 4 ? 20 : 15;
    const levelLethalScale =
      lvl <= 1 ? 0.56 : lvl === 2 ? 0.78 : lvl === 3 ? 1.0 : lvl === 4 ? 1.24 : 1.48;

    const allowCornerAttacks =
      !atLevelDeathCap &&
      sinceJumpscare >= (forceL1CornerFirst ? 12 : minJumpscareGap) &&
      !ctx.stress.isNearObjective;
    const allowCorridorAttacks =
      !forceL1CornerFirst &&
      !atLevelDeathCap &&
      sinceJumpscare >= minJumpscareGap &&
      !ctx.stress.isNearObjective;

    const scored: { type: ScareEventType; weight: number; intent: AnimationIntentCategory }[] = [];

    for (const type of ctx.allowedScares) {
      const rule = ENCOUNTER_RULES[type];
      if (!rule) continue;

      const isCornerLethal = type === 'PEEKER_CORNER_CHARGE' || type === 'CORNER_AMBUSH';
      const isCorridorCharge =
        type === 'CORRIDOR_CHARGE' || type === 'THE_HEAD_TURN' || type === 'THE_HEAD_NOD';

      // Hard gates
      if (ctx.levelId > 0 && ctx.levelId < rule.minLevel) continue;
      if (type === last1 || ctx.perTypeCooldown.has(type)) continue;
      if (type === 'FALSE_SAFE_ROOM' && !ctx.player.inSafeRoom) continue;
      if (forceL1CornerFirst) {
        if (
          type === 'PEEKER_CORNER_CHARGE' ||
          type === 'SUDDEN_CLOSE' ||
          type === 'CORNER_AMBUSH_FEINT'
        ) {
          continue;
        }
      }
      if (rule.isLethalAttack) {
        if (isCornerLethal ? !allowCornerAttacks : !allowCorridorAttacks) continue;
      }
      if (rule.blockNearObjective && ctx.stress.isNearObjective) continue;

      // Avoid repeating The Peeker or Behind You if in last 2 encounters
      if ((type === 'THE_PEEKER' || type === 'BEHIND_YOU') && (type === last1 || type === last2)) {
        continue;
      }

      // Strict stress gating
      if (!rule.allowedStress.includes(ctx.stress.level)) continue;

      let w = rule.baseWeight;

      // Stress-specific intelligence
      if (ctx.stress.level === 'Calm') {
        if (rule.intent === 'Observation' || type === 'PEEKER_MISSING_OBSERVER') w *= 1.5;
        if (type === 'CHASE_INITIATION') w *= chaseDrySpell ? 1.8 : 1.1;
        if (isCornerLethal || isCorridorCharge) w *= 0.9;
        else if (rule.isLethalAttack) w = 0;
      } else if (ctx.stress.level === 'Alert') {
        if (
          type === 'THE_PEEKER' ||
          type === 'PEEKER_MISSING_OBSERVER' ||
          type === 'PEEKER_CORNER_CHARGE' ||
          type === 'CORNER_AMBUSH' ||
          type === 'CORNER_AMBUSH_FEINT' ||
          type === 'THE_OBSERVER'
        ) {
          w *= 1.7;
        }
        if (isCorridorCharge) w *= 1.55;
        if (type === 'CHASE_INITIATION' || type === 'SUDDEN_CLOSE') w *= 1.35;
      } else if (ctx.stress.level === 'Nervous') {
        if (
          type === 'PEEKER_CORNER_CHARGE' ||
          type === 'CORNER_AMBUSH' ||
          type === 'CORNER_AMBUSH_FEINT' ||
          type === 'PEEKER_FALSE_DISAPPEAR' ||
          type === 'CHASE_INITIATION' ||
          type === 'SUDDEN_CLOSE'
        ) {
          w *= 1.75;
        }
        if (isCorridorCharge) w *= 1.75;
        if (ctx.stress.postScareErratic && type === 'DISAPPEARING_FIGURE') w *= 1.2;
      } else if (ctx.stress.level === 'Panicked') {
        if (
          type === 'PEEKER_CORNER_CHARGE' ||
          type === 'CORNER_AMBUSH' ||
          type === 'CORNER_AMBUSH_FEINT' ||
          type === 'CHASE_INITIATION' ||
          type === 'SUDDEN_CLOSE' ||
          type === 'CORNER_APPEARANCE' ||
          type === 'PEEKER_FALSE_DISAPPEAR'
        ) {
          w *= 1.6;
        }
        if (isCorridorCharge) w *= 1.55;
        else if (rule.isLethalAttack && !isCornerLethal) w *= 0.75;
      }

      if (rule.isLethalAttack) {
        w *= levelLethalScale;
        const levelDeaths = this.getLevelDeathCount(ctx.levelId);
        const levelTarget = this.getLevelDeathTarget(ctx.levelId);
        if (levelDeaths === 0 && ctx.levelId >= 2) {
          w *= 1.2;
        } else if (levelDeaths >= levelTarget - 1) {
          w *= 0.65;
        }
      }

      if (forceL1CornerFirst && type === 'CORNER_AMBUSH') {
        w *= 3.8;
      }

      if (chaseDrySpell && type === 'CHASE_INITIATION') {
        w *= 2.1;
      }
      if (longDrySpell && rule.intent === 'Observation') {
        w *= 1.7;
      }
      if (
        ctx.isDark &&
        (type === 'PEEKER_CORNER_CHARGE' ||
          type === 'CORNER_AMBUSH' ||
          type === 'CORNER_AMBUSH_FEINT' ||
          type === 'CORNER_APPEARANCE' ||
          type === 'CORRIDOR_CHARGE' ||
          type === 'THE_HEAD_TURN' ||
          type === 'THE_HEAD_NOD' ||
          type === 'SUDDEN_CLOSE' ||
          type === 'PEEKER_FALSE_DISAPPEAR')
      ) {
        w *= 1.45;
      }
      if ((ctx.player.behaviorSignals?.lookBehinds ?? 0) >= 1.5 && type === 'BEHIND_YOU') {
        w *= 1.5;
      }
      if (ctx.stress.isStillLong && (type === 'THE_PEEKER' || type === 'THE_OBSERVER' || type === 'CHASE_INITIATION')) {
        w *= 1.4;
      }
      if (type === last2) {
        w *= 0.45;
      }

      // Dial down jumpscare encounters (lethal charges/ambushes & close jumpscare feints) to 65%
      if (rule.isLethalAttack || type === 'SUDDEN_CLOSE' || type === 'CORNER_AMBUSH_FEINT') {
        w *= 0.65;
      }

      if (w > 0.1) {
        scored.push({ type, weight: w, intent: rule.intent });
      }
    }

    if (scored.length === 0) {
      this.lastDecisionReason = `No eligible encounter for ${ctx.stress.level}`;
      return {
        type: null,
        intent: 'Observation',
        shouldEnforceQuietPeriod: false,
        quietDurationSec: 0,
        reason: this.lastDecisionReason,
      };
    }

    const total = scored.reduce((sum, s) => sum + s.weight, 0);
    let r = Math.random() * total;
    let chosen = scored[0];
    for (const item of scored) {
      r -= item.weight;
      if (r <= 0) {
        chosen = item;
        break;
      }
    }

    this.lastDecisionReason = `${ctx.stress.level} -> ${chosen.type} (${chosen.intent})`;
    return {
      type: chosen.type,
      intent: chosen.intent,
      shouldEnforceQuietPeriod: false,
      quietDurationSec: 0,
      reason: this.lastDecisionReason,
    };
  }

  /**
   * Context-aware decision for distant corridor sightings so seeing the monster
   * frequently escalates into a hunt, slow approach, or corner trap rather than vanishing.
   */
  chooseDistantSightingOutcome(
    stress: StressSnapshot,
    levelId: number
  ): DistantSightingOutcome {
    const sinceChase = this.getTimeSinceLastChase();
    const sinceJumpscare = this.getTimeSinceLastJumpscare();
    const lvl = levelId > 0 ? levelId : 3;
    const minGap = lvl <= 1 ? 46 : lvl === 2 ? 36 : lvl === 3 ? 28 : lvl === 4 ? 22 : 17;
    const canFastRunAtPlayer =
      !this.needsLevel1CornerAmbushFirst(levelId) &&
      !this.hasReachedLevelDeathTarget(levelId) &&
      sinceJumpscare >= minGap &&
      !stress.isNearObjective;
    const fastRunBase =
      lvl <= 1 ? 10 : lvl === 2 ? 15 : lvl === 3 ? 20 : lvl === 4 ? 26 : 32;

    const options: { outcome: DistantSightingOutcome; weight: number }[] = [
      {
        outcome: 'observe_then_chase',
        weight: sinceChase > 28 ? 28 : 18,
      },
      {
        outcome: 'slow_stalk_approach',
        weight: stress.level === 'Calm' || levelId <= 2 ? 18 : 12,
      },
      {
        outcome: 'peek_another_corridor',
        weight: 16,
      },
      {
        outcome: 'run_around_corner',
        weight: levelId >= 2 ? 14 : 10,
      },
      {
        outcome: 'flicker_corner_reappear',
        weight: stress.isDark ? 14 : 10,
      },
      {
        outcome: 'run_at_player',
        weight: canFastRunAtPlayer
          ? stress.level === 'Panicked' || stress.level === 'Nervous'
            ? fastRunBase
            : Math.round(fastRunBase * 0.72)
          : 0,
      },
    ];

    const total = options.reduce((s, o) => s + o.weight, 0);
    let r = Math.random() * total;
    for (const o of options) {
      r -= o.weight;
      if (r <= 0) return o.outcome;
    }
    return 'observe_then_chase';
  }

  chooseChaseStyle(stress: StressSnapshot, levelId: number): ChaseStyle {
    const r = Math.random();
    if (stress.level === 'Calm') {
      return r < 0.16
        ? 'DIRECT_CHARGE'
        : r < 0.50
        ? 'SILENT_PURSUIT'
        : r < 0.78
        ? 'LONG_CORRIDOR_HUNT'
        : 'CORNER_AMBUSH';
    }
    if (levelId >= 3 && stress.level !== 'Alert') {
      if (r < 0.25) return 'DIRECT_CHARGE';
      if (r < 0.56) return 'LONG_CORRIDOR_HUNT';
      if (r < 0.75) return 'CORNER_AMBUSH';
      if (r < 0.89) return 'SILENT_PURSUIT';
      return 'FAKE_ESCAPE';
    }
    if (r < 0.21) return 'DIRECT_CHARGE';
    if (r < 0.52) return 'LONG_CORRIDOR_HUNT';
    if (r < 0.74) return 'CORNER_AMBUSH';
    if (r < 0.89) return 'SILENT_PURSUIT';
    return 'FAKE_ESCAPE';
  }

  /**
   * Enforces gradual per-level death jumpscare scaling:
   * Level 1 = ~1 death, Level 2 = ~2, Level 3 = ~3, Level 4 = ~4, Level 5 = ~5.
   * Once the level's death quota has been reached, catches convert to non-lethal scares
   * so the player can clear the sector cleanly.
   */
  shouldConvertChaseCatchToNonLethal(
    levelId: number,
    chaseStyle?: ChaseStyle
  ): boolean {
    if (this.needsLevel1CornerAmbushFirst(levelId)) {
      return true;
    }
    if (this.hasReachedLevelDeathTarget(levelId)) {
      return true;
    }
    const sinceJumpscare = this.getTimeSinceLastJumpscare();
    const lvl = levelId > 0 ? levelId : 3;
    const minGap = lvl <= 1 ? 38 : lvl === 2 ? 30 : lvl === 3 ? 24 : lvl === 4 ? 18 : 14;
    if (sinceJumpscare < minGap) {
      return true;
    }
    if (chaseStyle === 'DIRECT_CHARGE') {
      const nonLethalChance =
        lvl <= 1 ? 0.35 : lvl === 2 ? 0.28 : lvl === 3 ? 0.2 : lvl === 4 ? 0.14 : 0.08;
      return Math.random() < nonLethalChance;
    }
    const standardNonLethal =
      lvl <= 1 ? 0.52 : lvl === 2 ? 0.42 : lvl === 3 ? 0.32 : lvl === 4 ? 0.22 : 0.12;
    return Math.random() < standardNonLethal;
  }

  /**
   * Determines THE_OBSERVER follow-up (chase, corner ambush, slow stalk, or charge).
   */
  chooseObserverOutcome(
    stress: StressSnapshot,
    levelId: number
  ): 'vanish' | 'corner' | 'charge' | 'chase' {
    const sinceJumpscare = this.getTimeSinceLastJumpscare();
    const lvl = levelId > 0 ? levelId : 3;
    const minGap = lvl <= 1 ? 46 : lvl === 2 ? 36 : lvl === 3 ? 28 : lvl === 4 ? 22 : 17;
    const canAttack =
      !this.needsLevel1CornerAmbushFirst(levelId) &&
      !this.hasReachedLevelDeathTarget(levelId) &&
      sinceJumpscare >= minGap &&
      !stress.isNearObjective;

    const r = Math.random();
    if (!canAttack) {
      return r < 0.48 ? 'chase' : r < 0.85 ? 'corner' : 'vanish';
    }
    const chargeThresh =
      lvl <= 1 ? 0.16 : lvl === 2 ? 0.22 : lvl === 3 ? 0.28 : lvl === 4 ? 0.35 : 0.42;
    return r < chargeThresh
      ? 'charge'
      : r < 0.68
      ? 'chase'
      : r < 0.88
      ? 'corner'
      : 'vanish';
  }

  getCooldownFor(type: ScareEventType, stress: StressSnapshot): number {
    const rule = ENCOUNTER_RULES[type];
    const base = rule?.cooldownSec ?? 32;
    const isJumpscare =
      Boolean(rule?.isLethalAttack) ||
      type === 'SUDDEN_CLOSE' ||
      type === 'CORNER_AMBUSH_FEINT';
    const scale = isJumpscare ? 1.5 : 1.0;
    if (stress.level === 'Calm') return base * scale * 1.1;
    if (stress.level === 'Panicked') return base * scale * 0.95;
    return base * scale;
  }

  /**
   * Smart animation choice for AI PATROL/OBSERVE/STALK states based on stress & distance.
   */
  selectObservationAnimation(
    stress: StressSnapshot,
    distance: number,
    unpredictability: number
  ): 'IDLE' | 'HEAD_TILT' | 'DANCE' | 'STARE' {
    if (stress.level === 'Calm') {
      if (distance > 11 && Math.random() < 0.52 + unpredictability * 0.2) return 'DANCE';
      return Math.random() < 0.5 ? 'IDLE' : 'HEAD_TILT';
    }
    if (stress.level === 'Alert') {
      return Math.random() < 0.55 ? 'HEAD_TILT' : 'STARE';
    }
    return Math.random() < 0.65 ? 'STARE' : 'HEAD_TILT';
  }
}
