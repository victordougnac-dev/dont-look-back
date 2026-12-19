import * as THREE from 'three';
import { BuiltLevel } from '../world/LevelBuilder';
import { KeybindAction, KeybindMap } from '../types';
import { DEFAULT_KEYBINDS } from './SaveSystem';

export class PlayerController {
  readonly position = new THREE.Vector3();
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

  private keybinds: KeybindMap = { ...DEFAULT_KEYBINDS };
  private mouseSensitivity = 1.0;

  private onInteract?: () => void;
  private onCycleFlashlightRange?: (dir: 1 | -1) => void;
  private onUseBattery?: () => void;
  private onFootstep?: (sprinting: boolean, crouching: boolean) => void;
  private onPause?: () => void;

  private canvas: HTMLCanvasElement;
  private enabled = false;
  private disablePointerLock = false;

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: {
      onInteract?: () => void;
      onCycleFlashlightRange?: (dir: 1 | -1) => void;
      onUseBattery?: () => void;
      onFootstep?: (sprinting: boolean, crouching: boolean) => void;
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
    this.onPause = callbacks.onPause;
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
      this.isDragging = false;
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
    }
  }

  spawn(pos: THREE.Vector3, yaw = 0): void {
    this.position.set(pos.x, 1.62, pos.z);
    this.yaw = yaw;
    this.pitch = 0;
    this.stamina = 100;
    this.health = 1;
    this.noiseLevel = 0;
  }

  getForward(out = new THREE.Vector3()): THREE.Vector3 {
    out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();
    return out;
  }

  private handleWindowBlur = (): void => {
    this.keys.clear();
    this.isDragging = false;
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
    } else if (
      (code === this.keybinds.pause ||
        (code === 'Escape' && !this.isCodeBoundToAny('Escape', 'pause'))) &&
      !e.repeat
    ) {
      this.onPause?.();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    try {
      window.focus();
      this.canvas.focus({ preventScroll: true });
    } catch {
      // ignore focus restrictions
    }
    this.isDragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    try {
      this.canvas.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore capture issues
    }
    if (
      !this.disablePointerLock &&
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
    this.isDragging = false;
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
    let sens = 0.0024 * this.mouseSensitivity;
    if (document.pointerLockElement === this.canvas) {
      dx = e.movementX;
      dy = e.movementY;
    } else if (this.isDragging) {
      dx = e.clientX - this.lastPointerX;
      dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      sens = 0.0044 * this.mouseSensitivity;
    } else {
      return;
    }

    this.yaw -= dx * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens, -1.32, 1.32);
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

    this.isMoving = moveForward !== 0 || moveRight !== 0;
    this.isCrouching = this.keys.has(this.keybinds.crouch);
    const wantsSprint =
      (this.keys.has(this.keybinds.sprint) ||
        (this.keybinds.sprint === 'ShiftLeft' &&
          this.keys.has('ShiftRight') &&
          !this.isCodeBoundToAny('ShiftRight'))) &&
      this.isMoving &&
      !this.isCrouching;

    if (wantsSprint && this.stamina > 2) {
      this.isSprinting = true;
      this.stamina = Math.max(0, this.stamina - 24 * dt);
    } else {
      this.isSprinting = false;
      this.stamina = Math.min(100, this.stamina + (this.isMoving ? 10 : 18) * dt);
    }

    const speed = this.isCrouching ? 1.95 : this.isSprinting ? 5.1 : 3.25;

    if (this.isMoving) {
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
      level.resolveCircleCollision(this.position, this.radius);
    }

    // Smooth crouch camera height + subtle head bob
    const targetHeight = this.isCrouching ? 1.05 : 1.62;
    this.lockedHeight = THREE.MathUtils.lerp(
      this.lockedHeight,
      targetHeight,
      1 - Math.exp(-10 * dt)
    );

    let bobOffset = 0;
    if (this.isMoving) {
      const bobRate = this.isSprinting ? 11.5 : this.isCrouching ? 5.5 : 8.0;
      const bobAmp = this.isSprinting ? 0.055 : this.isCrouching ? 0.022 : 0.036;
      this.bobClock += dt * bobRate;
      bobOffset = Math.sin(this.bobClock) * bobAmp;

      this.stepTimer -= dt;
      if (this.stepTimer <= 0) {
        this.stepTimer = this.isSprinting ? 0.31 : this.isCrouching ? 0.62 : 0.46;
        this.onFootstep?.(this.isSprinting, this.isCrouching);
      }
    } else {
      this.stepTimer = 0.08;
    }

    this.noiseLevel = !this.isMoving
      ? 0.04
      : this.isCrouching
      ? 0.18
      : this.isSprinting
      ? 0.95
      : 0.48;

    camera.position.set(this.position.x, this.lockedHeight + bobOffset, this.position.z);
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
    window.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('wheel', this.handleWheel);
  }
}
