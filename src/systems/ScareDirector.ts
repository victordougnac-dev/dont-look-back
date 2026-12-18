import * as THREE from 'three';
import {
  HorrorPacingState,
  PlayerSnapshot,
  ScareEventType,
} from '../types';
import { BuiltLevel } from '../world/LevelBuilder';
import { GreenEntityAI } from '../entity/GreenEntityAI';
import { FlashlightSystem } from './FlashlightSystem';
import { AudioEngine } from './AudioEngine';
import { HUD } from '../ui/HUD';

interface ActiveScare {
  type: ScareEventType;
  elapsed: number;
  duration: number;
  startPos: THREE.Vector3;
  endPos?: THREE.Vector3;
  triggeredPeak: boolean;
  flickerPhase: number;
}

export class ScareDirector {
  private ai: GreenEntityAI;
  private level: BuiltLevel;
  private audio: AudioEngine;
  private hud: HUD;

  pacing: HorrorPacingState = 'EXPLORATION';
  private pacingTimer = 7;
  private scareCooldown: number;
  private perTypeCooldown = new Map<ScareEventType, number>();
  private lastScareType: ScareEventType | null = null;
  private activeScare: ActiveScare | null = null;
  private graceTimer = 3.5; // Prevents unfair immediate scares on level spawn

  constructor(
    ai: GreenEntityAI,
    level: BuiltLevel,
    audio: AudioEngine,
    hud: HUD
  ) {
    this.ai = ai;
    this.level = level;
    this.audio = audio;
    this.hud = hud;

    const { minScareCooldown, maxScareCooldown } = level.definition.tuning;
    this.scareCooldown = minScareCooldown * 0.6 + Math.random() * (maxScareCooldown * 0.4);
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
  } {
    const tuning = this.level.definition.tuning;

    // Tick cooldowns
    this.graceTimer = Math.max(0, this.graceTimer - dt);
    this.scareCooldown = Math.max(0, this.scareCooldown - dt);
    for (const [k, v] of this.perTypeCooldown.entries()) {
      if (v <= dt) this.perTypeCooldown.delete(k);
      else this.perTypeCooldown.set(k, v - dt);
    }

    let flickerBoost = 0;

    // 1. Update active scripted scare event (never runs two at once)
    if (this.activeScare) {
      flickerBoost = this.updateActiveScare(dt, player, flashlight, camera);
    } else if (
      this.ai.pendingCornerAmbush &&
      this.ai.aiState !== 'DISAPPEAR' &&
      this.ai.aiState !== 'CHASE' &&
      this.graceTimer <= 0
    ) {
      // After a mid-chase disappearance, set up an ambush around an upcoming blind corner!
      this.ai.pendingCornerAmbush = false;
      if (this.startScare('CORNER_AMBUSH', player, flashlight)) {
        this.scareCooldown = tuning.minScareCooldown;
      }
    } else if (
      this.graceTimer <= 0 &&
      this.scareCooldown <= 0 &&
      this.ai.aiState !== 'CHASE'
    ) {
      const triggered = this.trySelectAndStartScare(player, flashlight);
      if (triggered) {
        this.scareCooldown =
          tuning.minScareCooldown +
          Math.random() * (tuning.maxScareCooldown - tuning.minScareCooldown);
      } else {
        this.scareCooldown = 2.5;
      }
    }

    // 2. Update AI
    const aiRes = this.ai.update(dt, player, camera.position);
    if (aiRes.caughtPlayer) {
      this.graceTimer = 6.0;
    }

    // 3. Mix 3 Gameplay Pacing States throughout every level
    this.updatePacing(dt, aiRes.distanceToPlayer);

    return {
      pacing: this.pacing,
      entityDistance: aiRes.distanceToPlayer,
      flickerBoost,
      caughtPlayer: aiRes.caughtPlayer,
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
      this.activeScare = null;
      this.ai.isScriptedOverride = false;
    }
    this.graceTimer = 0;
    const ok = this.startScare(type, player, flashlight);
    if (!ok) {
      // Fallback: place directly ahead in visible space so manual test always demonstrates the scare
      const fallbackPos = player.position
        .clone()
        .addScaledVector(player.forward, type === 'BEHIND_YOU' ? -4.2 : 5.2);
      fallbackPos.y = 0;
      this.level.resolveCircleCollision(fallbackPos, 0.45);
      const anim: import('../types').EntityAnimState =
        type === 'SUDDEN_CLOSE'
          ? 'JUMPSCARE'
          : type === 'DISTANT_OBSERVATION'
          ? 'DANCE'
          : type === 'CORNER_CROUCH'
          ? 'SNEAK'
          : 'IDLE';
      this.spawnScripted(fallbackPos, player.position, anim);
      this.activeScare = {
        type,
        elapsed: 0,
        duration: type === 'SUDDEN_CLOSE' ? 1.5 : 3.4,
        startPos: fallbackPos,
        triggeredPeak: false,
        flickerPhase: 0,
      };
      if (type === 'THE_FLICKER') flashlight.triggerEventFlicker(2.4, 0.9);
      this.audio.playScareSting(type === 'SUDDEN_CLOSE' || type === 'CORNER_AMBUSH');
      return true;
    }
    return true;
  }

  private updatePacing(dt: number, entityDistance: number): void {
    if (this.ai.aiState === 'CHASE') {
      this.pacing = 'CHASE';
      this.pacingTimer = 4.0;
      return;
    }

    if (
      this.activeScare ||
      this.ai.aiState === 'STALK' ||
      this.ai.aiState === 'OBSERVE' ||
      this.ai.aiState === 'INVESTIGATE' ||
      entityDistance < 12
    ) {
      this.pacing = 'STALKING';
      return;
    }

    this.pacingTimer -= dt;
    if (this.pacingTimer <= 0) {
      const stalkBias = 0.35 + this.level.definition.tuning.stalkAggression * 0.45;
      this.pacing =
        this.pacing === 'EXPLORATION' && Math.random() < stalkBias
          ? 'STALKING'
          : 'EXPLORATION';
      this.pacingTimer = 6 + Math.random() * 8;
    }
  }

  private trySelectAndStartScare(
    player: PlayerSnapshot,
    flashlight: FlashlightSystem
  ): boolean {
    const allowed = this.level.definition.tuning.allowedScares.filter(
      (type) => type !== this.lastScareType && !this.perTypeCooldown.has(type)
    );
    if (allowed.length === 0) return false;

    // Context-aware candidate filtering based on player location & state
    const prioritized: ScareEventType[] = [];
    for (const type of allowed) {
      if (type === 'FALSE_SAFE_ROOM' && !player.inSafeRoom) continue;
      if (type === 'FALSE_SAFE_ROOM' && player.inSafeRoom) {
        prioritized.unshift(type);
        continue;
      }
      prioritized.push(type);
    }

    // Shuffle non-safe-room candidates lightly for unpredictability
    for (let i = prioritized.length - 1; i > 0; i--) {
      if (prioritized[i] === 'FALSE_SAFE_ROOM') continue;
      const j = Math.floor(Math.random() * (i + 1));
      if (prioritized[j] === 'FALSE_SAFE_ROOM') continue;
      [prioritized[i], prioritized[j]] = [prioritized[j], prioritized[i]];
    }

    for (const candidate of prioritized) {
      if (this.startScare(candidate, player, flashlight)) {
        this.lastScareType = candidate;
        this.perTypeCooldown.set(candidate, 24);
        return true;
      }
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
      if (dot < (requireCenterCone ? 0.65 : 0.35)) continue;
      const eyeFrom = new THREE.Vector3(player.position.x, 1.5, player.position.z);
      const eyeTo = new THREE.Vector3(wp.x, 1.5, wp.z);
      if (this.level.hasLineOfSight(eyeFrom, eyeTo)) {
        candidates.push(wp);
      }
    }
    if (candidates.length === 0) return null;
    return candidates[Math.floor(Math.random() * candidates.length)];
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
    const spot = this.findVisibleWalkableAhead(player, 7, 16, true);
    if (!spot) return null;

    // Look for perpendicular open cells on left & right or diagonally across junction
    const center = this.level.worldToGrid(spot);
    const offsets: [number, number][] = [
      [-1, 0],
      [1, 0],
    ];
    if (
      !this.level.isWallCell(center.gx + offsets[0][0], center.gz) &&
      !this.level.isWallCell(center.gx + offsets[1][0], center.gz)
    ) {
      return {
        start: this.level.gridToWorld(center.gx - 1, center.gz, 0),
        end: this.level.gridToWorld(center.gx + 1, center.gz, 0),
      };
    }

    if (
      !this.level.isWallCell(center.gx, center.gz - 1) &&
      !this.level.isWallCell(center.gx, center.gz + 1)
    ) {
      return {
        start: this.level.gridToWorld(center.gx, center.gz - 1, 0),
        end: this.level.gridToWorld(center.gx, center.gz + 1, 0),
      };
    }

    // Fallback slight lateral dart within visible corridor width
    const side = new THREE.Vector3(-player.forward.z, 0, player.forward.x);
    return {
      start: spot.clone().addScaledVector(side, -cs * 0.35),
      end: spot.clone().addScaledVector(side, cs * 0.35),
    };
  }

  private findPeekerSpot(player: PlayerSnapshot): THREE.Vector3 | null {
    const cs = this.level.definition.cellSize;
    const spot = this.findVisibleWalkableAhead(player, 5.5, 13, false);
    if (!spot) return null;
    const cell = this.level.worldToGrid(spot);

    // Find an adjacent wall corner so entity leans halfway out from behind the corner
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

      // Must be hidden around a corner (NOT directly visible in open hallway!)
      const cellEye = new THREE.Vector3(wp.x, 1.5, wp.z);
      if (this.level.hasLineOfSight(playerEye, cellEye)) continue;

      // Adjacent to a wall corner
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
      case 'DISTANT_SILHOUETTE': {
        const pos = this.findVisibleWalkableAhead(player, 10, 20, true);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'IDLE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 3.4,
          startPos: pos,
          triggeredPeak: false,
          flickerPhase: 0,
        };
        this.audio.playObserveCue();
        return true;
      }

      case 'DISTANT_OBSERVATION': {
        const pos = this.findVisibleWalkableAhead(player, 8.5, 17, false);
        if (!pos) return false;
        const dance = Math.random() < 0.65;
        this.spawnScripted(pos, player.position, dance ? 'DANCE' : 'IDLE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 4.2,
          startPos: pos,
          triggeredPeak: false,
          flickerPhase: 0,
        };
        this.audio.playObserveCue();
        return true;
      }

      case 'QUICK_CROSSING': {
        const pair = this.findCrossingPair(player);
        if (!pair) return false;
        this.spawnScripted(pair.start, pair.end, 'ALIEN_RUN');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 1.25,
          startPos: pair.start,
          endPos: pair.end,
          triggeredPeak: false,
          flickerPhase: 0,
        };
        this.audio.playScareSting(false);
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
          flickerPhase: 0,
        };
        this.audio.playScareSting(false);
        return true;
      }

      case 'CORNER_AMBUSH': {
        const pos = this.findBlindCornerAhead(player, 5.5, 13.5);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'IDLE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 7.0,
          startPos: pos,
          triggeredPeak: false,
          flickerPhase: 0,
        };
        return true;
      }

      case 'CORNER_CROUCH': {
        const pos =
          this.findBlindCornerAhead(player, 5.0, 12.0) ??
          this.findPeekerSpot(player);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'SNEAK');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 5.5,
          startPos: pos,
          triggeredPeak: false,
          flickerPhase: 0,
        };
        return true;
      }

      case 'BEHIND_YOU': {
        const pos = this.findBehindPlayerSpot(player, 3.8, 7.5);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'STARE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 4.8,
          startPos: pos,
          triggeredPeak: false,
          flickerPhase: 0,
        };
        this.audio.playObserveCue();
        flashlight.triggerEventFlicker(0.65, 0.55);
        this.hud.showSubtitle('Something is right behind you...', 2000);
        return true;
      }

      case 'THE_FLICKER': {
        const pos = this.findVisibleWalkableAhead(player, 8.5, 16, true);
        if (!pos) return false;
        const closer = pos.clone().lerp(player.position, 0.45);
        this.spawnScripted(pos, player.position, 'IDLE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 2.6,
          startPos: pos,
          endPos: closer,
          triggeredPeak: false,
          flickerPhase: 0,
        };
        flashlight.triggerEventFlicker(2.4, 0.9);
        this.audio.playFlickerCrackle();
        return true;
      }

      case 'FALSE_SAFE_ROOM': {
        const pos = this.findVisibleWalkableAhead(player, 4.5, 9, false);
        if (!pos) return false;
        this.spawnScripted(pos, player.position, 'DANCE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 3.1,
          startPos: pos,
          triggeredPeak: false,
          flickerPhase: 0,
        };
        flashlight.triggerEventFlicker(1.1, 0.75);
        this.audio.playScareSting(false);
        this.hud.showSubtitle('Not even here...', 2000);
        return true;
      }

      case 'SUDDEN_CLOSE': {
        const pos = this.findVisibleWalkableAhead(player, 3.2, 5.2, true);
        if (!pos) return false;
        this.audio.playPreJumpscareCue();
        this.spawnScripted(pos, player.position, 'JUMPSCARE');
        this.activeScare = {
          type,
          elapsed: 0,
          duration: 1.35,
          startPos: pos,
          triggeredPeak: true,
          flickerPhase: 0,
        };
        flashlight.triggerEventFlicker(1.0, 0.85);
        this.audio.playScareSting(true);
        this.hud.triggerScareFlash(240);
        return true;
      }

      case 'CHASE_INITIATION': {
        const pos = this.findVisibleWalkableAhead(player, 8, 15, false);
        if (!pos) return false;
        this.ai.isScriptedOverride = false;
        this.ai.position.copy(pos);
        this.ai.model.setOpacity(1);
        this.ai.animator.resetDisappear();
        this.ai.lastKnownPlayerPos = player.position.clone();
        this.ai.setState('CHASE');
        flashlight.triggerEventFlicker(0.85, 0.75);
        this.graceTimer = 6.0;
        return true;
      }
    }
  }

  private spawnScripted(
    pos: THREE.Vector3,
    lookAt: THREE.Vector3,
    anim: import('../types').EntityAnimState
  ): void {
    this.ai.isScriptedOverride = true;
    this.ai.position.copy(pos);
    this.ai.model.setOpacity(1);
    this.ai.animator.resetDisappear();
    this.ai.yaw = Math.atan2(lookAt.x - pos.x, lookAt.z - pos.z);
    this.ai.animator.setState(anim);
  }

  private updateActiveScare(
    dt: number,
    player: PlayerSnapshot,
    flashlight: FlashlightSystem,
    camera: THREE.PerspectiveCamera
  ): number {
    const scare = this.activeScare!;
    scare.elapsed += dt;
    let flickerBoost = 0;

    const distToPlayer = this.ai.position.distanceTo(player.position);
    const toEntity = new THREE.Vector3()
      .subVectors(this.ai.position, player.position)
      .normalize();
    const playerLooking = player.forward.dot(toEntity) > 0.72;
    const playerEye = new THREE.Vector3(player.position.x, 1.5, player.position.z);
    const entityEye = new THREE.Vector3(this.ai.position.x, 1.75, this.ai.position.z);
    const hasLOS = this.level.hasLineOfSight(playerEye, entityEye);

    switch (scare.type) {
      case 'QUICK_CROSSING': {
        if (scare.endPos) {
          const t = Math.min(1, scare.elapsed / 0.8);
          this.ai.position.lerpVectors(scare.startPos, scare.endPos, t);
          if (t >= 0.85) {
            this.ai.animator.setState('DISAPPEAR');
          }
        }
        break;
      }

      case 'THE_PEEKER': {
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        if ((playerLooking && scare.elapsed > 0.85) || distToPlayer < 3.6) {
          this.ai.animator.setState('DISAPPEAR');
        }
        break;
      }

      case 'CORNER_AMBUSH': {
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        if (!scare.triggeredPeak && hasLOS && playerLooking && distToPlayer < 7.5) {
          scare.triggeredPeak = true;
          scare.elapsed = Math.max(scare.elapsed, scare.duration - 1.35);
          this.ai.animator.setState('JUMPSCARE');
          this.audio.playScareSting(true);
          this.hud.triggerScareFlash(220);
          flashlight.triggerEventFlicker(0.85, 0.85);
        } else if (scare.triggeredPeak && scare.elapsed > scare.duration - 0.55) {
          this.ai.animator.setState('DISAPPEAR');
        }
        break;
      }

      case 'CORNER_CROUCH': {
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        if (!scare.triggeredPeak && hasLOS && playerLooking && distToPlayer < 6.8) {
          scare.triggeredPeak = true;
          scare.elapsed = Math.max(scare.elapsed, scare.duration - 1.5);
          this.audio.playScareSting(false);
          this.ai.animator.setState('STARE');
        } else if (
          (scare.triggeredPeak && scare.elapsed > scare.duration - 0.6) ||
          distToPlayer < 3.1
        ) {
          this.ai.animator.setState('DISAPPEAR');
        }
        break;
      }

      case 'DISTANT_SILHOUETTE':
      case 'DISTANT_OBSERVATION': {
        // Freeze mid-dance into THE STARE when player looks straight at it!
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
        if (distToPlayer < 5.5 || scare.elapsed > scare.duration - 0.65) {
          this.ai.animator.setState('DISAPPEAR');
        }
        break;
      }

      case 'BEHIND_YOU': {
        this.ai.updateNeckStareAngle(player.position);
        if (playerLooking && !scare.triggeredPeak) {
          scare.triggeredPeak = true;
          this.audio.playScareSting(true);
          this.hud.triggerScareFlash(180);
          if (this.level.definition.id >= 4 && Math.random() < 0.45) {
            this.ai.animator.setState('JUMPSCARE');
          } else {
            this.ai.animator.setState('DISAPPEAR');
          }
        } else if (scare.elapsed > scare.duration - 0.65) {
          this.ai.animator.setState('DISAPPEAR');
        }
        break;
      }

      case 'THE_FLICKER': {
        flickerBoost = 0.9;
        if (scare.endPos && scare.elapsed > 0.7 && !scare.triggeredPeak) {
          scare.triggeredPeak = true;
          this.ai.position.copy(scare.endPos);
          this.audio.playFlickerCrackle();
          this.audio.playScareSting(false);
        }
        if (scare.elapsed > scare.duration - 0.65) {
          this.ai.animator.setState('DISAPPEAR');
        }
        break;
      }

      case 'FALSE_SAFE_ROOM': {
        flickerBoost = 0.55;
        if (distToPlayer < 3.2 || scare.elapsed > scare.duration - 0.65) {
          this.ai.animator.setState('DISAPPEAR');
        }
        break;
      }

      case 'SUDDEN_CLOSE': {
        flickerBoost = 0.8;
        this.ai.yaw = Math.atan2(
          camera.position.x - this.ai.position.x,
          camera.position.z - this.ai.position.z
        );
        if (scare.elapsed > scare.duration - 0.55) {
          this.ai.animator.setState('DISAPPEAR');
        }
        break;
      }
    }

    if (scare.elapsed >= scare.duration) {
      this.endActiveScare(player, flashlight);
    }

    return flickerBoost;
  }

  private endActiveScare(player: PlayerSnapshot, flashlight: FlashlightSystem): void {
    const finished = this.activeScare;
    this.activeScare = null;
    this.ai.isScriptedOverride = false;
    this.graceTimer = 2.8;

    if (
      finished &&
      (finished.type === 'SUDDEN_CLOSE' || finished.type === 'FALSE_SAFE_ROOM') &&
      this.level.definition.id >= 3 &&
      Math.random() < this.level.definition.tuning.unpredictability * 0.45
    ) {
      this.ai.model.setOpacity(1);
      this.ai.animator.resetDisappear();
      this.ai.setState('CHASE');
      flashlight.triggerEventFlicker(0.6, 0.5);
    } else {
      this.ai.relocateHiddenFromPlayer(player, 11, false);
    }
  }
}
