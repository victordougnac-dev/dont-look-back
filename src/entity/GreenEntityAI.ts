import * as THREE from 'three';
import {
  CellCoord,
  ChaseStyle,
  EntityAIState,
  LevelEntityTuning,
  PlayerSnapshot,
  StressSnapshot,
} from '../types';
import { BuiltLevel } from '../world/LevelBuilder';
import { GreenEntityModel } from './GreenEntityModel';
import { GreenEntityAnimator } from './GreenEntityAnimator';
import { AudioEngine } from '../systems/AudioEngine';

export interface LookBackTelemetry {
  isPlayerLooking: boolean;
  lookDuration: number;
  lookedAwayDuration: number;
  chaseSawEntity: boolean;
  pendingCornerAmbush: boolean;
}

export class GreenEntityAI {
  readonly model: GreenEntityModel;
  readonly animator: GreenEntityAnimator;
  readonly position = new THREE.Vector3();

  aiState: EntityAIState = 'PATROL';
  chaseStyle: ChaseStyle = 'LONG_CORRIDOR_HUNT';
  yaw = 0;
  hasLineOfSightToPlayer = false;
  lastKnownPlayerPos: THREE.Vector3 | null = null;
  isScriptedOverride = false;
  manualStareNeckControl = false;

  // Look-back & unpredictable hunting telemetry
  isPlayerLookingAtMe = false;
  lookAtDuration = 0;
  lookedAwayDuration = 0;
  pendingCornerAmbush = false;
  justVanishedQuietly = false;
  justStartedChase = false;

  // THE STARE behaviour state
  isStaring = false;
  private stareTimer = 0;
  private stareDuration = 2.6;
  private stareCooldown = 4.0;
  private stareInterruptedDance = false;

  private tuning: LevelEntityTuning;
  private audio: AudioEngine;
  private level: BuiltLevel;

  private patrolIndex = 0;
  private stateTimer = 0;
  private detectionProgress = 0;
  private losLostTimer = 0;
  private searchTimer = 0;
  private stepAudioTimer = 0;
  private currentPath: CellCoord[] = [];
  private pathRecalcTimer = 0;
  private observeVariant: 'IDLE' | 'DANCE' | 'HEAD_TILT' = 'DANCE';
  private stressContext: StressSnapshot | null = null;

  // Chase variety state
  private chaseWillFakeVanish = false;
  private chaseSawByPlayer = false;
  private chaseLookAwayChecked = false;
  private lookBackCooldown = 0;
  private silentPursuitRevealed = false;
  private fakeEscapeRetreatTarget: THREE.Vector3 | null = null;
  private fakeEscapeFlipped = false;
  inspectSafeMode = false;

  constructor(
    model: GreenEntityModel,
    level: BuiltLevel,
    audio: AudioEngine
  ) {
    this.model = model;
    this.animator = new GreenEntityAnimator(model);
    this.level = level;
    this.tuning = level.definition.tuning;
    this.audio = audio;

    const farPoint = this.pickFarPatrolPoint(level.spawnPosition);
    this.position.copy(farPoint);
    this.model.rig.root.position.copy(this.position);
  }

  setInspectSafeMode(enabled: boolean): void {
    this.inspectSafeMode = enabled;
    if (enabled) {
      this.pendingCornerAmbush = false;
      this.isStaring = false;
      this.detectionProgress = 0;
      this.isScriptedOverride = false;
      this.model.setHorrorMorph(0);
      this.model.setOpacity(1);
      if (
        this.aiState === 'CHASE' ||
        this.aiState === 'STALK' ||
        this.aiState === 'DISAPPEAR'
      ) {
        this.aiState = 'PATROL';
        this.stateTimer = 0;
      }
    }
  }

  private pickFarPatrolPoint(avoidPos: THREE.Vector3): THREE.Vector3 {
    const candidates =
      this.level.patrolPoints.length > 0
        ? this.level.patrolPoints
        : [this.level.exitPosition];
    let best = candidates[0];
    let bestDist = -1;
    for (const p of candidates) {
      const d = p.distanceToSquared(avoidPos);
      if (d > bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best.clone();
  }

  setStressContext(stress: StressSnapshot): void {
    this.stressContext = stress;
  }

  pickChaseStyle(): ChaseStyle {
    const r = Math.random();
    const sLevel = this.stressContext?.level ?? 'Alert';
    if (sLevel === 'Calm') {
      return r < 0.34
        ? 'SILENT_PURSUIT'
        : r < 0.72
        ? 'LONG_CORRIDOR_HUNT'
        : 'CORNER_AMBUSH';
    }
    if (r < 0.16) return 'DIRECT_CHARGE';
    if (r < 0.48) return 'LONG_CORRIDOR_HUNT';
    if (r < 0.70) return 'CORNER_AMBUSH';
    if (r < 0.86) return 'SILENT_PURSUIT';
    return 'FAKE_ESCAPE';
  }

  startChase(style?: ChaseStyle, playerPos?: THREE.Vector3): void {
    if (this.inspectSafeMode) return;
    this.chaseStyle = style ?? this.pickChaseStyle();
    this.silentPursuitRevealed = this.chaseStyle !== 'SILENT_PURSUIT';
    this.fakeEscapeFlipped = false;
    this.fakeEscapeRetreatTarget = null;
    if (this.chaseStyle === 'FAKE_ESCAPE' && playerPos) {
      this.fakeEscapeRetreatTarget = this.findRetreatCornerPoint(playerPos);
    }
    this.aiState = 'Patrol_Tmp' as EntityAIState; // Force clean CHASE entry
    this.setState('CHASE');
  }

  private findRetreatCornerPoint(playerPos: THREE.Vector3): THREE.Vector3 {
    const away = new THREE.Vector3().subVectors(this.position, playerPos);
    away.y = 0;
    if (away.lengthSq() > 0.01) away.normalize();
    else away.set(1, 0, 0);

    let best = this.pickFarPatrolPoint(playerPos);
    let bestScore = -1e9;
    const playerEye = new THREE.Vector3(playerPos.x, playerPos.y, playerPos.z);
    for (const c of this.level.walkableCells) {
      const wp = this.level.cellToWorld(c);
      const d = wp.distanceTo(this.position);
      if (d < 5 || d > 14) continue;
      const dir = new THREE.Vector3().subVectors(wp, this.position).normalize();
      const align = dir.dot(away);
      const wpEye = new THREE.Vector3(wp.x, wp.y + 1.5, wp.z);
      const occluded = !this.level.hasLineOfSight(playerEye, wpEye);
      const score = align * 6 + (occluded ? 5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = wp;
      }
    }
    return best;
  }

  setState(next: EntityAIState): void {
    if (
      this.inspectSafeMode &&
      (next === 'CHASE' || next === 'STALK' || next === 'DISAPPEAR')
    ) {
      next = 'PATROL';
    }
    if (this.aiState === next) return;
    const prev = this.aiState;
    this.aiState = next;
    this.stateTimer = 0;
    this.isStaring = false;

    if (next === 'OBSERVE') {
      const r = Math.random();
      const sLevel = this.stressContext?.level ?? 'Alert';
      if (sLevel === 'Calm') {
        this.observeVariant =
          r < 0.48 + this.tuning.unpredictability * 0.2
            ? 'DANCE'
            : r < 0.78
            ? 'IDLE'
            : 'HEAD_TILT';
      } else if (sLevel === 'Alert') {
        this.observeVariant = r < 0.48 ? 'HEAD_TILT' : r < 0.8 ? 'DANCE' : 'IDLE';
      } else {
        this.observeVariant = r < 0.6 ? 'HEAD_TILT' : r < 0.85 ? 'IDLE' : 'DANCE';
      }
      this.audio.playObserveCue();
    } else if (next === 'CHASE') {
      if (prev !== ('Patrol_Tmp' as EntityAIState)) {
        this.chaseStyle = this.pickChaseStyle();
        this.silentPursuitRevealed = this.chaseStyle !== 'SILENT_PURSUIT';
        this.fakeEscapeFlipped = false;
        this.fakeEscapeRetreatTarget =
          this.chaseStyle === 'FAKE_ESCAPE' && this.lastKnownPlayerPos
            ? this.findRetreatCornerPoint(this.lastKnownPlayerPos)
            : null;
      }
      if (this.chaseStyle !== 'SILENT_PURSUIT') {
        this.audio.playChaseStart();
      } else {
        this.audio.playNearbyRoomSteps();
      }
      this.justStartedChase = true;
      this.losLostTimer = 0;
      this.chaseSawByPlayer = false;
      this.chaseLookAwayChecked = false;
      this.justVanishedQuietly = false;
      const fakeChance =
        this.chaseStyle === 'CORNER_AMBUSH'
          ? 0.85
          : this.chaseStyle === 'LONG_CORRIDOR_HUNT'
          ? 0.1
          : 0.26 + this.tuning.unpredictability * 0.22;
      this.chaseWillFakeVanish =
        this.lookBackCooldown <= 0 && Math.random() < fakeChance;
    } else if (next === 'DISAPPEAR') {
      this.animator.resetDisappear();
      if (this.hasLineOfSightToPlayer || this.isPlayerLookingAtMe) {
        this.level.triggerLocalLightFailure(this.position, 0.95);
        this.model.triggerLocalBlackout(0.9, true);
        this.audio.playBlackoutCut();
      }
    }
  }

  triggerTheStare(playerPos: THREE.Vector3, fromDance = false): void {
    this.isStaring = true;
    this.stareTimer = 0;
    this.stareDuration = 2.4 + Math.random() * 1.4;
    this.stareCooldown = 14 + Math.random() * 8;
    this.stareInterruptedDance = fromDance;
    this.updateNeckStareAngle(playerPos);
    this.animator.setState('STARE', fromDance);
    this.audio.playStareSound();
  }

  updateNeckStareAngle(playerPos: THREE.Vector3): void {
    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const angleToPlayer = Math.atan2(dx, dz);
    const relYaw = wrapAngle(angleToPlayer - this.yaw);
    this.animator.setStareTargetAngle(relYaw, 0);
  }

  hearNoise(sourcePos: THREE.Vector3, radius: number): void {
    if (this.isScriptedOverride || this.aiState === 'CHASE' || this.aiState === 'DISAPPEAR') {
      return;
    }
    const dist = this.position.distanceTo(sourcePos);
    if (dist <= radius) {
      this.lastKnownPlayerPos = sourcePos.clone();
      if (this.aiState === 'IDLE' || this.aiState === 'PATROL') {
        this.setState('INVESTIGATE');
      }
    }
  }

  relocateHiddenFromPlayer(
    player: PlayerSnapshot,
    minDist = 13,
    preferAheadCorner = false,
    forbidBehindPlayer = false
  ): void {
    const cells = this.level.walkableCells;
    const hiddenBehindOrOccluded: THREE.Vector3[] = [];
    const hiddenAheadAroundCorner: THREE.Vector3[] = [];

    const playerFloor = this.level.getFloorAtPos(player.position);
    const playerEye = new THREE.Vector3(player.position.x, player.position.y, player.position.z);

    for (const c of cells) {
      if (this.level.floorCount > 1 && (c.floor ?? 0) !== playerFloor) continue;
      const wp = this.level.cellToWorld(c);
      const dist = wp.distanceTo(player.position);
      if (dist < minDist || dist > 30) continue;

      const toCell = new THREE.Vector3().subVectors(wp, player.position);
      toCell.y = 0;
      toCell.normalize();
      const dot = player.forward.dot(toCell);

      // Never place behind the player when forbidBehindPlayer is set (e.g., after Behind You vanishes)
      if (forbidBehindPlayer && dot < -0.15) continue;

      const cellEye = new THREE.Vector3(wp.x, wp.y + 1.5, wp.z);
      const visible = this.level.hasLineOfSight(playerEye, cellEye);

      // Strictly forbid any position with line of sight to the player
      if (visible) continue;

      if (preferAheadCorner && dot > 0.3 && dist >= 8.0 && dist <= 18) {
        hiddenAheadAroundCorner.push(wp);
      } else {
        hiddenBehindOrOccluded.push(wp);
      }
    }

    let chosen: THREE.Vector3;
    if (preferAheadCorner && hiddenAheadAroundCorner.length > 0) {
      chosen =
        hiddenAheadAroundCorner[
          Math.floor(Math.random() * hiddenAheadAroundCorner.length)
        ];
    } else if (hiddenBehindOrOccluded.length > 0) {
      chosen =
        hiddenBehindOrOccluded[
          Math.floor(Math.random() * hiddenBehindOrOccluded.length)
        ];
    } else {
      chosen = this.pickFarPatrolPoint(player.position);
    }

    this.position.copy(chosen);
    this.model.rig.root.position.copy(this.position);
    this.model.setOpacity(1);
    this.animator.resetDisappear();
    this.currentPath = [];
    if (forbidBehindPlayer) {
      this.lastKnownPlayerPos = null;
    }
    this.setState(preferAheadCorner ? 'IDLE' : 'PATROL');
  }

  relocateAwayFrom(playerPos: THREE.Vector3, minDist = 14): void {
    const cells = this.level.walkableCells;
    const candidates: THREE.Vector3[] = [];
    for (const c of cells) {
      const wp = this.level.cellToWorld(c);
      if (wp.distanceTo(playerPos) >= minDist) {
        candidates.push(wp);
      }
    }
    const chosen =
      candidates.length > 0
        ? candidates[Math.floor(Math.random() * candidates.length)]
        : this.pickFarPatrolPoint(playerPos);
    this.position.copy(chosen);
    this.model.rig.root.position.copy(this.position);
    this.model.setOpacity(1);
    this.animator.resetDisappear();
    this.currentPath = [];
    this.setState('PATROL');
  }

  private computeGridPath(start: CellCoord, goal: CellCoord): CellCoord[] {
    const sf = start.floor ?? 0;
    const gf = goal.floor ?? 0;
    if (start.gx === goal.gx && start.gz === goal.gz && sf === gf) return [];
    const rows = this.level.definition.grid.length;
    const cols = this.level.definition.grid[0].length;
    const floors = this.level.floorCount;
    const layerSize = rows * cols;
    const key = (f: number, gx: number, gz: number) => f * layerSize + gz * cols + gx;

    const visited = new Uint8Array(floors * layerSize);
    const parent = new Int32Array(floors * layerSize).fill(-1);
    const queue: number[] = [];

    const startKey = key(sf, start.gx, start.gz);
    const goalKey = key(gf, goal.gx, goal.gz);
    visited[startKey] = 1;
    queue.push(startKey);

    let head = 0;
    let found = false;
    while (head < queue.length) {
      const cur = queue[head++];
      if (cur === goalKey) {
        found = true;
        break;
      }
      const cf = Math.floor(cur / layerSize);
      const rem = cur % layerSize;
      const cx = rem % cols;
      const cz = Math.floor(rem / cols);

      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nx >= cols || nz < 0 || nz >= rows) continue;
        if (this.level.isBlockedCell(nx, nz, cf)) continue;
        const nk = key(cf, nx, nz);
        if (visited[nk]) continue;
        visited[nk] = 1;
        parent[nk] = cur;
        queue.push(nk);
      }

      if (floors > 1 && this.level.isStairCell(cx, cz)) {
        const nf = cf === 0 ? 1 : 0;
        if (!this.level.isBlockedCell(cx, cz, nf)) {
          const nk = key(nf, cx, cz);
          if (!visited[nk]) {
            visited[nk] = 1;
            parent[nk] = cur;
            queue.push(nk);
          }
        }
      }
    }

    if (!found) return [];
    const path: CellCoord[] = [];
    let cur = goalKey;
    while (cur !== startKey && cur !== -1) {
      const pf = Math.floor(cur / layerSize);
      const rem = cur % layerSize;
      path.push({ gx: rem % cols, gz: Math.floor(rem / cols), floor: pf });
      cur = parent[cur];
    }
    path.reverse();
    return path;
  }

  private moveToward(targetWorld: THREE.Vector3, speed: number, dt: number): boolean {
    this.pathRecalcTimer -= dt;
    const myFloor = this.level.getFloorAtPos(this.position);
    const targetFloor = this.level.getFloorAtPos(targetWorld);
    const myCell = this.level.worldToGrid(this.position, myFloor);
    const targetCell = this.level.worldToGrid(targetWorld, targetFloor);

    if (this.pathRecalcTimer <= 0 || this.currentPath.length === 0) {
      this.currentPath = this.computeGridPath(myCell, targetCell);
      this.pathRecalcTimer = 0.45;
    }

    const waypoint =
      this.currentPath.length > 0
        ? this.level.cellToWorld(this.currentPath[0])
        : targetWorld;

    const dx = waypoint.x - this.position.x;
    const dz = waypoint.z - this.position.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 0.35) {
      if (this.currentPath.length > 0) {
        this.currentPath.shift();
        return false;
      }
      return Math.abs(targetWorld.y - this.position.y) < 1.8;
    }

    const nx = dx / dist;
    const nz = dz / dist;
    this.animator.setMovementSpeed(speed);
    this.position.x += nx * speed * dt;
    this.position.z += nz * speed * dt;
    const nextGround = this.level.getGroundHeight(this.position.x, this.position.z, this.position.y);
    const activeFloor = this.level.getFloorFromGroundY(nextGround);
    this.level.resolveCircleCollision(this.position, 0.38, activeFloor);
    this.position.y = this.level.getGroundHeight(this.position.x, this.position.z, this.position.y);

    const desiredYaw = Math.atan2(nx, nz);
    this.yaw = lerpAngle(this.yaw, desiredYaw, 1 - Math.exp(-9 * dt));
    return false;
  }

  facePosition(targetPos: THREE.Vector3, dt: number): void {
    const dx = targetPos.x - this.position.x;
    const dz = targetPos.z - this.position.z;
    if (dx * dx + dz * dz < 0.0001) return;
    const desiredYaw = Math.atan2(dx, dz);
    this.yaw = lerpAngle(this.yaw, desiredYaw, 1 - Math.exp(-10 * dt));
  }

  /**
   * Continuous ultra-fast corridor charge toward player using collision-safe substeps
   * so ~10x faster charges never tunnel, skip walls, or overshoot past the player.
   */
  chargeStepToward(
    targetWorld: THREE.Vector3,
    speed: number,
    dt: number,
    stopDist = 1.85
  ): number {
    this.animator.setMovementSpeed(speed);
    let remainingBudget = speed * dt;
    const eyeTo = new THREE.Vector3(targetWorld.x, targetWorld.y, targetWorld.z);

    while (remainingBudget > 0.001) {
      const dx = targetWorld.x - this.position.x;
      const dz = targetWorld.z - this.position.z;
      const straightDist = Math.hypot(dx, dz);
      const dyGround = Math.max(0, targetWorld.y - 1.55) - this.position.y;
      const dist3d = Math.hypot(dx, dyGround, dz);
      if (dist3d <= stopDist && straightDist <= stopDist) return dist3d;

      const eyeFrom = new THREE.Vector3(this.position.x, this.position.y + 1.5, this.position.z);
      if (this.level.hasLineOfSight(eyeFrom, eyeTo)) {
        const horizStop = Math.abs(dyGround) > 0.6 ? 0.1 : stopDist;
        const maxGap = Math.max(0, straightDist - horizStop);
        const step = Math.min(0.36, remainingBudget, maxGap);
        if (step <= 0.001) return dist3d;
        this.position.x += (dx / Math.max(straightDist, 0.001)) * step;
        this.position.z += (dz / Math.max(straightDist, 0.001)) * step;
        const nextGround = this.level.getGroundHeight(
          this.position.x,
          this.position.z,
          this.position.y
        );
        const activeFloor = this.level.getFloorFromGroundY(nextGround);
        this.level.resolveCircleCollision(this.position, 0.36, activeFloor);
        this.position.y = this.level.getGroundHeight(
          this.position.x,
          this.position.z,
          this.position.y
        );
        this.yaw = Math.atan2(dx, dz);
        remainingBudget -= step;
      } else {
        const stepDt = Math.min(dt, remainingBudget / Math.max(speed, 1));
        this.pathRecalcTimer = Math.min(this.pathRecalcTimer, 0.05);
        this.moveToward(targetWorld, speed, stepDt);
        break;
      }
    }

    const remDy = Math.max(0, targetWorld.y - 1.55) - this.position.y;
    return Math.hypot(
      targetWorld.x - this.position.x,
      remDy,
      targetWorld.z - this.position.z
    );
  }

  private updateLookBackDetection(
    dt: number,
    player: PlayerSnapshot,
    distToPlayer: number
  ): void {
    this.lookBackCooldown = Math.max(0, this.lookBackCooldown - dt);
    this.stareCooldown = Math.max(0, this.stareCooldown - dt);

    const toEntity = new THREE.Vector3().subVectors(this.position, player.position);
    toEntity.y = 0;
    const len = toEntity.length();
    if (len > 0.001) toEntity.divideScalar(len);

    const viewDot = player.forward.dot(toEntity);
    // FOV cone (~52 degrees half-angle -> dot > 0.61) + LOS + distance
    const visibleToCamera =
      this.hasLineOfSightToPlayer && viewDot > 0.61 && distToPlayer < 23;

    this.isPlayerLookingAtMe = visibleToCamera;

    if (visibleToCamera) {
      this.lookAtDuration += dt;
      this.lookedAwayDuration = 0;
      if (this.aiState === 'CHASE' && this.lookAtDuration > 0.18) {
        this.chaseSawByPlayer = true;
      }
    } else {
      this.lookedAwayDuration += dt;
      this.lookAtDuration = Math.max(0, this.lookAtDuration - dt * 2);
    }
  }

  update(
    dt: number,
    player: PlayerSnapshot,
    cameraPos: THREE.Vector3
  ): { caughtPlayer: boolean; distanceToPlayer: number } {
    const dyGround = Math.max(0, player.position.y - 1.55) - this.position.y;
    const distToPlayer = Math.hypot(
      player.position.x - this.position.x,
      dyGround,
      player.position.z - this.position.z
    );

    const entityEye = new THREE.Vector3(this.position.x, this.position.y + 1.75, this.position.z);
    const playerEye = new THREE.Vector3(player.position.x, player.position.y, player.position.z);

    if (this.isScriptedOverride) {
      this.hasLineOfSightToPlayer = this.level.hasLineOfSight(entityEye, playerEye);
      this.updateLookBackDetection(dt, player, distToPlayer);
      if (this.animator.getState() === 'STARE' && !this.manualStareNeckControl) {
        this.updateNeckStareAngle(player.position);
      }
      this.model.rig.root.position.copy(this.position);
      this.model.rig.root.rotation.y = this.yaw;
      this.animator.update(dt, cameraPos);
      return { caughtPlayer: false, distanceToPlayer: distToPlayer };
    }

    if (this.inspectSafeMode) {
      this.pendingCornerAmbush = false;
      this.isStaring = false;
      this.detectionProgress = 0;
      this.hasLineOfSightToPlayer = false;
      this.aiState = 'PATROL';
      this.animator.setState('SNEAK');
      const waypoints =
        this.level.patrolPoints.length > 0
          ? this.level.patrolPoints
          : [this.level.exitPosition];
      const target = waypoints[this.patrolIndex % waypoints.length];
      if (this.moveToward(target, this.tuning.patrolSpeed, dt)) {
        this.patrolIndex = (this.patrolIndex + 1) % waypoints.length;
      }
      this.model.rig.root.position.copy(this.position);
      this.model.rig.root.rotation.y = this.yaw;
      this.animator.update(dt, cameraPos);
      return { caughtPlayer: false, distanceToPlayer: distToPlayer };
    }

    this.stateTimer += dt;

    const stealthMult =
      (player.flashlightOn ? 1.15 : 0.62) * (player.isCrouching ? 0.72 : 1.0);
    const effectiveSight = this.tuning.sightRange * stealthMult;

    this.hasLineOfSightToPlayer =
      distToPlayer <= effectiveSight &&
      this.level.hasLineOfSight(entityEye, playerEye);

    this.updateLookBackDetection(dt, player, distToPlayer);

    const effectiveHearing = this.tuning.hearingRange * player.noiseLevel;
    if (
      distToPlayer <= effectiveHearing &&
      this.aiState !== 'CHASE' &&
      this.aiState !== 'DISAPPEAR'
    ) {
      this.lastKnownPlayerPos = player.position.clone();
      if (this.aiState === 'PATROL' || this.aiState === 'IDLE') {
        this.setState('INVESTIGATE');
      }
    }

    if (this.hasLineOfSightToPlayer) {
      this.lastKnownPlayerPos = player.position.clone();
      this.losLostTimer = 0;
      this.detectionProgress += dt * (distToPlayer < 8 ? 1.8 : 0.9);
    } else {
      this.losLostTimer += dt;
      this.detectionProgress = Math.max(0, this.detectionProgress - dt * 0.5);
    }

    let caughtPlayer = false;

    // Handle active THE STARE sequence (freezes body, rotates ONLY neck/head toward player)
    if (this.isStaring) {
      this.stareTimer += dt;
      this.updateNeckStareAngle(player.position);
      this.animator.setState('STARE', this.stareInterruptedDance);

      // Resume dancing briefly if player looks away early, or resolve into stalking / chase
      if (!this.isPlayerLookingAtMe && this.lookedAwayDuration > 0.7 && this.stareInterruptedDance) {
        this.isStaring = false;
        this.observeVariant = 'DANCE';
        this.setState('OBSERVE');
      } else if (distToPlayer < 4.8 && this.hasLineOfSightToPlayer) {
        this.isStaring = false;
        if (Math.random() < 0.5) {
          this.startChase('DIRECT_CHARGE', player.position);
        } else {
          this.justVanishedQuietly = true;
          this.setState('DISAPPEAR');
        }
      } else if (this.stareTimer >= this.stareDuration) {
        this.isStaring = false;
        const roll = Math.random();
        if (this.stareInterruptedDance && roll < 0.24) {
          this.observeVariant = 'DANCE';
          this.setState('OBSERVE');
        } else if (roll < 0.56) {
          this.setState('STALK');
        } else if (roll < 0.84) {
          this.startChase(undefined, player.position);
        } else {
          this.justVanishedQuietly = true;
          this.pendingCornerAmbush = true;
          this.setState('DISAPPEAR');
        }
      }

      this.model.rig.root.position.copy(this.position);
      this.model.rig.root.rotation.y = this.yaw;
      this.animator.update(dt, cameraPos);
      return { caughtPlayer: false, distanceToPlayer: distToPlayer };
    }

    switch (this.aiState) {
      case 'IDLE': {
        this.animator.setState('IDLE');
        if (
          this.isPlayerLookingAtMe &&
          this.lookAtDuration > 0.3 &&
          this.stareCooldown <= 0 &&
          Math.random() < 0.45
        ) {
          this.triggerTheStare(player.position, false);
          break;
        }
        if (this.hasLineOfSightToPlayer) {
          this.facePosition(player.position, dt);
          if (this.detectionProgress >= this.tuning.reactionDelay) {
            const roll = Math.random();
            if (roll < 0.34 + this.tuning.stalkAggression * 0.28) {
              this.startChase(undefined, player.position);
            } else {
              this.setState(roll < 0.78 ? 'STALK' : 'OBSERVE');
            }
          }
        } else if (this.stateTimer > 2.6) {
          this.setState('PATROL');
        }
        break;
      }

      case 'PATROL': {
        this.animator.setState('SNEAK');
        const waypoints =
          this.level.patrolPoints.length > 0
            ? this.level.patrolPoints
            : [this.level.exitPosition];
        const target = waypoints[this.patrolIndex % waypoints.length];
        const arrived = this.moveToward(target, this.tuning.patrolSpeed, dt);
        if (arrived) {
          this.patrolIndex = (this.patrolIndex + 1) % waypoints.length;
          if (Math.random() < 0.35) {
            this.setState('IDLE');
          }
        }

        if (
          this.isPlayerLookingAtMe &&
          this.lookAtDuration > 0.45 &&
          this.stareCooldown <= 0 &&
          Math.random() < 0.32
        ) {
          this.triggerTheStare(player.position, false);
          break;
        }

        if (this.hasLineOfSightToPlayer && this.detectionProgress >= this.tuning.reactionDelay) {
          if (
            distToPlayer < 9.5 &&
            Math.random() < 0.22 + this.tuning.stalkAggression * 0.28
          ) {
            this.startChase(undefined, player.position);
          } else {
            this.setState(Math.random() < 0.45 ? 'OBSERVE' : 'STALK');
          }
        }
        break;
      }

      case 'INVESTIGATE': {
        this.animator.setState('SNEAK');
        const dest = this.lastKnownPlayerPos ?? player.position;
        const arrived = this.moveToward(dest, this.tuning.sneakSpeed, dt);
        if (this.hasLineOfSightToPlayer && this.detectionProgress >= this.tuning.reactionDelay * 0.85) {
          if (Math.random() < 0.32 + this.tuning.stalkAggression * 0.28) {
            this.startChase(undefined, player.position);
          } else {
            this.setState('STALK');
          }
        } else if (arrived || this.stateTimer > 8) {
          this.setState('SEARCH');
        }
        break;
      }

      case 'OBSERVE': {
        this.animator.setState(this.observeVariant);
        if (this.observeVariant !== 'DANCE') {
          this.facePosition(player.position, dt);
        }

        // Player looks directly at observing entity -> trigger THE STARE
        if (
          this.isPlayerLookingAtMe &&
          this.lookAtDuration > 0.32 &&
          this.stareCooldown <= 0 &&
          Math.random() < 0.55
        ) {
          this.triggerTheStare(player.position, this.observeVariant === 'DANCE');
          break;
        }

        // If player noticed the entity and deliberately turns around & walks away, allow escape chance
        const obsToEnt = new THREE.Vector3().subVectors(this.position, player.position);
        obsToEnt.y = 0;
        if (obsToEnt.lengthSq() > 0.001) obsToEnt.normalize();
        if (
          !this.isPlayerLookingAtMe &&
          player.forward.dot(obsToEnt) < 0.08 &&
          player.isMoving &&
          this.lookedAwayDuration > 0.55 &&
          distToPlayer > 4.2 &&
          this.lookBackCooldown <= 0
        ) {
          this.lookBackCooldown = 14;
          if (Math.random() < 0.65) {
            this.justVanishedQuietly = true;
            this.pendingCornerAmbush = false;
            this.setState('DISAPPEAR');
            break;
          }
        }

        if (distToPlayer < 5.6 && this.hasLineOfSightToPlayer) {
          if (Math.random() < 0.55 + this.tuning.stalkAggression * 0.25) {
            this.startChase(distToPlayer < 4.5 ? 'DIRECT_CHARGE' : undefined, player.position);
          } else {
            this.justVanishedQuietly = true;
            this.pendingCornerAmbush = true;
            this.setState('DISAPPEAR');
          }
        } else if (this.stateTimer > 5.0) {
          const r = Math.random();
          if (r < 0.34 + this.tuning.stalkAggression * 0.24) {
            this.startChase(undefined, player.position);
          } else if (r < 0.82) {
            this.setState('STALK');
          } else {
            this.justVanishedQuietly = true;
            this.pendingCornerAmbush = true;
            this.setState('DISAPPEAR');
          }
        }
        break;
      }

      case 'STALK': {
        this.animator.setState('SNEAK');
        const target = this.lastKnownPlayerPos ?? player.position;
        this.moveToward(target, this.tuning.sneakSpeed, dt);

        if (this.hasLineOfSightToPlayer) {
          if (
            distToPlayer < 6.5 ||
            (this.stateTimer > 4.2 && Math.random() < 0.34 + this.tuning.stalkAggression * 0.32)
          ) {
            this.startChase(undefined, player.position);
          }
        } else if (this.losLostTimer > 4.8) {
          this.setState('SEARCH');
        }
        break;
      }

      case 'CHASE': {
        // Reveal SILENT_PURSUIT once the player spots it or it gets close
        if (this.chaseStyle === 'SILENT_PURSUIT' && !this.silentPursuitRevealed) {
          if (distToPlayer < 6.8 || (this.isPlayerLookingAtMe && distToPlayer < 12.5)) {
            this.silentPursuitRevealed = true;
            this.audio.playChaseStart();
          }
        }

        // Handle FAKE_ESCAPE: initially sprint away around a corner, then vanish to ambush ahead
        if (this.chaseStyle === 'FAKE_ESCAPE' && !this.fakeEscapeFlipped) {
          this.animator.setState('ALIEN_RUN');
          const retreat = this.fakeEscapeRetreatTarget ?? this.pickFarPatrolPoint(player.position);
          const reached = this.moveToward(retreat, this.tuning.chaseSpeed * 1.12, dt);
          if ((!this.hasLineOfSightToPlayer && this.stateTimer > 1.1) || reached || this.stateTimer > 2.6) {
            this.fakeEscapeFlipped = true;
            this.justVanishedQuietly = true;
            this.pendingCornerAmbush = true;
            this.setState('DISAPPEAR');
          }
          break;
        }

        // Select animation and speed per ChaseStyle (players can outrun by sprinting & breaking corners)
        let chaseAnim: 'CHASE' | 'ALIEN_RUN' | 'SNEAK' =
          this.level.definition.id >= 4 ? 'CHASE' : 'ALIEN_RUN';
        let speedMult = 1.0;
        let corridorPersistenceSec = 4.6;
        let maxChaseDuration = this.tuning.chaseDuration;

        if (this.chaseStyle === 'DIRECT_CHARGE') {
          chaseAnim = 'CHASE';
          speedMult = 1.24;
          corridorPersistenceSec = 3.0;
          maxChaseDuration = this.tuning.chaseDuration * 0.78;
        } else if (this.chaseStyle === 'LONG_CORRIDOR_HUNT') {
          chaseAnim = this.stateTimer % 2.8 < 1.5 ? 'ALIEN_RUN' : 'CHASE';
          speedMult = 1.05;
          corridorPersistenceSec = 7.2;
          maxChaseDuration = this.tuning.chaseDuration * 1.28;
        } else if (this.chaseStyle === 'SILENT_PURSUIT') {
          chaseAnim = this.silentPursuitRevealed ? 'CHASE' : 'SNEAK';
          speedMult = this.silentPursuitRevealed ? 1.1 : 0.92;
          corridorPersistenceSec = 6.0;
          maxChaseDuration = this.tuning.chaseDuration * 1.2;
        } else if (this.chaseStyle === 'CORNER_AMBUSH') {
          chaseAnim = 'ALIEN_RUN';
          speedMult = 1.08;
          corridorPersistenceSec = 3.4;
        }

        this.animator.setState(chaseAnim);
        const target = this.hasLineOfSightToPlayer
          ? player.position
          : this.lastKnownPlayerPos ?? player.position;

        const lungeDist = this.chaseStyle === 'DIRECT_CHARGE' ? 3.2 : 2.3;
        const lungeSpeed = this.tuning.chaseSpeed * (this.chaseStyle === 'DIRECT_CHARGE' ? 1.48 : 1.22);
        if (distToPlayer < lungeDist && this.hasLineOfSightToPlayer) {
          this.chargeStepToward(player.position, lungeSpeed, dt, 1.38);
        } else {
          this.moveToward(target, this.tuning.chaseSpeed * speedMult, dt);
        }

        // Turning away and walking away after spotting the monster gives a genuine survival chance
        const chaseToEnt = new THREE.Vector3().subVectors(this.position, player.position);
        chaseToEnt.y = 0;
        if (chaseToEnt.lengthSq() > 0.001) chaseToEnt.normalize();
        const chaseFacingDot = player.forward.dot(chaseToEnt);
        if (
          this.chaseSawByPlayer &&
          !this.isPlayerLookingAtMe &&
          chaseFacingDot < 0.08 &&
          player.isMoving &&
          this.lookedAwayDuration >= 0.65 &&
          distToPlayer > 3.6 &&
          !this.chaseLookAwayChecked
        ) {
          this.chaseLookAwayChecked = true;
          const lvl = Math.max(1, this.level.definition.id);
          const surviveChance = Math.max(0.38, 0.70 - (lvl - 1) * 0.075);
          if (Math.random() < surviveChance) {
            this.lookBackCooldown = 16;
            this.justVanishedQuietly = true;
            this.pendingCornerAmbush = false;
            this.setState('DISAPPEAR');
            break;
          }
        }

        // CORNER_AMBUSH or look-back vanish relocates ahead at another corner
        if (
          this.chaseWillFakeVanish &&
          this.chaseSawByPlayer &&
          !this.isPlayerLookingAtMe &&
          !this.hasLineOfSightToPlayer &&
          this.lookedAwayDuration > (this.chaseStyle === 'CORNER_AMBUSH' ? 0.85 : 1.35) &&
          this.stateTimer > 1.8 &&
          distToPlayer > 4.8
        ) {
          this.lookBackCooldown = 22;
          this.justVanishedQuietly = true;
          this.pendingCornerAmbush = true;
          this.setState('DISAPPEAR');
          break;
        }

        if (distToPlayer < 1.46 && this.hasLineOfSightToPlayer) {
          caughtPlayer = true;
          this.setState('DISAPPEAR');
        } else if (!this.hasLineOfSightToPlayer && this.losLostTimer > corridorPersistenceSec) {
          this.setState('SEARCH');
        } else if (this.stateTimer > maxChaseDuration) {
          if (!this.hasLineOfSightToPlayer) {
            this.justVanishedQuietly = true;
            this.pendingCornerAmbush = Math.random() < 0.72;
            this.setState('DISAPPEAR');
          } else {
            this.stateTimer = Math.max(0, maxChaseDuration - 2.2);
          }
        }
        break;
      }

      case 'SEARCH': {
        this.animator.setState(
          this.searchTimer > 0.6 ? 'HEAD_TILT' : 'SNEAK'
        );
        if (this.lastKnownPlayerPos) {
          const arrived = this.moveToward(
            this.lastKnownPlayerPos,
            this.tuning.patrolSpeed * 1.15,
            dt
          );
          if (arrived) {
            this.searchTimer += dt;
            this.yaw += Math.sin(this.stateTimer * 2.4) * 1.8 * dt;
          }
        }
        if (
          this.hasLineOfSightToPlayer &&
          this.detectionProgress >= this.tuning.reactionDelay * 0.6
        ) {
          this.startChase(undefined, player.position);
        } else if (this.stateTimer > 6.0 || this.searchTimer > 2.4) {
          this.searchTimer = 0;
          this.setState(!this.hasLineOfSightToPlayer && Math.random() < 0.2 ? 'DISAPPEAR' : 'PATROL');
        }
        break;
      }

      case 'DISAPPEAR': {
        this.animator.setState('STARE');
        if (!this.hasLineOfSightToPlayer) {
          this.model.rig.root.visible = false;
          const relocateAhead = this.pendingCornerAmbush || Math.random() < 0.52;
          this.relocateHiddenFromPlayer(player, 11, relocateAhead);
        } else if (this.stateTimer >= 0.76) {
          this.model.rig.root.visible = false;
          const relocateAhead = this.pendingCornerAmbush || Math.random() < 0.52;
          this.relocateHiddenFromPlayer(player, 11, relocateAhead);
        }
        break;
      }
    }

    const animState = this.animator.getState();
    if (animState === 'SNEAK' || animState === 'ALIEN_RUN' || animState === 'CHASE') {
      this.stepAudioTimer -= dt;
      if (this.stepAudioTimer <= 0) {
        this.stepAudioTimer = animState === 'SNEAK' ? 0.62 : 0.32;
        this.audio.playEntityStep(distToPlayer);
      }
    }

    this.model.rig.root.position.copy(this.position);
    this.model.rig.root.rotation.y = this.yaw;
    this.animator.update(dt, cameraPos);

    return { caughtPlayer, distanceToPlayer: distToPlayer };
  }
}

function wrapAngle(a: number): number {
  let diff = ((a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngle(b - a) * t;
}
