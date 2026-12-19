import {
  AnimationIntentCategory,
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
    allowedStress: ['Calm', 'Alert', 'Nervous'],
    cooldownSec: 46,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 14,
  },
  DISTANT_OBSERVATION: {
    intent: 'Observation',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous'],
    cooldownSec: 50,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 15,
  },
  THE_OBSERVER: {
    intent: 'Observation',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous', 'Panicked'],
    cooldownSec: 52,
    isLethalAttack: false, // Dynamic outcome gated separately by stress & cooldowns
    blockNearObjective: false,
    baseWeight: 16,
  },
  UNEXPECTED_CROSSING: {
    intent: 'SuddenAppearance',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous'],
    cooldownSec: 52,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 15,
  },
  QUICK_CROSSING: {
    intent: 'SuddenAppearance',
    minLevel: 1,
    allowedStress: ['Calm', 'Alert', 'Nervous'],
    cooldownSec: 52,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 13,
  },
  THE_PEEKER: {
    intent: 'SuddenAppearance',
    minLevel: 1,
    allowedStress: ['Alert', 'Nervous'],
    cooldownSec: 64,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 15,
  },
  BEHIND_YOU: {
    intent: 'Disappearance',
    minLevel: 2,
    allowedStress: ['Alert', 'Nervous', 'Panicked'],
    cooldownSec: 95,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 13,
  },
  DISAPPEARING_FIGURE: {
    intent: 'Disappearance',
    minLevel: 1,
    allowedStress: ['Alert', 'Nervous', 'Panicked'],
    cooldownSec: 50,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 16,
  },
  THE_FLICKER: {
    intent: 'Disappearance',
    minLevel: 1,
    allowedStress: ['Alert', 'Nervous', 'Panicked'],
    cooldownSec: 50,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 10,
  },
  CORNER_APPEARANCE: {
    intent: 'UnsettlingMovement',
    minLevel: 1,
    allowedStress: ['Alert', 'Nervous', 'Panicked'],
    cooldownSec: 48,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 15,
  },
  CORNER_AMBUSH: {
    intent: 'SuddenAppearance',
    minLevel: 2,
    allowedStress: ['Nervous', 'Panicked'],
    cooldownSec: 56,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 12,
  },
  CORNER_CROUCH: {
    intent: 'UnsettlingMovement',
    minLevel: 2,
    allowedStress: ['Alert', 'Nervous'],
    cooldownSec: 56,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 11,
  },
  FALSE_SAFE_ROOM: {
    intent: 'SuddenAppearance',
    minLevel: 3,
    allowedStress: ['Alert', 'Nervous'],
    cooldownSec: 75,
    isLethalAttack: false,
    blockNearObjective: false,
    baseWeight: 10,
  },
  SUDDEN_CLOSE: {
    intent: 'SuddenAppearance',
    minLevel: 3,
    allowedStress: ['Nervous', 'Panicked'],
    cooldownSec: 70,
    isLethalAttack: false,
    blockNearObjective: true,
    baseWeight: 8,
  },
  THE_HEAD_TURN: {
    intent: 'Attack',
    minLevel: 3,
    allowedStress: ['Nervous', 'Panicked'],
    cooldownSec: 68,
    isLethalAttack: true,
    blockNearObjective: true,
    baseWeight: 10,
  },
  THE_HEAD_NOD: {
    intent: 'Attack',
    minLevel: 2,
    allowedStress: ['Nervous', 'Panicked'],
    cooldownSec: 85,
    isLethalAttack: true,
    blockNearObjective: true,
    baseWeight: 9,
  },
  CORRIDOR_CHARGE: {
    intent: 'Attack',
    minLevel: 2,
    allowedStress: ['Nervous', 'Panicked'],
    cooldownSec: 72,
    isLethalAttack: true,
    blockNearObjective: true,
    baseWeight: 9,
  },
  CHASE_INITIATION: {
    intent: 'UnsettlingMovement',
    minLevel: 3,
    allowedStress: ['Nervous', 'Panicked'],
    cooldownSec: 68,
    isLethalAttack: false,
    blockNearObjective: true,
    baseWeight: 10,
  },
};

export interface EncounterMemoryState {
  records: EncounterRecord[];
  elapsedRunTime: number;
  lastSightingTime: number;
  lastJumpscareTime: number;
  lastEncounterTime: number;
}

export function createEncounterMemory(): EncounterMemoryState {
  return {
    records: [],
    elapsedRunTime: 0,
    lastSightingTime: -999,
    lastJumpscareTime: -999,
    lastEncounterTime: -999,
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
  private ambientCueTimer = 10;
  private lastDecisionReason = 'Exploring quietly';

  constructor(sharedMemory?: EncounterMemoryState) {
    this.memory = sharedMemory ?? createEncounterMemory();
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

  recordMonsterSighting(): void {
    this.memory.lastSightingTime = this.memory.elapsedRunTime;
  }

  recordEncounterStart(type: ScareEventType): EncounterRecord {
    const rec: EncounterRecord = {
      type,
      timestamp: this.memory.elapsedRunTime,
      noticedMonster: false,
      becameChase: false,
      playerEscaped: false,
      jumpscareOccurred: false,
    };
    this.memory.records.push(rec);
    if (this.memory.records.length > 24) {
      this.memory.records.shift();
    }
    this.memory.lastEncounterTime = this.memory.elapsedRunTime;
    return rec;
  }

  recordJumpscareOccurred(): void {
    this.memory.lastJumpscareTime = this.memory.elapsedRunTime;
    const latest = this.memory.records[this.memory.records.length - 1];
    if (latest && this.memory.elapsedRunTime - latest.timestamp < 12) {
      latest.jumpscareOccurred = true;
    }
  }

  getRecentEncounterCount(windowSec = 100): number {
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
      this.ambientCueTimer = 17 + Math.random() * 11;
      // Distant subtle building / environmental cue only
      if (Math.random() < 0.45) {
        level.triggerLocalLightFailure(
          player.position.clone().addScaledVector(player.forward, 11),
          0.65
        );
      }
      return false;
    }

    if (lvl === 'Alert') {
      this.ambientCueTimer = 12 + Math.random() * 8;
      const roll = Math.random();
      if (roll < 0.45) {
        audio.playNearbyRoomSteps();
        return true;
      } else if (roll < 0.78) {
        flashlight.triggerEventFlicker(0.5, 0.52);
        return true;
      } else {
        audio.playBehindWhisperCue();
        return true;
      }
    }

    if (lvl === 'Nervous') {
      this.ambientCueTimer = 9 + Math.random() * 6;
      const roll = Math.random();
      if (roll < 0.36) {
        audio.playNearbyRoomSteps();
      } else if (roll < 0.68) {
        audio.playBehindWhisperCue();
        flashlight.triggerEventFlicker(0.7, 0.68);
      } else {
        level.triggerLocalLightFailure(
          player.position.clone().addScaledVector(player.forward, 6.5),
          0.95
        );
        flashlight.triggerEventFlicker(0.6, 0.62);
      }
      return true;
    }

    // Panicked: sometimes withhold sound cleanly for eerie silence, otherwise environmental pressure
    this.ambientCueTimer = 9 + Math.random() * 7;
    if (Math.random() < 0.34) {
      return false; // Intentional silence!
    }
    if (Math.random() < 0.5) {
      audio.playBehindWhisperCue();
      flashlight.triggerEventFlicker(0.85, 0.78);
    } else {
      audio.playNearbyRoomSteps();
      level.triggerLocalLightFailure(
        player.position.clone().addScaledVector(player.forward, 5.5),
        1.1
      );
    }
    return true;
  }

  /**
   * Selects the best encounter (or intentional quiet period) using rule weights,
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
    const recentScares = this.getRecentEncounterCount(105);

    // Enforce breathing room after heavy scare clusters or a jumpscare
    if (sinceJumpscare < 48) {
      this.lastDecisionReason = 'Quiet decompression after recent jumpscare';
      return {
        type: null,
        intent: 'Observation',
        shouldEnforceQuietPeriod: true,
        quietDurationSec: 12,
        reason: this.lastDecisionReason,
      };
    }

    if (recentScares >= 3) {
      this.lastDecisionReason = 'Pacing breather after 3 recent encounters';
      return {
        type: null,
        intent: 'Observation',
        shouldEnforceQuietPeriod: true,
        quietDurationSec: 16,
        reason: this.lastDecisionReason,
      };
    }

    // If Panicked right after a scare, ~38% chance to let silence hang instead of piling on
    if (ctx.stress.level === 'Panicked' && recentScares >= 2 && Math.random() < 0.38) {
      this.lastDecisionReason = 'Deliberate silence while player is Panicked';
      return {
        type: null,
        intent: 'Observation',
        shouldEnforceQuietPeriod: true,
        quietDurationSec: 11,
        reason: this.lastDecisionReason,
      };
    }

    const last1 = this.memory.records[this.memory.records.length - 1]?.type ?? null;
    const last2 = this.memory.records[this.memory.records.length - 2]?.type ?? null;
    const longDrySpell = sinceSighting > 50;
    const allowAttacks =
      ctx.levelId >= 2 &&
      sinceJumpscare >= 54 &&
      !ctx.stress.isNearObjective &&
      !longDrySpell &&
      ctx.stress.level !== 'Calm';

    const scored: { type: ScareEventType; weight: number; intent: AnimationIntentCategory }[] = [];

    for (const type of ctx.allowedScares) {
      const rule = ENCOUNTER_RULES[type];
      if (!rule) continue;

      // Hard gates
      if (ctx.levelId > 0 && ctx.levelId < rule.minLevel) continue;
      if (type === last1 || ctx.perTypeCooldown.has(type)) continue;
      if (type === 'FALSE_SAFE_ROOM' && !ctx.player.inSafeRoom) continue;
      if (rule.isLethalAttack && !allowAttacks) continue;
      if (rule.blockNearObjective && ctx.stress.isNearObjective) continue;

      // Avoid repeating The Peeker or Behind You if in last 2 encounters
      if ((type === 'THE_PEEKER' || type === 'BEHIND_YOU') && (type === last1 || type === last2)) {
        continue;
      }

      // Strict stress gating so Calm players never receive aggressive/high-stress scares
      if (!rule.allowedStress.includes(ctx.stress.level)) continue;

      let w = rule.baseWeight;

      // Stress-specific intelligence
      if (ctx.stress.level === 'Calm') {
        if (rule.intent === 'Observation') w *= 1.85;
        if (type === 'UNEXPECTED_CROSSING' || type === 'QUICK_CROSSING') w *= 1.25;
        if (rule.isLethalAttack) w = 0;
      } else if (ctx.stress.level === 'Alert') {
        if (type === 'THE_PEEKER' || type === 'BEHIND_YOU' || type === 'THE_OBSERVER') w *= 1.55;
        if (type === 'CORNER_APPEARANCE' || type === 'CORNER_CROUCH') w *= 1.3;
      } else if (ctx.stress.level === 'Nervous') {
        if (rule.intent === 'Disappearance' || type === 'THE_HEAD_TURN') w *= 1.5;
        if (type === 'UNEXPECTED_CROSSING' || type === 'CHASE_INITIATION') w *= 1.35;
        if (ctx.stress.postScareErratic && type === 'DISAPPEARING_FIGURE') w *= 1.4;
      } else if (ctx.stress.level === 'Panicked') {
        // High stress favors tension & unsettling stares/vanishes, only occasionally fast charge
        if (rule.intent === 'Observation' || rule.intent === 'Disappearance') w *= 1.45;
        if (type === 'CORNER_APPEARANCE') w *= 1.35;
        if (rule.isLethalAttack) w *= 0.85; // Keep fast charges rare even when panicked
      }

      // History & behavior context modifiers
      if (longDrySpell && rule.intent === 'Observation') {
        w *= 2.1;
      }
      if (ctx.isDark && (rule.intent === 'Disappearance' || type === 'CORNER_APPEARANCE')) {
        w *= 1.45;
      }
      if ((ctx.player.behaviorSignals?.lookBehinds ?? 0) >= 1.5 && type === 'BEHIND_YOU') {
        w *= 1.5;
      }
      if (ctx.stress.isStillLong && (type === 'THE_PEEKER' || type === 'THE_OBSERVER')) {
        w *= 1.45;
      }
      if (type === last2) {
        w *= 0.35;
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

    // Weighted random pick among qualified rule-approved candidates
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
   * Determines whether THE_OBSERVER is allowed to initiate an attack charge
   * or should stay non-lethal (vanish / corner reposition) based on stress & history.
   */
  chooseObserverOutcome(
    stress: StressSnapshot,
    levelId: number
  ): 'vanish' | 'corner' | 'charge' {
    const sinceJumpscare = this.getTimeSinceLastJumpscare();
    const canAttack =
      levelId >= 2 &&
      sinceJumpscare >= 54 &&
      !stress.isNearObjective &&
      (stress.level === 'Nervous' || stress.level === 'Panicked');

    if (!canAttack) {
      return Math.random() < 0.48 ? 'vanish' : 'corner';
    }
    const r = Math.random();
    return r < 0.36 ? 'vanish' : r < 0.72 ? 'corner' : 'charge';
  }

  getCooldownFor(type: ScareEventType, stress: StressSnapshot): number {
    const base = ENCOUNTER_RULES[type]?.cooldownSec ?? 50;
    if (stress.level === 'Calm') return base * 1.15;
    if (stress.level === 'Panicked') return base * 1.05;
    return base;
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
      if (distance > 11 && Math.random() < 0.55 + unpredictability * 0.2) return 'DANCE';
      return Math.random() < 0.5 ? 'IDLE' : 'HEAD_TILT';
    }
    if (stress.level === 'Alert') {
      return Math.random() < 0.55 ? 'HEAD_TILT' : 'STARE';
    }
    return Math.random() < 0.65 ? 'STARE' : 'HEAD_TILT';
  }
}
