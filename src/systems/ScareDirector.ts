import * as THREE from 'three';
import {
  ChaseStyle,
  DistantSightingOutcome,
  EncounterRecord,
  EntityAnimState,
  HorrorPacingState,
  PlayerSnapshot,
  ScareEventType,
  StressSnapshot,
} from '../types';
import { BuiltLevel } from '../world/LevelBuilder';
import { GreenEntityAI } from '../entity/GreenEntityAI';
import { FlashlightSystem } from './FlashlightSystem';
import { AudioEngine } from './AudioEngine';
import { HUD } from '../ui/HUD';
import { PlayerStressSystem } from './PlayerStressSystem';
import {
  DynamicHorrorDirector,
  EncounterMemoryState,
} from './DynamicHorrorDirector';

interface ActiveScare {
  type: ScareEventType;
  elapsed: number;
  duration: number;
  startPos: THREE.Vector3;
  endPos?: THREE.Vector3;
  triggeredPeak: boolean;
  triggeredLightOut?: boolean;
  triggeredBlackout: boolean;
  triggeredCharge: boolean;
  initialBodyYaw: number;
  observerOutcome?: 'vanish' | 'corner' | 'charge' | 'chase';
  sightingOutcome?: DistantSightingOutcome;
  chaseStyle?: ChaseStyle;
  peekLeanSign?: number;
  pendingFollowUp?: 'peek_close' | 'corner_ambush' | null;
  playerSawEntity?: boolean;
  lookAwayTimer?: number;
  lookAwayResolved?: boolean;
  isScriptedTest?: boolean;
  peakElapsed?: number;
}

export class ScareDirector {
  private ai: GreenEntityAI;
  private level: BuiltLevel;
  private audio: AudioEngine;
  private hud: HUD;

  readonly stressSystem = new PlayerStressSystem();
  readonly dynamicDirector: DynamicHorrorDirector;

  pacing: HorrorPacingState = 'EXPLORATION';
  private pacingTimer = 8;
  private scareCooldown: number;
  private perTypeCooldown = new Map<ScareEventType, number>();
  private activeScare: ActiveScare | null = null;
  private activeRecord: EncounterRecord | null = null;
  private graceTimer = 5.0; // Brief breathing room on sector entry before active hunting starts
  private pendingCloseCornerPeek = false;
  private closeCornerPeekDelay = 0;
  private lastDarknessState = false;
  private inspectSafeMode = false;

  constructor(
    ai: GreenEntityAI,
    level: BuiltLevel,
    audio: AudioEngine,
    hud: HUD,
    sharedMemory?: EncounterMemoryState
  ) {
    this.ai = ai;
    this.level = level;
    this.audio = audio;
    this.hud = hud;
    this.dynamicDirector = new DynamicHorrorDirector(sharedMemory);

    const { minScareCooldown, maxScareCooldown } = level.definition.tuning;
    this.scareCooldown =
      Math.max(7, minScareCooldown * 0.65) +
      Math.random() * Math.max(4, (maxScareCooldown - minScareCooldown) * 0.45);
  }

  setInspectSafeMode(enabled: boolean): void {
    this.inspectSafeMode = enabled;
    this.ai.setInspectSafeMode(enabled);
    if (enabled) {
      this.cleanupScareState();
      this.pendingCloseCornerPeek = false;
      this.ai.pendingCornerAmbush = false;
      this.pacing = 'EXPLORATION';
    }
  }

  isInspectSafeMode(): boolean {
    return this.inspectSafeMode;
  }

  getStressSnapshot(): StressSnapshot {
    return this.stressSystem.getSnapshot();
  }

  getDirectorSummary(): string {
    return this.dynamicDirector.getLastDecisionReason();
  }

  /**
   * Returns true when player is outside lit fluorescent coverage, outside safe zones,
   * or running on dim/short-range beam — increasing encounter chance by ~50% (1.5x).
   */
  isPlayerInDarkness(player: PlayerSnapshot, flashlight: FlashlightSystem): boolean {
    if (player.inSafeRoom) return false;
    if (flashlight.battery < 28 || player.flashlightRange === 'CLOSE') return true;
    const maxLitSq = 5.6 * 5.6;
    for (const f of this.level.fixtures) {
      if (f.isDead || f.isBroken) continue;
      if (Math.abs(f.position.y - player.position.y) > 3.6) continue;
      const dx = f.position.x - player.position.x;
      const dz = f.position.z - player.position.z;
      if (dx * dx + dz * dz <= maxLitSq) {
        return false;
      }
    }
    return true;
  }

  update(
    dt: number,
    player: PlayerSnapshot,
    flashlight: FlashlightSystem,
    camera: THREE.PerspectiveCamera
  ): {
    pacing: HorrorPacingState;
    entityDistance: number;
    flickerBoost: number;
    caughtPlayer: boolean;
    directJumpscare: boolean;
  } {
    if (this.inspectSafeMode) {
      if (this.activeScare) {
        this.cleanupScareState();
      }
      this.pendingCloseCornerPeek = false;
      this.ai.pendingCornerAmbush = false;
      const aiRes = this.ai.update(dt, player, camera.position);
      this.pacing = 'EXPLORATION';
      return {
        pacing: 'EXPLORATION',
        entityDistance: aiRes.distanceToPlayer,
        flickerBoost: 0,
        caughtPlayer: false,
        directJumpscare: false,
      };
    }

    const tuning = this.level.definition.tuning;
    this.lastDarknessState = this.isPlayerInDarkness(player, flashlight);
    const stress = this.stressSystem.update(dt, player, this.level, this.lastDarknessState);
    this.ai.setStressContext(stress);
    this.dynamicDirector.tick(dt);

    const ambientStimulus = this.dynamicDirector.updateAmbientEvents(
      dt,
      stress,
      player,
      this.level,
      this.audio,
      flashlight,
      Boolean(this.activeScare)
    );
    if (ambientStimulus) {
      this.stressSystem.recordScareStimulus(0.7);
    }

    const darkMult = this.lastDarknessState ? 1.5 : 1.0;
    const stressCooldownMult =
      stress.level === 'Calm'
        ? 0.9
        : stress.level === 'Alert'
        ? 1.08
        : stress.level === 'Nervous'
        ? 1.18
        : 1.05;

    this.graceTimer = Math.max(0, this.graceTimer - dt);
    this.closeCornerPeekDelay = Math.max(0, this.closeCornerPeekDelay - dt);
    this.scareCooldown = Math.max(
      0,
      this.scareCooldown - dt * darkMult * stressCooldownMult
    );
    for (const [k, v] of this.perTypeCooldown.entries()) {
      if (v <= dt) this.perTypeCooldown.delete(k);
      else this.perTypeCooldown.set(k, v - dt);
    }

    let flickerBoost = 0;
    let directJumpscare = false;

    // 1. Update active scripted encounter (strictly one at a time)
    if (this.activeScare) {
      const res = this.updateActiveScare(dt, player, flashlight, camera);
      flickerBoost = res.flickerBoost;
      directJumpscare = res.directJumpscare;
      if (this.activeRecord) {
        if (this.ai.isPlayerLookingAtMe && this.ai.model.rig.root.visible) {
          this.activeRecord.noticedMonster = true;
          this.dynamicDirector.recordMonsterSighting();
        }
        if (this.activeScare?.triggeredCharge || this.ai.aiState === 'CHASE') {
          this.activeRecord.becameChase = true;
        }
      }
    } else if (
      this.pendingCloseCornerPeek &&
      this.closeCornerPeekDelay <= 0 &&
      this.ai.aiState !== 'CHASE' &&
      !player.inSafeRoom
    ) {
      this.pendingCloseCornerPeek = false;
      const followType: ScareEventType =
        Math.random() < 0.65 ? 'THE_PEEKER' : 'CORNER_APPEARANCE';
      if (this.startScare(followType, player, flashlight)) {
        this.activeRecord = this.dynamicDirector.recordEncounterStart(followType);
        this.scareCooldown = Math.max(9, tuning.minScareCooldown * 0.8);
      }
    } else if (
      this.ai.pendingCornerAmbush &&
      this.ai.aiState !== 'DISAPPEAR' &&
      this.ai.aiState !== 'CHASE' &&
      this.graceTimer <= 0 &&
      !player.inSafeRoom
    ) {
      this.ai.pendingCornerAmbush = false;
      const lvlId = this.level.definition.id;
      const lvlScale = lvlId > 0 ? lvlId : 3;
      const forceL1Corner = this.dynamicDirector.needsLevel1CornerAmbushFirst(lvlId);
      const minGap = forceL1Corner
        ? 12
        : lvlScale <= 1
        ? 46
        : lvlScale === 2
        ? 36
        : lvlScale === 3
        ? 28
        : lvlScale === 4
        ? 22
        : 17;
      const canCornerLethal =
        !this.dynamicDirector.hasReachedLevelDeathTarget(lvlId) &&
        this.dynamicDirector.getTimeSinceLastJumpscare() >= minGap;
      const lethalThreshold =
        lvlScale <= 1 ? 0.22 : lvlScale === 2 ? 0.30 : lvlScale === 3 ? 0.38 : lvlScale === 4 ? 0.46 : 0.54;
      const cornerRoll = Math.random();
      const cornerType: ScareEventType = forceL1Corner
        ? canCornerLethal
          ? 'CORNER_AMBUSH'
          : 'THE_PEEKER'
        : canCornerLethal && cornerRoll < lethalThreshold
        ? cornerRoll < lethalThreshold * 0.5
          ? 'PEEKER_CORNER_CHARGE'
          : 'CORNER_AMBUSH'
        : cornerRoll < 0.72
        ? 'CORNER_AMBUSH_FEINT'
        : Math.random() < 0.5
        ? 'THE_PEEKER'
        : 'CORNER_APPEARANCE';
      if (this.startScare(cornerType, player, flashlight)) {
        this.activeRecord = this.dynamicDirector.recordEncounterStart(cornerType, lvlId);
        this.scareCooldown = Math.max(10, tuning.minScareCooldown * 0.9);
      }
    } else if (
      this.graceTimer <= 0 &&
      this.scareCooldown <= 0 &&
      this.ai.aiState !== 'CHASE'
    ) {
      const triggered = this.trySelectAndStartScare(player, flashlight, stress);
      if (triggered) {
        const baseSpan = Math.max(5, tuning.maxScareCooldown - tuning.minScareCooldown);
        const darkCooldownScale = this.lastDarknessState ? 0.67 : 1.0;
        const calmScale = stress.level === 'Calm' ? 1.15 : 1.0;
        const startedType = this.activeRecord?.type;
        const isJumpscareActive =
          startedType === 'CORNER_AMBUSH' ||
          startedType === 'CORNER_AMBUSH_FEINT' ||
          startedType === 'PEEKER_CORNER_CHARGE' ||
          startedType === 'CORRIDOR_CHARGE' ||
          startedType === 'THE_HEAD_TURN' ||
          startedType === 'THE_HEAD_NOD' ||
          startedType === 'SUDDEN_CLOSE';
        const jumpscareScale = isJumpscareActive ? 1.35 : 1.0;
        this.scareCooldown =
          (tuning.minScareCooldown + Math.random() * baseSpan) *
          darkCooldownScale *
          calmScale *
          jumpscareScale;
      } else if (this.scareCooldown <= 0) {
        this.scareCooldown = this.lastDarknessState ? 2.5 : 3.5;
      }
    }

    // 2. Update AI & record AI-triggered chases cleanly
    const aiRes = this.ai.update(dt, player, camera.position);
    if (this.ai.justStartedChase) {
      this.ai.justStartedChase = false;
      this.dynamicDirector.recordChaseStart();
    }
    if (this.ai.isPlayerLookingAtMe && this.ai.model.rig.root.visible) {
      this.dynamicDirector.recordMonsterSighting();
      if (!this.activeScare) {
        this.stressSystem.recordScareStimulus(0.55);
      }
    }

    let lethalCaught = aiRes.caughtPlayer || directJumpscare;
    if (
      aiRes.caughtPlayer &&
      !directJumpscare &&
      this.dynamicDirector.shouldConvertChaseCatchToNonLethal(
        this.level.definition.id,
        this.ai.chaseStyle
      )
    ) {
      lethalCaught = false;
      this.audio.playScareSting(true);
      this.hud.triggerScareFlash(230);
      this.vanishUnderDarkness(280, 0.95);
      this.dynamicDirector.recordNonLethalJumpscare();
      this.graceTimer = 9.0;
      this.scareCooldown = Math.max(8, tuning.minScareCooldown * 0.75);
    }

    if (lethalCaught) {
      this.graceTimer = 14.0;
    }

    // 3. Mix 3 Gameplay Pacing States
    this.updatePacing(dt, aiRes.distanceToPlayer);

    return {
      pacing: this.pacing,
      entityDistance: aiRes.distanceToPlayer,
      flickerBoost,
      caughtPlayer: lethalCaught,
      directJumpscare,
    };
  }

  getAI(): GreenEntityAI {
    return this.ai;
  }

  triggerManualChase(
    style: ChaseStyle,
    player: PlayerSnapshot,
    flashlight: FlashlightSystem
  ): void {
    if (this.inspectSafeMode) {
      this.hud.showSubtitle('Inspect Safe Mode: Chases & jumpscares disabled', 1600);
      return;
    }
    if (this.activeScare) {
      this.cleanupScareState();
    }
    this.graceTimer = 0;
    const playerFloor = this.level.getFloorAtPos(player.position);
    const pos =
      this.findVisibleWalkableAhead(player, 7.5, 14, false) ??
      player.position.clone().addScaledVector(player.forward, 8.0);
    pos.y = this.level.getGroundHeight(
      pos.x,
      pos.z,
      playerFloor * this.level.floorElevation
    );
    this.level.resolveCircleCollision(pos, 0.45, playerFloor);
    pos.y = this.level.getGroundHeight(
      pos.x,
      pos.z,
      playerFloor * this.level.floorElevation
    );
    this.ai.isScriptedOverride = false;
    this.ai.manualStareNeckControl = false;
    this.ai.position.copy(pos);
    this.ai.model.rig.root.visible = true;
    this.ai.model.setOpacity(1);
    this.ai.animator.resetDisappear();
    this.ai.lastKnownPlayerPos = player.position.clone();
    this.ai.startChase(style, player.position);
    flashlight.triggerEventFlicker(0.85, 0.75);
  }

  triggerManualScare(
    type: ScareEventType,
    player: PlayerSnapshot,
    flashlight: FlashlightSystem
  ): boolean {
    if (this.inspectSafeMode) {
      this.hud.showSubtitle('Inspect Safe Mode: Scares & jumpscares disabled', 1600);
      return false;
    }
    if (this.activeScare) {
      this.cleanupScareState();
    }
    this.graceTimer = 0;
    this.stressSystem.recordScareStimulus(1.0);
    this.activeRecord = this.dynamicDirector.recordEncounterStart(type);
    const ok = this.startScare(type, player, flashlight);
    if (ok) {
      if (this.activeScare) this.activeScare.isScriptedTest = true;
      return true;
    }
    if (!ok) {
      if (type === 'CHASE_INITIATION') {
        const style = this.dynamicDirector.chooseChaseStyle(
          this.stressSystem.getSnapshot(),
          this.level.definition.id
        );
        this.triggerManualChase(style, player, flashlight);
        return true;
      }
      // Clean fallback in Test Room so any encounter button always demonstrates immediately
      const dist =
        type === 'CORRIDOR_CHARGE' ||
        type === 'THE_HEAD_TURN' ||
        type === 'THE_HEAD_NOD' ||
        type === 'PEEKER_DISTANT'
          ? 8.5
          : type === 'BEHIND_YOU'
          ? -4.2
          : 6.2;
      const playerFloor = this.level.getFloorAtPos(player.position);
      const fallbackPos = player.position
        .clone()
        .addScaledVector(player.forward, dist);
      fallbackPos.y = this.level.getGroundHeight(
        fallbackPos.x,
        fallbackPos.z,
        playerFloor * this.level.floorElevation
      );
      this.level.resolveCircleCollision(fallbackPos, 0.45, playerFloor);
      fallbackPos.y = this.level.getGroundHeight(
        fallbackPos.x,
        fallbackPos.z,
        playerFloor * this.level.floorElevation
      );
      const anim: EntityAnimState =
        type === 'THE_HEAD_TURN' ||
        type === 'THE_HEAD_NOD' ||
        type === 'THE_OBSERVER' ||
        type === 'PEEKER_DISTANT' ||
        type === 'PEEKER_MISSING_OBSERVER'
          ? 'STARE'
          : type === 'PEEKER_CORNER_CHARGE' ||
            type === 'PEEKER_FALSE_DISAPPEAR' ||
            type === 'CORNER_AMBUSH_FEINT'
          ? 'HEAD_TILT'
          : type === 'SUDDEN_CLOSE'
          ? 'ALIEN_RUN'
          : type === 'DISTANT_OBSERVATION'
          ? 'DANCE'
          : type === 'CORNER_CROUCH'
          ? 'SNEAK'
          : type === 'UNEXPECTED_CROSSING' || type === 'QUICK_CROSSING'
          ? 'ALIEN_RUN'
          : 'IDLE';
      this.spawnScripted(fallbackPos, player.position, anim);
      if (type === 'THE_HEAD_TURN' || type === 'THE_OBSERVER') {
        const yawToPlayer = Math.atan2(
          player.position.x - fallbackPos.x,
          player.position.z - fallbackPos.z
        );
        const awayYaw =
          yawToPlayer + (type === 'THE_HEAD_TURN' ? Math.PI * 0.72 : 0.65);
        this.ai.yaw = awayYaw;
        this.ai.manualStareNeckControl = true;
        this.ai.animator.setStareTargetAngle(0, 0);
        this.activeScare = {
          type,
          elapsed: 0,
          duration: type === 'THE_OBSERVER' ? 4.2 : 4.6,
          startPos: fallbackPos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: awayYaw,
          observerOutcome: 'chase',
        };
        this.audio.playAppearanceCue('headturn');
      } else if (type === 'UNEXPECTED_CROSSING' || type === 'QUICK_CROSSING') {
        const side = new THREE.Vector3(-player.forward.z, 0, player.forward.x);
        const s = fallbackPos.clone().addScaledVector(side, -2.8);
        const e = fallbackPos.clone().addScaledVector(side, 2.8);
        this.spawnScripted(s, e, 'ALIEN_RUN');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 1.05,
          startPos: s,
          endPos: e,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        this.audio.playAppearanceCue('corner');
      } else {
        this.activeScare = {
          type,
          elapsed: 0,
          duration:
            type === 'CORRIDOR_CHARGE' ||
            type === 'THE_HEAD_NOD' ||
            type === 'PEEKER_CORNER_CHARGE'
              ? 4.6
              : type === 'SUDDEN_CLOSE'
              ? 1.55
              : 3.4,
          startPos: fallbackPos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
          sightingOutcome: 'observe_then_chase',
          peekLeanSign: 1,
        };
        if (type === 'DISAPPEARING_FIGURE' || type === 'THE_FLICKER' || type === 'PEEKER_FALSE_DISAPPEAR') {
          flashlight.triggerEventFlicker(1.4, 0.85);
        }
        this.audio.playAppearanceCue('still');
      }
      if (this.activeScare) this.activeScare.isScriptedTest = true;
      return true;
    }
    return true;
  }

  private updatePacing(dt: number, entityDistance: number): void {
    if (this.ai.aiState === 'CHASE' || this.activeScare?.triggeredCharge) {
      this.pacing = 'CHASE';
      this.pacingTimer = 5.0;
      return;
    }

    if (
      this.activeScare ||
      this.ai.aiState === 'STALK' ||
      this.ai.aiState === 'OBSERVE' ||
      this.ai.aiState === 'INVESTIGATE' ||
      entityDistance < 11
    ) {
      this.pacing = 'STALKING';
      return;
    }

    this.pacingTimer -= dt;
    if (this.pacingTimer <= 0) {
      const stalkBias = 0.25 + this.level.definition.tuning.stalkAggression * 0.35;
      this.pacing =
        this.pacing === 'EXPLORATION' && Math.random() < stalkBias
          ? 'STALKING'
          : 'EXPLORATION';
      this.pacingTimer = 8 + Math.random() * 10;
    }
  }

  private trySelectAndStartScare(
    player: PlayerSnapshot,
    flashlight: FlashlightSystem,
    stress: StressSnapshot
  ): boolean {
    const decision = this.dynamicDirector.selectEncounter({
      stress,
      player,
      levelId: this.level.definition.id,
      allowedScares: this.level.definition.tuning.allowedScares,
      perTypeCooldown: this.perTypeCooldown,
      isDark: this.lastDarknessState,
      pacing: this.pacing,
      entityDistance: this.ai.position.distanceTo(player.position),
      hasActiveChase: this.ai.aiState === 'CHASE',
      hasActiveScare: Boolean(this.activeScare),
    });

    if (decision.shouldEnforceQuietPeriod) {
      this.scareCooldown = Math.max(this.scareCooldown, decision.quietDurationSec);
      return false;
    }

    if (!decision.type) return false;

    if (this.startScare(decision.type, player, flashlight)) {
      this.activeRecord = this.dynamicDirector.recordEncounterStart(
        decision.type,
        this.level.definition.id
      );
      this.stressSystem.recordScareStimulus(1.0);
      this.perTypeCooldown.set(
        decision.type,
        this.dynamicDirector.getCooldownFor(decision.type, stress)
      );
      return true;
    }

    return false;
  }

  private findVisibleWalkableAhead(
    player: PlayerSnapshot,
    minDist: number,
    maxDist: number,
    requireCenterCone = true
  ): THREE.Vector3 | null {
    const candidates: THREE.Vector3[] = [];
    const playerFloor = this.level.getFloorAtPos(player.position);
    const eyeFrom = new THREE.Vector3(player.position.x, player.position.y, player.position.z);
    for (const c of this.level.walkableCells) {
      if (this.level.floorCount > 1 && (c.floor ?? 0) !== playerFloor) continue;
      const wp = this.level.cellToWorld(c);
      const toCell = new THREE.Vector3().subVectors(wp, player.position);
      const dist = Math.hypot(toCell.x, toCell.z);
      if (dist < minDist || dist > maxDist) continue;
      toCell.y = 0;
      toCell.normalize();
      const dot = player.forward.dot(toCell);
      if (dot < (requireCenterCone ? 0.72 : 0.42)) continue;
      const eyeTo = new THREE.Vector3(wp.x, wp.y + 1.5, wp.z);
      if (this.level.hasLineOfSight(eyeFrom, eyeTo)) {
        candidates.push(wp);
      }
    }
    if (candidates.length === 0) return null;
    candidates.sort(
      (a, b) => b.distanceToSquared(player.position) - a.distanceToSquared(player.position)
    );
    const pool = candidates.slice(0, Math.min(4, candidates.length));
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private findBehindPlayerSpot(
    player: PlayerSnapshot,
    minDist: number,
    maxDist: number
  ): THREE.Vector3 | null {
    const candidates: THREE.Vector3[] = [];
    const playerFloor = this.level.getFloorAtPos(player.position);
    const eyeFrom = new THREE.Vector3(player.position.x, player.position.y, player.position.z);
    for (const c of this.level.walkableCells) {
      if (this.level.floorCount > 1 && (c.floor ?? 0) !== playerFloor) continue;
      const wp = this.level.cellToWorld(c);
      const toCell = new THREE.Vector3().subVectors(wp, player.position);
      const dist = Math.hypot(toCell.x, toCell.z);
      if (dist < minDist || dist > maxDist) continue;
      toCell.y = 0;
      toCell.normalize();
      if (player.forward.dot(toCell) > -0.55) continue;
      const eyeTo = new THREE.Vector3(wp.x, wp.y + 1.5, wp.z);
      if (this.level.hasLineOfSight(eyeFrom, eyeTo)) {
        candidates.push(wp);
      }
    }
    if (candidates.length === 0) return null;
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  private findCrossingPair(
    player: PlayerSnapshot
  ): { start: THREE.Vector3; end: THREE.Vector3 } | null {
    const cs = this.level.definition.cellSize;
    const spot = this.findVisibleWalkableAhead(player, 7.5, 16, true);
    if (!spot) return null;
    const floor = this.level.getFloorFromGroundY(spot.y);
    const center = this.level.worldToGrid(spot, floor);
    if (
      !this.level.isWallCell(center.gx - 1, center.gz, floor) &&
      !this.level.isWallCell(center.gx + 1, center.gz, floor)
    ) {
      const flip = Math.random() < 0.5;
      const left = this.level.gridToWorld(center.gx - 1, center.gz, spot.y);
      const right = this.level.gridToWorld(center.gx + 1, center.gz, spot.y);
      return flip ? { start: right, end: left } : { start: left, end: right };
    }
    if (
      !this.level.isWallCell(center.gx, center.gz - 1, floor) &&
      !this.level.isWallCell(center.gx, center.gz + 1, floor)
    ) {
      const flip = Math.random() < 0.5;
      const up = this.level.gridToWorld(center.gx, center.gz - 1, spot.y);
      const down = this.level.gridToWorld(center.gx, center.gz + 1, spot.y);
      return flip ? { start: down, end: up } : { start: up, end: down };
    }
    const side = new THREE.Vector3(-player.forward.z, 0, player.forward.x);
    return {
      start: spot.clone().addScaledVector(side, -cs * 0.42),
      end: spot.clone().addScaledVector(side, cs * 0.42),
    };
  }

  private findPeekerSpot(player: PlayerSnapshot): THREE.Vector3 | null {
    const cs = this.level.definition.cellSize;
    const spot = this.findVisibleWalkableAhead(player, 6.0, 14, false);
    if (!spot) return null;
    const floor = this.level.getFloorFromGroundY(spot.y);
    const cell = this.level.worldToGrid(spot, floor);
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      if (this.level.isWallCell(cell.gx + dx, cell.gz + dz, floor)) {
        return spot.clone().add(new THREE.Vector3(dx * cs * 0.28, 0, dz * cs * 0.28));
      }
    }
    return spot;
  }

  private findCornerEdgeSpot(
    player: PlayerSnapshot,
    minDist: number,
    maxDist: number
  ): { pos: THREE.Vector3; leanSign: number } | null {
    const cs = this.level.definition.cellSize;
    const spot = this.findVisibleWalkableAhead(player, minDist, maxDist, false);
    if (!spot) return null;
    const floor = this.level.getFloorFromGroundY(spot.y);
    const cell = this.level.worldToGrid(spot, floor);
    const toPlayer = new THREE.Vector3(
      player.position.x - spot.x,
      0,
      player.position.z - spot.z
    ).normalize();
    const entityLocalX = new THREE.Vector3(toPlayer.z, 0, -toPlayer.x);

    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      if (this.level.isWallCell(cell.gx + dx, cell.gz + dz, floor)) {
        const wallDir = new THREE.Vector3(dx, 0, dz);
        const tuckedPos = spot
          .clone()
          .add(new THREE.Vector3(dx * cs * 0.34, 0, dz * cs * 0.34));
        const wallOnLocalX = wallDir.dot(entityLocalX);
        const leanSign = wallOnLocalX >= 0 ? 1 : -1;
        return { pos: tuckedPos, leanSign };
      }
    }
    return { pos: spot, leanSign: Math.random() < 0.5 ? 1 : -1 };
  }

  private findBlindCornerAhead(
    player: PlayerSnapshot,
    minDist: number,
    maxDist: number
  ): THREE.Vector3 | null {
    const candidates: THREE.Vector3[] = [];
    const playerFloor = this.level.getFloorAtPos(player.position);
    const playerEye = new THREE.Vector3(player.position.x, player.position.y, player.position.z);

    for (const c of this.level.walkableCells) {
      const cf = c.floor ?? 0;
      if (this.level.floorCount > 1 && cf !== playerFloor) continue;
      const wp = this.level.cellToWorld(c);
      const toCell = new THREE.Vector3().subVectors(wp, player.position);
      const dist = Math.hypot(toCell.x, toCell.z);
      if (dist < minDist || dist > maxDist) continue;
      toCell.y = 0;
      toCell.normalize();
      if (player.forward.dot(toCell) < 0.25) continue;

      const cellEye = new THREE.Vector3(wp.x, wp.y + 1.5, wp.z);
      if (this.level.hasLineOfSight(playerEye, cellEye)) continue;

      const hasWallNeighbor =
        this.level.isWallCell(c.gx + 1, c.gz, cf) ||
        this.level.isWallCell(c.gx - 1, c.gz, cf) ||
        this.level.isWallCell(c.gx, c.gz + 1, cf) ||
        this.level.isWallCell(c.gx, c.gz - 1, cf);
      if (hasWallNeighbor) {
        candidates.push(wp);
      }
    }
    if (candidates.length === 0) return null;
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  private startScare(
    type: ScareEventType,
    player: PlayerSnapshot,
    flashlight: FlashlightSystem
  ): boolean {
    switch (type) {
      // ENCOUNTER A — Distant corridor charge (stands still far away -> sudden ultra-fast continuous charge)
      case 'CORRIDOR_CHARGE': {
        const pos =
          this.findVisibleWalkableAhead(player, 10, 22, true) ??
          this.findVisibleWalkableAhead(player, 7.5, 22, false);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'IDLE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 4.5,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        this.audio.playAppearanceCue('still');
        return true;
      }

      // ENCOUNTER B — Disappearing corridor figure (flicker -> complete blackout -> vanishes -> waits around corner)
      case 'DISAPPEARING_FIGURE': {
        const pos = this.findVisibleWalkableAhead(player, 8, 17, true);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'IDLE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 2.1,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        flashlight.triggerEventFlicker(1.1, 0.85);
        this.audio.playAppearanceCue('still');
        return true;
      }

      // ENCOUNTER C — The head turn (looking away -> slow head turn + unnatural tilt + widening open mouth -> fast charge)
      case 'THE_HEAD_TURN': {
        const pos =
          this.findVisibleWalkableAhead(player, 8.5, 18, true) ??
          this.findVisibleWalkableAhead(player, 6.8, 18, false);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'STARE');
        const yawToPlayer = Math.atan2(
          player.position.x - pos.x,
          player.position.z - pos.z
        );
        const awayYaw = yawToPlayer + Math.PI * 0.72;
        this.ai.yaw = awayYaw;
        this.ai.manualStareNeckControl = true;
        this.ai.animator.setStareTargetAngle(0, 0);
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 5.2,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: awayYaw,
        };
        this.audio.playAppearanceCue('headturn');
        return true;
      }

      // ENCOUNTER D — Corner appearance (hidden around corner until player turns -> disappears on flicker/blackout)
      case 'CORNER_APPEARANCE': {
        const pos = this.findBlindCornerAhead(player, 5.5, 13.5);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'IDLE');
        if (Math.random() < 0.45) this.audio.playCreakingDoor();
        this.activeScare = {
          type: 'CORNER_APPEARANCE',
          elapsed: 0,
          duration: 8.0,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        return true;
      }

      // Lethal corner ambush: waits around a blind corner, then charges straight into a full jumpscare once spotted
      case 'CORNER_AMBUSH': {
        const pos =
          this.findBlindCornerAhead(player, 4.8, 12.2) ??
          this.findPeekerSpot(player);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'HEAD_TILT');
        if (Math.random() < 0.35) this.audio.playCreakingDoor();
        this.activeScare = {
          type: 'CORNER_AMBUSH',
          elapsed: 0,
          duration: 7.5,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        return true;
      }

      // Non-lethal corner ambush: jumps out fast from a blind corner right at the player, then vanishes into localized darkness
      case 'CORNER_AMBUSH_FEINT': {
        const pos =
          this.findBlindCornerAhead(player, 4.4, 11.6) ??
          this.findPeekerSpot(player);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'HEAD_TILT');
        if (Math.random() < 0.4) this.audio.playCreakingDoor();
        this.activeScare = {
          type: 'CORNER_AMBUSH_FEINT',
          elapsed: 0,
          duration: 7.5,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        return true;
      }

      case 'CORNER_CROUCH': {
        const pos =
          this.findBlindCornerAhead(player, 5.5, 12.5) ??
          this.findPeekerSpot(player);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'SNEAK');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 5.8,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        return true;
      }

      case 'DISTANT_SILHOUETTE': {
        const pos = this.findVisibleWalkableAhead(player, 11, 21, true);
        if (!pos) return false;
        const outcome = this.dynamicDirector.chooseDistantSightingOutcome(
          this.stressSystem.getSnapshot(),
          this.level.definition.id
        );
        this.spawnScripted(pos, player.position, 'IDLE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: outcome === 'run_at_player' ? 4.4 : 3.2,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
          sightingOutcome: outcome,
        };
        this.audio.playAppearanceCue('still');
        return true;
      }

      case 'DISTANT_OBSERVATION': {
        const pos = this.findVisibleWalkableAhead(player, 9, 18, false);
        if (!pos) return false;
        const outcome = this.dynamicDirector.chooseDistantSightingOutcome(
          this.stressSystem.getSnapshot(),
          this.level.definition.id
        );
        this.spawnScripted(pos, player.position, 'DANCE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 3.8,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
          sightingOutcome: outcome,
        };
        this.audio.playObserveCue();
        return true;
      }

      case 'UNEXPECTED_CROSSING':
      case 'QUICK_CROSSING': {
        const pair = this.findCrossingPair(player);
        if (!pair) return false;
        this.spawnScripted(pair.start, pair.end, 'ALIEN_RUN');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 1.15,
          startPos: pair.start,
          endPos: pair.end,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        this.audio.playAppearanceCue('corner');
        return true;
      }

      // ENCOUNTER D — The head nod (stands down corridor -> unnatural head nod -> brief pause -> sudden fast rush)
      case 'THE_HEAD_NOD': {
        const pos =
          this.findVisibleWalkableAhead(player, 8.0, 17, true) ??
          this.findVisibleWalkableAhead(player, 6.5, 17, false);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'STARE');
        this.ai.manualStareNeckControl = true;
        this.ai.animator.setStareTargetAngle(0, 0);
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 5.0,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        this.audio.playAppearanceCue('still');
        return true;
      }

      // ENCOUNTER E — The observer (stands still -> slow unnatural head turn & tilt -> chase, corner, charge, or vanish)
      case 'THE_OBSERVER': {
        const pos = this.findVisibleWalkableAhead(player, 10, 20, false);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'STARE');
        const yawToPlayer = Math.atan2(
          player.position.x - pos.x,
          player.position.z - pos.z
        );
        const sideSign = Math.random() < 0.5 ? 1 : -1;
        const awayYaw = yawToPlayer + sideSign * 0.72;
        this.ai.yaw = awayYaw;
        this.ai.manualStareNeckControl = true;
        this.ai.animator.setStareTargetAngle(0, 0);
        const outcome = this.dynamicDirector.chooseObserverOutcome(
          this.stressSystem.getSnapshot(),
          this.level.definition.id
        );
        this.activeScare = {
          type,
          elapsed: 0,
          duration: outcome === 'charge' ? 5.2 : 4.0,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: awayYaw,
          observerOutcome: outcome,
        };
        this.audio.playObserveCue();
        return true;
      }

      case 'THE_PEEKER': {
        const pos = this.findPeekerSpot(player);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'HEAD_TILT');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 2.8,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        this.audio.playAppearanceCue('corner');
        return true;
      }

      // Variation A — Distant peeker: peeks head/face out from behind a distant wall edge, then retracts
      case 'PEEKER_DISTANT': {
        const edge = this.findCornerEdgeSpot(player, 10.5, 19.0);
        if (!edge) return false;
        this.spawnScripted(edge.pos, player.position, 'STARE');
        this.ai.animator.setCustomPeekLean(edge.leanSign * 0.08);
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 3.6,
          startPos: edge.pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
          peekLeanSign: edge.leanSign,
        };
        this.audio.playAppearanceCue('corner');
        return true;
      }

      // Variation B — The missing observer: watches from corridor -> vanishes on look-away -> peeks close around next corner
      case 'PEEKER_MISSING_OBSERVER': {
        const pos = this.findVisibleWalkableAhead(player, 10.0, 19.0, false);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'STARE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 4.0,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
          pendingFollowUp: 'peek_close',
        };
        this.audio.playObserveCue();
        return true;
      }

      // Variation C — Corner charge: peeks around wall edge, holds briefly, then rushes out (can be lethal!)
      case 'PEEKER_CORNER_CHARGE': {
        const edge = this.findCornerEdgeSpot(player, 6.0, 12.5);
        if (!edge) return false;
        this.spawnScripted(edge.pos, player.position, 'HEAD_TILT');
        this.ai.animator.setCustomPeekLean(edge.leanSign * 0.44);
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 4.8,
          startPos: edge.pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
          peekLeanSign: edge.leanSign,
        };
        this.audio.playAppearanceCue('corner');
        return true;
      }

      // Variation D — False disappearance: corner figure vanishes under light flicker -> waiting around nearby corner
      case 'PEEKER_FALSE_DISAPPEAR': {
        const edge = this.findCornerEdgeSpot(player, 6.5, 13.0);
        if (!edge) return false;
        this.spawnScripted(edge.pos, player.position, 'HEAD_TILT');
        this.ai.animator.setCustomPeekLean(edge.leanSign * 0.42);
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 2.3,
          startPos: edge.pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
          peekLeanSign: edge.leanSign,
          pendingFollowUp: 'corner_ambush',
        };
        flashlight.triggerEventFlicker(1.1, 0.8);
        this.audio.playAppearanceCue('corner');
        return true;
      }

      case 'BEHIND_YOU': {
        const pos = this.findBehindPlayerSpot(player, 4.2, 8.0);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'STARE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 4.6,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        this.audio.playAppearanceCue('headturn');
        flashlight.triggerEventFlicker(0.65, 0.55);
        return true;
      }

      case 'THE_FLICKER': {
        return this.startScare('DISAPPEARING_FIGURE', player, flashlight);
      }

      case 'FALSE_SAFE_ROOM': {
        const pos = this.findVisibleWalkableAhead(player, 5.0, 9.5, false);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'DANCE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 3.1,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        flashlight.triggerEventFlicker(1.1, 0.75);
        this.audio.playAppearanceCue('still');
        return true;
      }

      // Non-lethal close scare: rushes close to camera, flashes wide mouth, and disappears
      case 'SUDDEN_CLOSE': {
        const pos = this.findVisibleWalkableAhead(player, 4.8, 8.2, true);
        if (!pos) return false;
        this.audio.playPreJumpscareCue();
        this.spawnScripted(pos, player.position, 'ALIEN_RUN');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 1.55,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        flashlight.triggerEventFlicker(1.1, 0.85);
        return true;
      }

      case 'CHASE_INITIATION': {
        const pos = this.findVisibleWalkableAhead(player, 8.5, 16.5, false);
        if (!pos) return false;
        const style = this.dynamicDirector.chooseChaseStyle(
          this.stressSystem.getSnapshot(),
          this.level.definition.id
        );
        this.ai.isScriptedOverride = false;
        this.ai.manualStareNeckControl = false;
        this.ai.position.copy(pos);
        this.ai.model.rig.root.visible = true;
        this.ai.model.setOpacity(1);
        this.ai.animator.resetDisappear();
        this.ai.lastKnownPlayerPos = player.position.clone();
        this.ai.startChase(style, player.position);
        flashlight.triggerEventFlicker(0.85, 0.75);
        this.graceTimer = 6.5;
        return true;
      }
    }
  }

  private spawnScripted(
    pos: THREE.Vector3,
    lookAt: THREE.Vector3,
    anim: EntityAnimState
  ): void {
    this.ai.isScriptedOverride = true;
    this.ai.manualStareNeckControl = false;
    this.ai.position.copy(pos);
    this.ai.model.rig.root.position.copy(pos);
    this.ai.model.rig.root.visible = true;
    this.ai.model.setOpacity(1);
    this.ai.animator.resetDisappear();
    this.ai.yaw = Math.atan2(lookAt.x - pos.x, lookAt.z - pos.z);
    this.ai.animator.setState(anim);
  }

  private cleanupScareState(): void {
    this.activeScare = null;
    this.ai.isScriptedOverride = false;
    this.ai.manualStareNeckControl = false;
    this.ai.animator.setCustomHeadTilt(null);
    this.ai.animator.setCustomHeadPitch(null);
    this.ai.animator.setCustomJaw(null);
    this.ai.animator.setCustomPeekLean(null);
    const gY = this.level.getGroundHeight(
      this.ai.position.x,
      this.ai.position.z,
      this.ai.position.y
    );
    this.ai.position.y = gY;
    this.ai.model.rig.root.position.y = gY;
    this.ai.model.rig.root.visible = true;
    this.ai.animator.resetDisappear();
  }

  private vanishUnderDarkness(blackoutMs = 880, lightDuration = 1.1): void {
    const voidSec = Math.max(0.75, blackoutMs / 1000);
    this.level.triggerLocalLightFailure(this.ai.position, Math.max(lightDuration, voidSec + 0.15));
    this.ai.model.triggerLocalBlackout(voidSec, true);
    this.audio.playBlackoutCut();
    if (this.activeScare) {
      this.activeScare.duration = Math.max(
        this.activeScare.duration,
        this.activeScare.elapsed + voidSec + 0.04
      );
    }
  }

  private updateActiveScare(
    dt: number,
    player: PlayerSnapshot,
    flashlight: FlashlightSystem,
    camera: THREE.PerspectiveCamera
  ): { flickerBoost: number; directJumpscare: boolean } {
    const scare = this.activeScare!;
    scare.elapsed += dt;
    let flickerBoost = 0;
    let directJumpscare = false;

    const distToPlayer = this.ai.position.distanceTo(player.position);
    const toEntity = new THREE.Vector3()
      .subVectors(this.ai.position, player.position)
      .normalize();
    const dotToEntity = player.forward.dot(toEntity);
    const playerLooking = dotToEntity > 0.72;
    const playerEye = new THREE.Vector3(player.position.x, player.position.y, player.position.z);
    const entityEye = new THREE.Vector3(
      this.ai.position.x,
      this.ai.position.y + 1.75,
      this.ai.position.z
    );
    const hasLOS = this.level.hasLineOfSight(playerEye, entityEye);

    if (hasLOS && playerLooking && this.ai.model.rig.root.visible) {
      scare.playerSawEntity = true;
      scare.lookAwayTimer = 0;
    }

    const isLethalChargeScare =
      scare.type === 'CORRIDOR_CHARGE' ||
      scare.type === 'THE_HEAD_TURN' ||
      scare.type === 'THE_HEAD_NOD' ||
      scare.type === 'CORNER_AMBUSH' ||
      scare.type === 'PEEKER_CORNER_CHARGE' ||
      (scare.type === 'THE_OBSERVER' && scare.observerOutcome === 'charge') ||
      ((scare.type === 'DISTANT_SILHOUETTE' || scare.type === 'DISTANT_OBSERVATION') &&
        scare.sightingOutcome === 'run_at_player');

    if (
      isLethalChargeScare &&
      !scare.isScriptedTest &&
      scare.playerSawEntity &&
      !playerLooking &&
      dotToEntity < 0.08 &&
      player.isMoving &&
      distToPlayer > 2.6
    ) {
      scare.lookAwayTimer = (scare.lookAwayTimer ?? 0) + dt;
      if (scare.lookAwayTimer >= 0.42 && !scare.lookAwayResolved) {
        scare.lookAwayResolved = true;
        const lvl = this.level.definition.id;
        const hitCap = this.dynamicDirector.hasReachedLevelDeathTarget(lvl);
        const surviveChance = hitCap
          ? 1.0
          : Math.max(0.38, 0.72 - (Math.max(1, lvl) - 1) * 0.08);
        if (Math.random() < surviveChance) {
          this.ai.pendingCornerAmbush = false;
          this.vanishUnderDarkness(420, 1.05);
          if (this.activeRecord) {
            this.activeRecord.playerEscaped = true;
          }
          this.graceTimer = Math.max(this.graceTimer, 7.5);
          this.endActiveScare(player, false);
          return { flickerBoost: 0.45, directJumpscare: false };
        }
      }
    }

    switch (scare.type) {
      case 'CORRIDOR_CHARGE': {
        if (scare.elapsed < 1.35) {
          // Stands completely still in the distance before charging
          this.ai.yaw = Math.atan2(
            camera.position.x - this.ai.position.x,
            camera.position.z - this.ai.position.z
          );
          this.ai.animator.setState('STARE');
        } else {
          if (!scare.triggeredCharge) {
            scare.triggeredCharge = true;
            this.audio.playChargeRush();
            flashlight.triggerEventFlicker(1.1, 0.7);
          }
          this.ai.animator.setState('CHASE');
          // ~10x faster continuous blitz directly into jumpscare distance without overshooting
          const remaining = this.ai.chargeStepToward(player.position, 52, dt, 1.85);
          if (remaining <= 1.92) {
            directJumpscare = true;
            scare.elapsed = scare.duration;
          }
        }
        break;
      }

      case 'DISAPPEARING_FIGURE': {
        flickerBoost = scare.elapsed < 0.9 ? 0.95 : 0;
        if (scare.elapsed >= 0.55 && !scare.triggeredLightOut) {
          scare.triggeredLightOut = true;
          this.level.triggerLocalLightFailure(this.ai.position, 1.35);
          flashlight.triggerEventFlicker(0.95, 0.85);
        }
        if (scare.elapsed >= 0.92 && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          scare.triggeredPeak = true;
          // Localized pitch darkness swallows ONLY the monster's spot, leaving player's view clear
          this.vanishUnderDarkness(950, 1.35);
          this.ai.pendingCornerAmbush = true;
        }
        break;
      }

      case 'THE_HEAD_TURN': {
        if (scare.elapsed < 2.2) {
          const p = Math.min(1, scare.elapsed / 1.4);
          const yawToPlayer = Math.atan2(
            player.position.x - this.ai.position.x,
            player.position.z - this.ai.position.z
          );
          let relDiff = ((yawToPlayer - scare.initialBodyYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (relDiff < -Math.PI) relDiff += Math.PI * 2;
          // Smoothly rotate head only toward player, tilt unnaturally, and widen mouth
          const ease = 1 - Math.pow(1 - p, 2);
          this.ai.animator.setStareTargetAngle(relDiff * ease, 0);
          this.ai.animator.setCustomHeadTilt(-0.36 * ease);
          this.ai.animator.setCustomJaw(
            THREE.MathUtils.lerp(0.05, 0.88, Math.max(0, (scare.elapsed - 0.55) / 1.25))
          );
          this.ai.animator.setState('STARE');
        } else {
          if (!scare.triggeredCharge) {
            scare.triggeredCharge = true;
            this.ai.manualStareNeckControl = false;
            this.ai.animator.setCustomHeadTilt(null);
            this.ai.animator.setCustomJaw(null);
            this.audio.playChargeRush();
            flashlight.triggerEventFlicker(1.0, 0.75);
          }
          this.ai.animator.setState('CHASE');
          const remaining = this.ai.chargeStepToward(player.position, 52, dt, 1.85);
          if (remaining <= 1.92) {
            directJumpscare = true;
            scare.elapsed = scare.duration;
          }
        }
        break;
      }

      case 'CORNER_APPEARANCE': {
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        if (!scare.triggeredPeak && hasLOS && playerLooking && distToPlayer < 8.5) {
          scare.triggeredPeak = true;
          scare.elapsed = Math.max(scare.elapsed, scare.duration - 1.55);
          this.ai.animator.setState('HEAD_TILT');
          this.audio.playAppearanceCue('corner');
          flashlight.triggerEventFlicker(0.95, 0.85);
        } else if (scare.triggeredPeak && scare.elapsed > scare.duration - 0.55 && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(360, 1.05);
        }
        break;
      }

      case 'CORNER_AMBUSH': {
        if (!scare.triggeredPeak) {
          this.ai.yaw = Math.atan2(
            camera.position.x - this.ai.position.x,
            camera.position.z - this.ai.position.z
          );
          this.ai.animator.setState('HEAD_TILT');
          if ((hasLOS && playerLooking && distToPlayer < 10.0) || (hasLOS && distToPlayer < 5.5)) {
            scare.triggeredPeak = true;
            scare.peakElapsed = 0;
            scare.elapsed = Math.min(scare.elapsed, scare.duration - 3.2);
            this.audio.playPreJumpscareCue();
            this.ai.animator.setState('STARE');
          }
        } else {
          scare.peakElapsed = (scare.peakElapsed ?? 0) + dt;
          if (scare.peakElapsed < 0.52) {
            this.ai.yaw = Math.atan2(
              camera.position.x - this.ai.position.x,
              camera.position.z - this.ai.position.z
            );
            this.ai.animator.setState('STARE');
            this.ai.animator.setCustomJaw(THREE.MathUtils.lerp(0.12, 0.72, scare.peakElapsed / 0.52));
          } else {
            if (!scare.triggeredCharge) {
              scare.triggeredCharge = true;
              this.ai.animator.setCustomJaw(null);
              this.audio.playChargeRush();
              flashlight.triggerEventFlicker(1.1, 0.8);
            }
            this.ai.animator.setState('CHASE');
            if (hasLOS || distToPlayer < 6.5) {
              const remaining = this.ai.chargeStepToward(player.position, 42, dt, 1.85);
              if (remaining <= 1.92) {
                directJumpscare = true;
                scare.elapsed = scare.duration;
              }
            } else {
              this.handoffToAIChase(player, flashlight, 'DIRECT_CHARGE');
              return { flickerBoost: 0.75, directJumpscare: false };
            }
          }
        }
        break;
      }

      case 'CORNER_AMBUSH_FEINT': {
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        if (!scare.triggeredPeak) {
          this.ai.animator.setState('HEAD_TILT');
          if ((hasLOS && playerLooking && distToPlayer < 9.5) || (hasLOS && distToPlayer < 5.5)) {
            scare.triggeredPeak = true;
            scare.duration = scare.elapsed + 2.2;
            this.audio.playChargeRush();
            flashlight.triggerEventFlicker(0.95, 0.85);
          }
        } else if (!scare.triggeredCharge) {
          flickerBoost = 0.85;
          this.ai.animator.setState('ALIEN_RUN');
          const remaining = this.ai.chargeStepToward(player.position, 32, dt, 2.05);
          if (remaining <= 2.38 || scare.elapsed >= scare.duration - 0.5) {
            scare.triggeredCharge = true;
            this.audio.playScareSting(true);
            this.hud.triggerScareFlash(190);
            this.ai.animator.setState('JUMPSCARE');
            scare.duration = scare.elapsed + 0.34;
          }
        } else {
          flickerBoost = 0.9;
          this.ai.animator.setState('JUMPSCARE');
          if (scare.elapsed >= scare.duration - 0.08 && !scare.triggeredBlackout) {
            scare.triggeredBlackout = true;
            this.vanishUnderDarkness(880, 1.05);
          }
        }
        break;
      }

      case 'CORNER_CROUCH': {
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        if (!scare.triggeredPeak && hasLOS && playerLooking && distToPlayer < 7.5) {
          scare.triggeredPeak = true;
          scare.elapsed = Math.max(scare.elapsed, scare.duration - 1.4);
          this.audio.playAppearanceCue('corner');
          this.ai.animator.setState('STARE');
          flashlight.triggerEventFlicker(0.8, 0.8);
        } else if (
          ((scare.triggeredPeak && scare.elapsed > scare.duration - 0.5) || distToPlayer < 3.2) &&
          !scare.triggeredBlackout
        ) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(360, 1.0);
        }
        break;
      }

      case 'UNEXPECTED_CROSSING':
      case 'QUICK_CROSSING': {
        if (scare.endPos) {
          this.ai.animator.setMovementSpeed(6.8);
          this.ai.animator.setState('ALIEN_RUN');
          const t = Math.min(1, scare.elapsed / 0.9);
          this.ai.position.lerpVectors(scare.startPos, scare.endPos, t);
          this.ai.position.y = scare.startPos.y;
          if (t >= 0.96 || !hasLOS) {
            this.ai.model.rig.root.visible = false;
          }
        }
        break;
      }

      case 'THE_HEAD_NOD': {
        if (scare.elapsed < 1.95) {
          this.ai.updateNeckStareAngle(player.position);
          this.ai.animator.setState('STARE');
          if (scare.elapsed >= 0.85 && scare.elapsed < 1.48) {
            if (!scare.triggeredPeak) {
              scare.triggeredPeak = true;
              this.audio.playStareSound();
            }
            const nodT = (scare.elapsed - 0.85) / 0.63;
            this.ai.animator.setCustomHeadPitch(Math.sin(nodT * Math.PI) * 0.48);
            this.ai.animator.setCustomJaw(0.24);
          } else {
            this.ai.animator.setCustomHeadPitch(0);
            this.ai.animator.setCustomJaw(scare.elapsed >= 1.48 ? 0.38 : 0.05);
          }
        } else {
          if (!scare.triggeredCharge) {
            scare.triggeredCharge = true;
            this.ai.manualStareNeckControl = false;
            this.ai.animator.setCustomHeadPitch(null);
            this.ai.animator.setCustomJaw(null);
            this.audio.playChargeRush();
            flashlight.triggerEventFlicker(1.1, 0.78);
          }
          this.ai.animator.setState('CHASE');
          const remaining = this.ai.chargeStepToward(player.position, 54, dt, 1.85);
          if (remaining <= 1.92) {
            directJumpscare = true;
            scare.elapsed = scare.duration;
          }
        }
        break;
      }

      case 'THE_OBSERVER': {
        const outcome = scare.observerOutcome ?? 'chase';
        if (scare.elapsed < 2.2) {
          const p = Math.min(1, scare.elapsed / 1.45);
          const yawToPlayer = Math.atan2(
            player.position.x - this.ai.position.x,
            player.position.z - this.ai.position.z
          );
          let relDiff =
            ((yawToPlayer - scare.initialBodyYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (relDiff < -Math.PI) relDiff += Math.PI * 2;
          const ease = 1 - Math.pow(1 - p, 2);
          this.ai.animator.setStareTargetAngle(relDiff * ease, 0);
          this.ai.animator.setCustomHeadTilt(-0.34 * ease);
          this.ai.animator.setCustomJaw(
            (outcome === 'charge' || outcome === 'chase') && scare.elapsed > 1.55 ? 0.52 : 0.08
          );
          this.ai.animator.setState('STARE');
        } else if (outcome === 'chase') {
          const style = this.dynamicDirector.chooseChaseStyle(
            this.stressSystem.getSnapshot(),
            this.level.definition.id
          );
          this.handoffToAIChase(player, flashlight, style);
          return { flickerBoost: 0.7, directJumpscare: false };
        } else if (outcome === 'charge') {
          if (!scare.triggeredCharge) {
            scare.triggeredCharge = true;
            this.ai.manualStareNeckControl = false;
            this.ai.animator.setCustomHeadTilt(null);
            this.ai.animator.setCustomJaw(null);
            this.audio.playChargeRush();
            flashlight.triggerEventFlicker(1.1, 0.72);
          }
          this.ai.animator.setState('CHASE');
          const remaining = this.ai.chargeStepToward(player.position, 50, dt, 1.85);
          if (remaining <= 1.92) {
            directJumpscare = true;
            scare.elapsed = scare.duration;
          }
        } else {
          if (!scare.triggeredBlackout) {
            scare.triggeredBlackout = true;
            this.vanishUnderDarkness(340, 1.1);
            if (outcome === 'corner') {
              this.ai.pendingCornerAmbush = true;
            }
          }
        }
        break;
      }

      case 'THE_PEEKER': {
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        if (((playerLooking && scare.elapsed > 0.9) || distToPlayer < 3.6) && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(320, 0.95);
        }
        break;
      }

      case 'PEEKER_DISTANT': {
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        this.ai.updateNeckStareAngle(player.position);
        const sign = scare.peekLeanSign ?? 1;
        let lean = 0.56;
        if (scare.elapsed < 1.05) {
          lean = THREE.MathUtils.lerp(0.06, 0.56, scare.elapsed / 1.05);
        } else if (scare.elapsed > 2.45) {
          lean = THREE.MathUtils.lerp(0.56, 0.0, Math.min(1, (scare.elapsed - 2.45) / 0.95));
        }
        this.ai.animator.setCustomPeekLean(sign * lean);
        this.ai.animator.setState('STARE');
        if (scare.elapsed >= scare.duration - 0.15 && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.ai.model.rig.root.visible = false;
        }
        break;
      }

      case 'PEEKER_MISSING_OBSERVER': {
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        this.ai.updateNeckStareAngle(player.position);
        this.ai.animator.setState('STARE');
        if (playerLooking && hasLOS && scare.elapsed > 0.3) {
          scare.triggeredPeak = true;
        }
        const lookedAwayAfterSeeing = scare.triggeredPeak && !playerLooking && scare.elapsed > 0.85;
        if ((lookedAwayAfterSeeing || scare.elapsed > 2.8) && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(260, 0.9);
          this.pendingCloseCornerPeek = true;
          this.closeCornerPeekDelay = 1.6;
          scare.elapsed = Math.max(scare.elapsed, scare.duration - 0.1);
        }
        break;
      }

      case 'PEEKER_CORNER_CHARGE': {
        const sign = scare.peekLeanSign ?? 1;
        if (!scare.triggeredPeak) {
          this.ai.yaw = Math.atan2(
            camera.position.x - this.ai.position.x,
            camera.position.z - this.ai.position.z
          );
          this.ai.animator.setCustomPeekLean(sign * 0.46);
          this.ai.animator.setState('HEAD_TILT');
          if ((playerLooking && hasLOS && scare.elapsed > 0.45) || scare.elapsed > 1.35 || distToPlayer < 5.0) {
            scare.triggeredPeak = true;
            this.ai.animator.setCustomPeekLean(null);
            this.audio.playPreJumpscareCue();
          }
        } else {
          if (!scare.triggeredCharge) {
            scare.triggeredCharge = true;
            this.ai.animator.setCustomPeekLean(null);
            this.audio.playChargeRush();
            flashlight.triggerEventFlicker(1.0, 0.78);
          }
          this.ai.animator.setState('CHASE');
          if (hasLOS || distToPlayer < 6.8) {
            const remaining = this.ai.chargeStepToward(player.position, 50, dt, 1.85);
            if (remaining <= 1.92) {
              directJumpscare = true;
              scare.elapsed = scare.duration;
            }
          } else {
            // Player ducked around a corner in time -> continue as real corridor chase!
            this.handoffToAIChase(player, flashlight, 'LONG_CORRIDOR_HUNT');
            return { flickerBoost: 0.7, directJumpscare: false };
          }
        }
        break;
      }

      case 'PEEKER_FALSE_DISAPPEAR': {
        flickerBoost = scare.elapsed < 1.35 ? 0.9 : 0;
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        const sign = scare.peekLeanSign ?? 1;
        this.ai.animator.setCustomPeekLean(sign * 0.42);
        this.ai.animator.setState('HEAD_TILT');
        if (scare.elapsed >= 0.75 && !scare.triggeredLightOut) {
          scare.triggeredLightOut = true;
          this.level.triggerLocalLightFailure(this.ai.position, 1.25);
          flashlight.triggerEventFlicker(0.95, 0.85);
        }
        if (scare.elapsed >= 1.3 && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(380, 1.15);
          this.ai.pendingCornerAmbush = true;
          scare.elapsed = Math.max(scare.elapsed, scare.duration - 0.12);
        }
        break;
      }

      case 'DISTANT_SILHOUETTE':
      case 'DISTANT_OBSERVATION': {
        const outcome = scare.sightingOutcome ?? 'observe_then_chase';
        if (
          scare.type === 'DISTANT_OBSERVATION' &&
          !scare.triggeredPeak &&
          playerLooking &&
          hasLOS &&
          scare.elapsed > 0.65
        ) {
          scare.triggeredPeak = true;
          this.ai.animator.setState('STARE', true);
          this.audio.playStareSound();
        }
        if (this.ai.animator.getState() === 'STARE') {
          this.ai.updateNeckStareAngle(player.position);
        }

        if (scare.elapsed >= 1.05) {
          if (outcome === 'observe_then_chase') {
            const style = this.dynamicDirector.chooseChaseStyle(
              this.stressSystem.getSnapshot(),
              this.level.definition.id
            );
            this.handoffToAIChase(player, flashlight, style);
            return { flickerBoost: 0.65, directJumpscare: false };
          }
          if (outcome === 'slow_stalk_approach') {
            this.handoffToAIStalk(player);
            return { flickerBoost: 0.35, directJumpscare: false };
          }
          if (outcome === 'run_at_player') {
            if (!scare.triggeredCharge) {
              scare.triggeredCharge = true;
              this.audio.playChargeRush();
              flashlight.triggerEventFlicker(1.0, 0.72);
            }
            this.ai.animator.setState('CHASE');
            const remaining = this.ai.chargeStepToward(player.position, 52, dt, 1.85);
            if (remaining <= 1.92) {
              directJumpscare = true;
              scare.elapsed = scare.duration;
            } else if (!hasLOS && scare.elapsed > 2.2) {
              this.handoffToAIChase(player, flashlight, 'LONG_CORRIDOR_HUNT');
              return { flickerBoost: 0.5, directJumpscare: false };
            }
            break;
          }
          if (outcome === 'run_around_corner') {
            if (!scare.triggeredCharge) {
              scare.triggeredCharge = true;
              this.ai.animator.setMovementSpeed(6.5);
              this.ai.animator.setState('ALIEN_RUN');
              const side = new THREE.Vector3(-player.forward.z, 0, player.forward.x);
              scare.endPos = this.ai.position
                .clone()
                .addScaledVector(side, (Math.random() < 0.5 ? 1 : -1) * 4.5);
              this.level.resolveCircleCollision(scare.endPos, 0.4);
            }
            if (scare.endPos) {
              this.ai.position.lerp(scare.endPos, Math.min(1, dt * 4.5));
              this.ai.yaw = Math.atan2(
                scare.endPos.x - this.ai.position.x,
                scare.endPos.z - this.ai.position.z
              );
            }
            if (scare.elapsed > scare.duration - 0.35 && !scare.triggeredBlackout) {
              scare.triggeredBlackout = true;
              this.vanishUnderDarkness(260, 0.9);
              this.ai.pendingCornerAmbush = true;
            }
            break;
          }
          if (!scare.triggeredBlackout) {
            scare.triggeredBlackout = true;
            this.vanishUnderDarkness(320, 1.0);
            if (outcome === 'peek_another_corridor') {
              this.pendingCloseCornerPeek = true;
              this.closeCornerPeekDelay = 1.4;
            } else {
              this.ai.pendingCornerAmbush = true;
            }
          }
        }
        break;
      }

      case 'BEHIND_YOU': {
        // Stands motionless behind the player briefly, then vanishes ONCE the moment they turn around to look
        this.ai.yaw = Math.atan2(
          player.position.x - this.ai.position.x,
          player.position.z - this.ai.position.z
        );
        this.ai.animator.setState('STARE');
        this.ai.updateNeckStareAngle(player.position);
        const turnedAround = hasLOS && player.forward.dot(toEntity) > 0.42;
        if (!scare.triggeredPeak && turnedAround && scare.elapsed > 0.2) {
          scare.triggeredPeak = true;
          scare.triggeredBlackout = true;
          flashlight.triggerEventFlicker(0.55, 0.85);
          this.audio.playScareSting(false);
          this.hud.triggerScareFlash(140);
          this.vanishUnderDarkness(820, 0.95);
        } else if (scare.elapsed > scare.duration - 0.4 && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(820, 0.9);
        }
        break;
      }

      case 'FALSE_SAFE_ROOM': {
        flickerBoost = 0.55;
        if ((distToPlayer < 3.2 || scare.elapsed > scare.duration - 0.5) && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(360, 1.0);
        }
        break;
      }

      case 'SUDDEN_CLOSE': {
        // Non-lethal close-up camera scare: sprints right into camera view, flashes wide mouth, then vanishes
        flickerBoost = 0.85;
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        if (distToPlayer > 2.55 && !scare.triggeredPeak) {
          this.ai.animator.setState('ALIEN_RUN');
          this.ai.chargeStepToward(player.position, 26, dt, 2.35);
        } else {
          if (!scare.triggeredPeak) {
            scare.triggeredPeak = true;
            this.audio.playScareSting(true);
            this.hud.triggerScareFlash(230);
          }
          this.ai.animator.setState('JUMPSCARE');
        }
        if (scare.elapsed > scare.duration - 0.35 && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(280, 0.95);
        }
        break;
      }
    }

    if (
      directJumpscare &&
      !scare.isScriptedTest &&
      this.dynamicDirector.hasReachedLevelDeathTarget(this.level.definition.id)
    ) {
      directJumpscare = false;
      this.audio.playScareSting(true);
      this.hud.triggerScareFlash(230);
      this.vanishUnderDarkness(320, 0.95);
      this.dynamicDirector.recordNonLethalJumpscare();
      this.graceTimer = 9.0;
    }

    if (scare.elapsed >= scare.duration && !directJumpscare) {
      this.endActiveScare(player, scare.type === 'BEHIND_YOU');
    }

    return { flickerBoost, directJumpscare };
  }

  private handoffToAIChase(
    player: PlayerSnapshot,
    flashlight: FlashlightSystem,
    style: ChaseStyle
  ): void {
    if (this.activeRecord) {
      this.activeRecord.becameChase = true;
      this.activeRecord.chaseStyle = style;
      this.activeRecord = null;
    }
    this.cleanupScareState();
    this.ai.lastKnownPlayerPos = player.position.clone();
    this.ai.startChase(style, player.position);
    flashlight.triggerEventFlicker(0.75, 0.65);
    this.scareCooldown = Math.max(8, this.level.definition.tuning.minScareCooldown * 0.75);
    this.graceTimer = 6.0;
  }

  private handoffToAIStalk(player: PlayerSnapshot): void {
    this.activeRecord = null;
    this.cleanupScareState();
    this.ai.lastKnownPlayerPos = player.position.clone();
    this.ai.setState('STALK');
    this.scareCooldown = Math.max(8, this.level.definition.tuning.minScareCooldown * 0.75);
    this.graceTimer = 5.0;
  }

  private endActiveScare(player: PlayerSnapshot, wasBehindYou = false): void {
    if (this.activeRecord) {
      if (this.activeRecord.becameChase && !this.activeRecord.jumpscareOccurred) {
        this.activeRecord.playerEscaped = true;
      }
      this.activeRecord = null;
    }
    this.cleanupScareState();
    this.graceTimer = wasBehindYou ? 11.0 : 6.5;
    if (wasBehindYou) {
      this.perTypeCooldown.set('BEHIND_YOU', 60);
    }
    this.ai.relocateHiddenFromPlayer(player, wasBehindYou ? 16 : 12, false, wasBehindYou);
  }
}
