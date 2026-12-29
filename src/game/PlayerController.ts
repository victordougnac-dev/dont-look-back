import * as THREE from 'three';
import { BuiltLevel } from '../world/LevelBuilder';
import { KeybindAction, KeybindMap, PlayerBehaviorSignals } from '../types';
import { DEFAULT_KEYBINDS } from './SaveSystem';

export class PlayerController {
  readonly position = new THREE.Vector3();
  groundY = 0;
  yaw = 0;
  pitch = 0;
  stamina = 100;
  health = 1;
  isMoving = false;
  isSprinting = false;
  isCrouching = false;
  noiseLevel = 0;

  private keys = new Set<string>();
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private bobClock = 0;
  private stepTimer = 0;
  private lockedHeight = 1.62;
  private radius = 0.42;

  // Lightweight rolling behavior signals for hidden stress estimation
  private sigMoveKeyPresses = 0;
  private sigDirectionChanges = 0;
  private sigStartStops = 0;
  private sigSprintLoad = 0;
  private sigQuickTurns = 0;
  private sigLookBehinds = 0;
  private sigStillDuration = 0;
  private prevMoveF = 0;
  private prevMoveR = 0;
  private prevMovingState = false;
  private prevSampleYaw = 0;
  private referenceHeadingYaw = 0;
  private quickTurnDebounce = 0;
  private lookBehindDebounce = 0;

  private keybinds: KeybindMap = { ...DEFAULT_KEYBINDS };
  private mouseSensitivity = 1.0;

  private onInteract?: () => void;
  private onCycleFlashlightRange?: (dir: 1 | -1) => void;
  private onUseBattery?: () => void;
  private onFootstep?: (sprinting: boolean, crouching: boolean, onStairs: boolean) => void;

  private canvas: HTMLCanvasElement;
  private enabled = false;
  private disablePointerLock = false;
  private touchInputMode = false;
  private touchMoveForward = 0;
  private touchMoveRight = 0;
  private touchSprint = false;
  private touchCrouch = false;
  private activeDragPointerId: number | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: {
      onInteract?: () => void;
      onCycleFlashlightRange?: (dir: 1 | -1) => void;
      onUseBattery?: () => void;
      onFootstep?: (sprinting: boolean, crouching: boolean, onStairs: boolean) => void;
      onPause?: () => void;
      disablePointerLock?: boolean;
      keybinds?: KeybindMap;
      mouseSensitivity?: number;
    }
  ) {
    this.canvas = canvas;
    this.disablePointerLock = Boolean(callbacks.disablePointerLock);
    this.onInteract = callbacks.onInteract;
    this.onCycleFlashlightRange = callbacks.onCycleFlashlightRange;
    this.onUseBattery = callbacks.onUseBattery;
    this.onFootstep = callbacks.onFootstep;
    if (callbacks.keybinds) {
      this.keybinds = { ...callbacks.keybinds };
    }
    if (typeof callbacks.mouseSensitivity === 'number') {
      this.mouseSensitivity = THREE.MathUtils.clamp(callbacks.mouseSensitivity, 0.35, 2.4);
    }

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    window.addEventListener('pointermove', this.handlePointerMove);
    canvas.addEventListener('wheel', this.handleWheel, { passive: true });
  }

  setKeybinds(next: KeybindMap): void {
    this.keybinds = { ...next };
    this.keys.clear();
  }

  setMouseSensitivity(sens: number): void {
    this.mouseSensitivity = THREE.MathUtils.clamp(sens, 0.35, 2.4);
  }

  setTouchInputMode(enabled: boolean): void {
    this.touchInputMode = enabled;
    if (!enabled) {
      this.touchMoveForward = 0;
      this.touchMoveRight = 0;
      this.touchSprint = false;
      this.touchCrouch = false;
    } else if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
  }

  setTouchJoystick(moveRight: number, moveForward: number): void {
    this.touchMoveRight = THREE.MathUtils.clamp(moveRight, -1, 1);
    this.touchMoveForward = THREE.MathUtils.clamp(moveForward, -1, 1);
  }

  setTouchSprint(active: boolean): boolean {
    this.touchSprint = active;
    if (active) this.touchCrouch = false;
    return this.touchSprint;
  }

  getTouchSprint(): boolean {
    return this.touchSprint;
  }

  setTouchCrouch(active: boolean): boolean {
    this.touchCrouch = active;
    if (active) this.touchSprint = false;
    return this.touchCrouch;
  }

  getTouchCrouch(): boolean {
    return this.touchCrouch;
  }

  triggerInteract(): void {
    if (!this.enabled) return;
    this.onInteract?.();
  }

  triggerCycleFlashlightRange(): void {
    if (!this.enabled) return;
    this.onCycleFlashlightRange?.(1);
  }

  triggerUseBattery(): void {
    if (!this.enabled) return;
    this.onUseBattery?.();
  }

  addLookDelta(dx: number, dy: number): void {
    if (!this.enabled) return;
    const yawSens = 0.0115 * this.mouseSensitivity;
    const pitchSens = 0.0082 * this.mouseSensitivity;
    this.yaw -= dx * yawSens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * pitchSens, -1.32, 1.32);
  }

  private isCodeBoundToAny(code: string, exclude?: KeybindAction): boolean {
    for (const [action, bound] of Object.entries(this.keybinds) as [KeybindAction, string][]) {
      if (action !== exclude && bound === code) return true;
    }
    return false;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      try {
        this.canvas.focus({ preventScroll: true });
      } catch {
        // ignore focus errors
      }
    } else {
      this.keys.clear();
      this.touchMoveForward = 0;
      this.touchMoveRight = 0;
      this.isDragging = false;
      this.activeDragPointerId = null;
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
    }
  }

  spawn(pos: THREE.Vector3, yaw = 0): void {
    this.groundY = pos.y;
    this.position.set(pos.x, this.groundY + 1.62, pos.z);
    this.yaw = yaw;
    this.pitch = 0;
    this.stamina = 100;
    this.health = 1;
    this.noiseLevel = 0;
    this.touchMoveForward = 0;
    this.touchMoveRight = 0;
    this.touchSprint = false;
    this.touchCrouch = false;
    this.sigMoveKeyPresses = 0;
    this.sigDirectionChanges = 0;
    this.sigStartStops = 0;
    this.sigSprintLoad = 0;
    this.sigQuickTurns = 0;
    this.sigLookBehinds = 0;
    this.sigStillDuration = 0;
    this.prevMoveF = 0;
    this.prevMoveR = 0;
    this.prevMovingState = false;
    this.prevSampleYaw = yaw;
    this.referenceHeadingYaw = yaw;
    this.quickTurnDebounce = 0;
    this.lookBehindDebounce = 0;
  }

  getBehaviorSignals(): PlayerBehaviorSignals {
    return {
      moveKeyPressRate: this.sigMoveKeyPresses,
      directionChanges: this.sigDirectionChanges,
      startStops: this.sigStartStops,
      sprintLoad: this.sigSprintLoad,
      quickTurns: this.sigQuickTurns,
      lookBehinds: this.sigLookBehinds,
      stillDuration: this.sigStillDuration,
    };
  }

  getForward(out = new THREE.Vector3()): THREE.Vector3 {
    out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();
    return out;
  }

  private handleWindowBlur = (): void => {
    this.keys.clear();
    this.touchMoveForward = 0;
    this.touchMoveRight = 0;
    this.isDragging = false;
    this.activeDragPointerId = null;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled) return;
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
    this.keys.add(code);

    if (!e.repeat) {
      const isMoveKey =
        code === this.keybinds.moveForward ||
        code === this.keybinds.moveBackward ||
        code === this.keybinds.moveLeft ||
        code === this.keybinds.moveRight ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight';
      if (isMoveKey) {
        this.sigMoveKeyPresses = Math.min(12, this.sigMoveKeyPresses + 1);
      }
    }

    if (code === this.keybinds.interact && !e.repeat) {
      this.onInteract?.();
    } else if (code === 'KeyR' && !this.isCodeBoundToAny('KeyR') && !e.repeat) {
      this.onCycleFlashlightRange?.(1);
    } else if (
      ((code === 'KeyB' && !this.isCodeBoundToAny('KeyB')) ||
        (code === 'Digit3' && !this.isCodeBoundToAny('Digit3'))) &&
      !e.repeat
    ) {
      this.onUseBattery?.();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (this.touchInputMode && e.pointerType === 'touch') return;
    try {
      window.focus();
      this.canvas.focus({ preventScroll: true });
    } catch {
      // ignore focus restrictions
    }
    this.isDragging = true;
    this.activeDragPointerId = e.pointerId;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    try {
      this.canvas.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore capture issues
    }
    if (
      !this.disablePointerLock &&
      !this.touchInputMode &&
      e.pointerType !== 'touch' &&
      document.pointerLockElement !== this.canvas &&
      this.canvas.requestPointerLock
    ) {
      try {
        const res = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            // Drag-look fallback remains active when pointer lock isn't permitted
          });
        }
      } catch {
        // Drag-look fallback remains active when pointer lock isn't permitted
      }
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.activeDragPointerId !== null && e.pointerId !== this.activeDragPointerId) return;
    this.isDragging = false;
    this.activeDragPointerId = null;
    try {
      if (this.canvas.hasPointerCapture?.(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.enabled) return;
    let dx = 0;
    let dy = 0;
    let yawSens = 0.0024 * this.mouseSensitivity;
    let pitchSens = yawSens;
    if (document.pointerLockElement === this.canvas) {
      dx = e.movementX;
      dy = e.movementY;
    } else if (
      this.isDragging &&
      (this.activeDragPointerId === null || e.pointerId === this.activeDragPointerId)
    ) {
      dx = e.clientX - this.lastPointerX;
      dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      if (e.pointerType === 'touch') {
        yawSens = 0.0115 * this.mouseSensitivity;
        pitchSens = 0.0082 * this.mouseSensitivity;
      } else {
        yawSens = 0.0044 * this.mouseSensitivity;
        pitchSens = yawSens;
      }
    } else {
      return;
    }

    this.yaw -= dx * yawSens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * pitchSens, -1.32, 1.32);
  };

  private handleWheel = (e: WheelEvent): void => {
    if (!this.enabled) return;
    if (Math.abs(e.deltaY) > 4) {
      this.onCycleFlashlightRange?.(e.deltaY > 0 ? 1 : -1);
    }
  };

  update(dt: number, camera: THREE.PerspectiveCamera, level: BuiltLevel): void {
    if (!this.enabled) return;

    // Keyboard turn accessibility fallback if Q/Z aren't mapped elsewhere
    if (this.keys.has('KeyQ') && !this.isCodeBoundToAny('KeyQ')) this.yaw += 1.9 * dt;
    if (this.keys.has('KeyZ') && !this.isCodeBoundToAny('KeyZ')) this.yaw -= 1.9 * dt;

    let moveForward = 0;
    let moveRight = 0;
    if (
      this.keys.has(this.keybinds.moveForward) ||
      (this.keys.has('ArrowUp') && !this.isCodeBoundToAny('ArrowUp', 'moveForward'))
    ) {
      moveForward += 1;
    }
    if (
      this.keys.has(this.keybinds.moveBackward) ||
      (this.keys.has('ArrowDown') && !this.isCodeBoundToAny('ArrowDown', 'moveBackward'))
    ) {
      moveForward -= 1;
    }
    if (
      this.keys.has(this.keybinds.moveRight) ||
      (this.keys.has('ArrowRight') && !this.isCodeBoundToAny('ArrowRight', 'moveRight'))
    ) {
      moveRight += 1;
    }
    if (
      this.keys.has(this.keybinds.moveLeft) ||
      (this.keys.has('ArrowLeft') && !this.isCodeBoundToAny('ArrowLeft', 'moveLeft'))
    ) {
      moveRight -= 1;
    }

    // Virtual joystick uses identical directional normalization so touch walk & sprint match PC 1:1
    if (Math.hypot(this.touchMoveRight, this.touchMoveForward) > 0.14) {
      moveForward += this.touchMoveForward;
      moveRight += this.touchMoveRight;
    }

    this.isMoving = Math.hypot(moveForward, moveRight) > 0.14;
    this.isCrouching = this.keys.has(this.keybinds.crouch) || this.touchCrouch;
    const keySprint =
      this.keys.has(this.keybinds.sprint) ||
      (this.keybinds.sprint === 'ShiftLeft' &&
        this.keys.has('ShiftRight') &&
        !this.isCodeBoundToAny('ShiftRight'));
    const wantsSprint =
      (keySprint || this.touchSprint) && this.isMoving && !this.isCrouching;

    if (wantsSprint && this.stamina > 2) {
      this.isSprinting = true;
      this.stamina = Math.max(0, this.stamina - 19 * dt);
    } else {
      this.isSprinting = false;
      this.stamina = Math.min(100, this.stamina + (this.isMoving ? 14 : 22) * dt);
    }

    // Update lightweight rolling behavior metrics (exponential decay, zero allocations)
    const decayFast = Math.exp(-dt * 0.25);
    const decaySlow = Math.exp(-dt * 0.14);
    this.sigMoveKeyPresses *= decayFast;
    this.sigDirectionChanges *= decayFast;
    this.sigStartStops *= Math.exp(-dt * 0.2);
    this.sigQuickTurns *= decayFast;
    this.sigLookBehinds *= decaySlow;

    if (
      (moveForward !== 0 && this.prevMoveF !== 0 && moveForward !== this.prevMoveF) ||
      (moveRight !== 0 && this.prevMoveR !== 0 && moveRight !== this.prevMoveR)
    ) {
      this.sigDirectionChanges = Math.min(8, this.sigDirectionChanges + 1);
    }
    if (moveForward !== 0) this.prevMoveF = moveForward;
    if (moveRight !== 0) this.prevMoveR = moveRight;

    if (this.isMoving !== this.prevMovingState) {
      this.sigStartStops = Math.min(10, this.sigStartStops + 1);
      this.prevMovingState = this.isMoving;
    }

    const sprintTarget = this.isSprinting ? 1 : 0;
    this.sigSprintLoad += (sprintTarget - this.sigSprintLoad) * (1 - Math.exp(-dt * 0.24));

    this.quickTurnDebounce = Math.max(0, this.quickTurnDebounce - dt);
    this.lookBehindDebounce = Math.max(0, this.lookBehindDebounce - dt);
    let dyaw = ((this.yaw - this.prevSampleYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (dyaw < -Math.PI) dyaw += Math.PI * 2;
    this.prevSampleYaw = this.yaw;

    const yawSpeed = dt > 0.001 ? Math.abs(dyaw) / dt : 0;
    if (yawSpeed > 2.35 && this.quickTurnDebounce <= 0) {
      this.sigQuickTurns = Math.min(8, this.sigQuickTurns + 1);
      this.quickTurnDebounce = 0.4;
    }

    if (this.isMoving && moveForward > 0 && yawSpeed < 1.1) {
      let hDiff = ((this.yaw - this.referenceHeadingYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (hDiff < -Math.PI) hDiff += Math.PI * 2;
      this.referenceHeadingYaw += hDiff * Math.min(1, dt * 1.4);
    } else {
      let lookDiff = ((this.yaw - this.referenceHeadingYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (lookDiff < -Math.PI) lookDiff += Math.PI * 2;
      if (Math.abs(lookDiff) >= 2.05 && this.lookBehindDebounce <= 0) {
        this.sigLookBehinds = Math.min(6, this.sigLookBehinds + 1);
        this.lookBehindDebounce = 1.1;
        this.referenceHeadingYaw = this.yaw;
      }
    }

    if (!this.isMoving && yawSpeed < 0.35) {
      this.sigStillDuration += dt;
    } else if (this.isMoving) {
      this.sigStillDuration = 0;
    }

    const speed = this.isCrouching ? 2.05 : this.isSprinting ? 5.35 : 3.35;

    let movedDist = 0;
    if (this.isMoving) {
      const prevX = this.position.x;
      const prevZ = this.position.z;
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      const fx = -sin;
      const fz = -cos;
      const rx = cos;
      const rz = -sin;

      let vx = fx * moveForward + rx * moveRight;
      let vz = fz * moveForward + rz * moveRight;
      const len = Math.hypot(vx, vz) || 1;
      vx = (vx / len) * speed * dt;
      vz = (vz / len) * speed * dt;

      this.position.x += vx;
      this.position.z += vz;
      const candidateGround = level.getGroundHeight(this.position.x, this.position.z, this.groundY);
      const activeFloor = level.getFloorFromGroundY(candidateGround);
      level.resolveCircleCollision(this.position, this.radius, activeFloor);
      this.groundY = level.getGroundHeight(this.position.x, this.position.z, this.groundY);
      movedDist = Math.hypot(this.position.x - prevX, this.position.z - prevZ);
    } else {
      this.groundY = level.getGroundHeight(this.position.x, this.position.z, this.groundY);
    }

    // Smooth crouch camera height + subtle head bob
    const targetHeight = this.isCrouching ? 1.05 : 1.62;
    this.lockedHeight = THREE.MathUtils.lerp(
      this.lockedHeight,
      targetHeight,
      1 - Math.exp(-10 * dt)
    );
    this.position.y = this.groundY + this.lockedHeight;

    let bobOffset = 0;
    const isActuallyMoving = this.isMoving && movedDist > 0.001;
    const onStairs = Boolean(level.getStairAtWorld(this.position.x, this.position.z));
    if (isActuallyMoving) {
      const bobRate = this.isSprinting ? 11.5 : this.isCrouching ? 5.5 : 8.0;
      const bobAmp = this.isSprinting ? 0.055 : this.isCrouching ? 0.022 : 0.036;
      this.bobClock += dt * bobRate;
      bobOffset = Math.sin(this.bobClock) * bobAmp;

      this.stepTimer -= dt;
      if (this.stepTimer <= 0) {
        this.stepTimer = this.isSprinting ? 0.30 : this.isCrouching ? 0.60 : 0.45;
        this.onFootstep?.(this.isSprinting, this.isCrouching, onStairs);
      }
    } else {
      this.stepTimer = 0.06;
    }

    this.noiseLevel = !this.isMoving
      ? 0.04
      : this.isCrouching
      ? 0.18
      : this.isSprinting
      ? 0.95
      : 0.48;

    camera.position.set(
      this.position.x,
      this.groundY + this.lockedHeight + bobOffset,
      this.position.z
    );
    camera.rotation.order = 'YXZ';
    camera.rotation.y = this.yaw;
    camera.rotation.x = this.pitch;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    window.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('wheel', this.handleWheel);
  }
}
