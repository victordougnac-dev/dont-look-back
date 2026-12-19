import * as THREE from 'three';
import {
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
  observerOutcome?: 'vanish' | 'corner' | 'charge';
}

export class ScareDirector {
  private ai: GreenEntityAI;
  private level: BuiltLevel;
  private audio: AudioEngine;
  private hud: HUD;

  readonly stressSystem = new PlayerStressSystem();
  readonly dynamicDirector: DynamicHorrorDirector;

  pacing: HorrorPacingState = 'EXPLORATION';
  private pacingTimer = 10;
  private scareCooldown: number;
  private perTypeCooldown = new Map<ScareEventType, number>();
  private activeScare: ActiveScare | null = null;
  private activeRecord: EncounterRecord | null = null;
  private graceTimer = 10.0; // Generous breathing room on sector entry
  private lastDarknessState = false;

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
      Math.max(18, minScareCooldown * 0.9) +
      Math.random() * Math.max(8, (maxScareCooldown - minScareCooldown) * 0.6);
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
    const tuning = this.level.definition.tuning;
    this.lastDarknessState = this.isPlayerInDarkness(player, flashlight);
    const stress = this.stressSystem.update(dt, player, this.level, this.lastDarknessState);
    this.ai.setStressContext(stress);
    this.dynamicDirector.tick(dt);

    // Subtle stress-adapted environmental cues (never displays stress to player)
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
        ? 0.78
        : stress.level === 'Alert'
        ? 1.02
        : stress.level === 'Nervous'
        ? 1.1
        : 0.92;

    this.graceTimer = Math.max(0, this.graceTimer - dt);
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
      this.ai.pendingCornerAmbush &&
      this.ai.aiState !== 'DISAPPEAR' &&
      this.ai.aiState !== 'CHASE' &&
      this.graceTimer <= 0
    ) {
      // After Encounter B blackout or mid-chase vanish, place quietly around a corner
      this.ai.pendingCornerAmbush = false;
      if (this.startScare('CORNER_APPEARANCE', player, flashlight)) {
        this.activeRecord = this.dynamicDirector.recordEncounterStart('CORNER_APPEARANCE');
        this.scareCooldown = Math.max(22, tuning.minScareCooldown);
      }
    } else if (
      this.graceTimer <= 0 &&
      this.scareCooldown <= 0 &&
      this.ai.aiState !== 'CHASE'
    ) {
      const triggered = this.trySelectAndStartScare(player, flashlight, stress);
      if (triggered) {
        const baseMax = Math.max(10, tuning.maxScareCooldown - tuning.minScareCooldown);
        const darkCooldownScale = this.lastDarknessState ? 0.67 : 1.0;
        const calmScale = stress.level === 'Calm' ? 1.25 : 1.0;
        this.scareCooldown =
          (Math.max(20, tuning.minScareCooldown) + Math.random() * baseMax) *
          darkCooldownScale *
          calmScale;
      } else if (this.scareCooldown <= 0) {
        this.scareCooldown = this.lastDarknessState ? 3.5 : 5.0;
      }
    }

    // 2. Update AI
    const aiRes = this.ai.update(dt, player, camera.position);
    if (this.ai.isPlayerLookingAtMe && this.ai.model.rig.root.visible) {
      this.dynamicDirector.recordMonsterSighting();
      if (!this.activeScare) {
        this.stressSystem.recordScareStimulus(0.55);
      }
    }
    if (aiRes.caughtPlayer || directJumpscare) {
      this.graceTimer = 18.0;
      this.dynamicDirector.recordJumpscareOccurred();
    }

    // 3. Mix 3 Gameplay Pacing States
    this.updatePacing(dt, aiRes.distanceToPlayer);

    return {
      pacing: this.pacing,
      entityDistance: aiRes.distanceToPlayer,
      flickerBoost,
      caughtPlayer: aiRes.caughtPlayer || directJumpscare,
      directJumpscare,
    };
  }

  getAI(): GreenEntityAI {
    return this.ai;
  }

  triggerManualScare(
    type: ScareEventType,
    player: PlayerSnapshot,
    flashlight: FlashlightSystem
  ): boolean {
    if (this.activeScare) {
      this.cleanupScareState();
    }
    this.graceTimer = 0;
    this.stressSystem.recordScareStimulus(1.0);
    this.activeRecord = this.dynamicDirector.recordEncounterStart(type);
    const ok = this.startScare(type, player, flashlight);
    if (!ok) {
      // Clean fallback in Test Room so any encounter button always demonstrates immediately
      const dist =
        type === 'CORRIDOR_CHARGE' || type === 'THE_HEAD_TURN' || type === 'THE_HEAD_NOD'
          ? 8.5
          : type === 'BEHIND_YOU'
          ? -4.2
          : 6.2;
      const fallbackPos = player.position
        .clone()
        .addScaledVector(player.forward, dist);
      fallbackPos.y = 0;
      this.level.resolveCircleCollision(fallbackPos, 0.45);
      const anim: EntityAnimState =
        type === 'THE_HEAD_TURN' || type === 'THE_HEAD_NOD' || type === 'THE_OBSERVER'
          ? 'STARE'
          : type === 'SUDDEN_CLOSE'
          ? 'JUMPSCARE'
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
          duration: type === 'THE_OBSERVER' ? 4.8 : 4.6,
          startPos: fallbackPos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: awayYaw,
          observerOutcome: 'corner',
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
            type === 'CORRIDOR_CHARGE' || type === 'THE_HEAD_NOD' ? 4.5 : 3.2,
          startPos: fallbackPos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        if (type === 'DISAPPEARING_FIGURE' || type === 'THE_FLICKER') {
          flashlight.triggerEventFlicker(1.6, 0.85);
        }
        this.audio.playAppearanceCue('still');
      }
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
      this.activeRecord = this.dynamicDirector.recordEncounterStart(decision.type);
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
    for (const c of this.level.walkableCells) {
      const wp = this.level.gridToWorld(c.gx, c.gz, 0);
      const toCell = new THREE.Vector3().subVectors(wp, player.position);
      const dist = Math.hypot(toCell.x, toCell.z);
      if (dist < minDist || dist > maxDist) continue;
      toCell.y = 0;
      toCell.normalize();
      const dot = player.forward.dot(toCell);
      if (dot < (requireCenterCone ? 0.72 : 0.42)) continue;
      const eyeFrom = new THREE.Vector3(player.position.x, 1.5, player.position.z);
      const eyeTo = new THREE.Vector3(wp.x, 1.5, wp.z);
      if (this.level.hasLineOfSight(eyeFrom, eyeTo)) {
        candidates.push(wp);
      }
    }
    if (candidates.length === 0) return null;
    // Prefer farthest straight corridor view for distant charges & silhouettes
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
    for (const c of this.level.walkableCells) {
      const wp = this.level.gridToWorld(c.gx, c.gz, 0);
      const toCell = new THREE.Vector3().subVectors(wp, player.position);
      const dist = Math.hypot(toCell.x, toCell.z);
      if (dist < minDist || dist > maxDist) continue;
      toCell.y = 0;
      toCell.normalize();
      if (player.forward.dot(toCell) > -0.55) continue;
      const eyeFrom = new THREE.Vector3(player.position.x, 1.5, player.position.z);
      const eyeTo = new THREE.Vector3(wp.x, 1.5, wp.z);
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
    const center = this.level.worldToGrid(spot);
    if (
      !this.level.isWallCell(center.gx - 1, center.gz) &&
      !this.level.isWallCell(center.gx + 1, center.gz)
    ) {
      const flip = Math.random() < 0.5;
      const left = this.level.gridToWorld(center.gx - 1, center.gz, 0);
      const right = this.level.gridToWorld(center.gx + 1, center.gz, 0);
      return flip ? { start: right, end: left } : { start: left, end: right };
    }
    if (
      !this.level.isWallCell(center.gx, center.gz - 1) &&
      !this.level.isWallCell(center.gx, center.gz + 1)
    ) {
      const flip = Math.random() < 0.5;
      const up = this.level.gridToWorld(center.gx, center.gz - 1, 0);
      const down = this.level.gridToWorld(center.gx, center.gz + 1, 0);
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
    const cell = this.level.worldToGrid(spot);
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      if (this.level.isWallCell(cell.gx + dx, cell.gz + dz)) {
        return spot.clone().add(new THREE.Vector3(dx * cs * 0.28, 0, dz * cs * 0.28));
      }
    }
    return spot;
  }

  private findBlindCornerAhead(
    player: PlayerSnapshot,
    minDist: number,
    maxDist: number
  ): THREE.Vector3 | null {
    const candidates: THREE.Vector3[] = [];
    const playerEye = new THREE.Vector3(player.position.x, 1.5, player.position.z);

    for (const c of this.level.walkableCells) {
      const wp = this.level.gridToWorld(c.gx, c.gz, 0);
      const toCell = new THREE.Vector3().subVectors(wp, player.position);
      const dist = Math.hypot(toCell.x, toCell.z);
      if (dist < minDist || dist > maxDist) continue;
      toCell.y = 0;
      toCell.normalize();
      if (player.forward.dot(toCell) < 0.25) continue;

      const cellEye = new THREE.Vector3(wp.x, 1.5, wp.z);
      if (this.level.hasLineOfSight(playerEye, cellEye)) continue;

      const hasWallNeighbor =
        this.level.isWallCell(c.gx + 1, c.gz) ||
        this.level.isWallCell(c.gx - 1, c.gz) ||
        this.level.isWallCell(c.gx, c.gz + 1) ||
        this.level.isWallCell(c.gx, c.gz - 1);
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
        const pos = this.findVisibleWalkableAhead(player, 11, 22, true);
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
        const pos = this.findVisibleWalkableAhead(player, 9.5, 18, true);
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
      case 'CORNER_APPEARANCE':
      case 'CORNER_AMBUSH': {
        const pos = this.findBlindCornerAhead(player, 5.5, 13.5);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'IDLE');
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
        this.spawnScripted(pos, player.position, 'IDLE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 3.6,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        this.audio.playAppearanceCue('still');
        return true;
      }

      case 'DISTANT_OBSERVATION': {
        const pos = this.findVisibleWalkableAhead(player, 9, 18, false);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'DANCE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 4.4,
          startPos: pos,
          triggeredPeak: false,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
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
        const pos = this.findVisibleWalkableAhead(player, 8.5, 16.5, true);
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

      // ENCOUNTER E — The observer (stands still -> slow unnatural head turn & tilt -> vanish, corner, or charge)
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
          duration: outcome === 'charge' ? 5.6 : 4.4,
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
        // Redirects into blackout disappearance without visible mid-air teleport steps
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

      case 'SUDDEN_CLOSE': {
        const pos = this.findVisibleWalkableAhead(player, 4.0, 6.2, true);
        if (!pos) return false;
        this.audio.playPreJumpscareCue();
        this.spawnScripted(pos, player.position, 'JUMPSCARE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 1.4,
          startPos: pos,
          triggeredPeak: true,
          triggeredBlackout: false,
          triggeredCharge: false,
          initialBodyYaw: this.ai.yaw,
        };
        flashlight.triggerEventFlicker(1.0, 0.85);
        this.audio.playScareSting(true);
        this.hud.triggerScareFlash(240);
        return true;
      }

      case 'CHASE_INITIATION': {
        const pos = this.findVisibleWalkableAhead(player, 9, 16, false);
        if (!pos) return false;
        this.ai.isScriptedOverride = false;
        this.ai.manualStareNeckControl = false;
        this.ai.position.copy(pos);
        this.ai.model.rig.root.visible = true;
        this.ai.model.setOpacity(1);
        this.ai.animator.resetDisappear();
        this.ai.lastKnownPlayerPos = player.position.clone();
        this.ai.setState('CHASE');
        flashlight.triggerEventFlicker(0.85, 0.75);
        this.graceTimer = 10.0;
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
    this.ai.position.y = 0;
    this.ai.model.rig.root.position.y = 0;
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
    this.ai.position.y = 0;
    this.ai.model.rig.root.position.y = 0;
    this.ai.model.rig.root.visible = true;
    this.ai.animator.resetDisappear();
  }

  private vanishUnderDarkness(blackoutMs = 360, lightDuration = 1.05): void {
    this.level.triggerLocalLightFailure(this.ai.position, lightDuration);
    this.hud.triggerBlackout(blackoutMs);
    this.audio.playBlackoutCut();
    this.ai.model.rig.root.visible = false;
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
    const playerLooking = player.forward.dot(toEntity) > 0.72;
    const playerEye = new THREE.Vector3(player.position.x, 1.5, player.position.z);
    const entityEye = new THREE.Vector3(this.ai.position.x, 1.75, this.ai.position.z);
    const hasLOS = this.level.hasLineOfSight(playerEye, entityEye);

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
          this.hud.triggerBlackout(480);
          this.audio.playBlackoutCut();
        }
        if (scare.elapsed >= 1.04 && !scare.triggeredPeak) {
          // Vanish cleanly while local fluorescent is out and screen is dark
          scare.triggeredPeak = true;
          this.ai.model.rig.root.visible = false;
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

      case 'CORNER_APPEARANCE':
      case 'CORNER_AMBUSH': {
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
          this.ai.position.y = 0;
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
        const outcome = scare.observerOutcome ?? 'corner';
        if (scare.elapsed < 2.55) {
          const p = Math.min(1, scare.elapsed / 1.55);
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
          this.ai.animator.setCustomJaw(outcome === 'charge' && scare.elapsed > 1.8 ? 0.55 : 0.08);
          this.ai.animator.setState('STARE');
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
            this.vanishUnderDarkness(380, 1.15);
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

      case 'DISTANT_SILHOUETTE':
      case 'DISTANT_OBSERVATION': {
        if (
          scare.type === 'DISTANT_OBSERVATION' &&
          !scare.triggeredPeak &&
          playerLooking &&
          hasLOS &&
          scare.elapsed > 0.7
        ) {
          scare.triggeredPeak = true;
          this.ai.animator.setState('STARE', true);
          this.audio.playStareSound();
        }
        if (this.ai.animator.getState() === 'STARE') {
          this.ai.updateNeckStareAngle(player.position);
        }
        if ((distToPlayer < 5.5 || scare.elapsed > scare.duration - 0.5) && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(360, 1.05);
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
          // Disappear right as the player catches a glimpse behind them
          this.vanishUnderDarkness(260, 0.95);
          scare.elapsed = Math.max(scare.elapsed, scare.duration - 0.08);
        } else if (scare.elapsed > scare.duration - 0.4 && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(260, 0.9);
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
        flickerBoost = 0.8;
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        if (scare.elapsed > scare.duration - 0.45 && !scare.triggeredBlackout) {
          scare.triggeredBlackout = true;
          this.vanishUnderDarkness(340, 1.0);
        }
        break;
      }
    }

    if (scare.elapsed >= scare.duration && !directJumpscare) {
      this.endActiveScare(player, scare.type === 'BEHIND_YOU');
    }

    return { flickerBoost, directJumpscare };
  }

  private endActiveScare(player: PlayerSnapshot, wasBehindYou = false): void {
    if (this.activeRecord) {
      if (this.activeRecord.becameChase && !this.activeRecord.jumpscareOccurred) {
        this.activeRecord.playerEscaped = true;
      }
      this.activeRecord = null;
    }
    this.cleanupScareState();
    this.graceTimer = wasBehindYou ? 18.0 : 14.0;
    if (wasBehindYou) {
      this.perTypeCooldown.set('BEHIND_YOU', 95);
    }
    this.ai.relocateHiddenFromPlayer(player, wasBehindYou ? 18 : 15, false, wasBehindYou);
  }
}
