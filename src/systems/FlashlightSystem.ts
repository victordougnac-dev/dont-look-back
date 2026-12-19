import * as THREE from 'three';
import { FlashlightRangeMode, GraphicsQuality } from '../types';

interface RangePreset {
  label: string;
  distance: number;
  angle: number;
  penumbra: number;
  intensity: number;
  drainPerSec: number;
}

const RANGE_PRESETS: Record<FlashlightRangeMode, RangePreset> = {
  CLOSE: {
    label: 'WIDE / SHORT',
    distance: 15,
    angle: Math.PI / 3.8,
    penumbra: 0.65,
    intensity: 28,
    drainPerSec: 0.275,
  },
  BALANCED: {
    label: 'BALANCED',
    distance: 24,
    angle: Math.PI / 5.4,
    penumbra: 0.52,
    intensity: 46,
    drainPerSec: 0.45,
  },
  LONG: {
    label: 'FOCUSED / FAR',
    distance: 35,
    angle: Math.PI / 8.2,
    penumbra: 0.4,
    intensity: 74,
    drainPerSec: 0.725,
  },
};

const RANGE_ORDER: FlashlightRangeMode[] = ['CLOSE', 'BALANCED', 'LONG'];

export class FlashlightSystem {
  readonly spotLight: THREE.SpotLight;
  readonly target: THREE.Object3D;
  readonly closeNavLight: THREE.PointLight;

  isOn = true;
  rangeMode: FlashlightRangeMode = 'BALANCED';
  battery = 100;
  spareBatteries = 1;

  private smoothForward = new THREE.Vector3(0, 0, -1);
  private targetPos = new THREE.Vector3();
  private flickerRemaining = 0;
  private flickerStrength = 0;
  private flickerClock = 0;

  constructor(scene: THREE.Scene, quality: GraphicsQuality) {
    this.spotLight = new THREE.SpotLight(
      0xf8fae8,
      RANGE_PRESETS.BALANCED.intensity,
      RANGE_PRESETS.BALANCED.distance,
      RANGE_PRESETS.BALANCED.angle,
      RANGE_PRESETS.BALANCED.penumbra,
      1.05
    );

    if (quality === 'high') {
      this.spotLight.castShadow = true;
      this.spotLight.shadow.mapSize.set(512, 512);
      this.spotLight.shadow.camera.near = 0.25;
      this.spotLight.shadow.camera.far = 28;
    }

    this.target = new THREE.Object3D();
    this.spotLight.target = this.target;
    scene.add(this.spotLight);
    scene.add(this.target);

    // Subtle dim eye-adaptation navigation light so the game is never completely pitch black
    this.closeNavLight = new THREE.PointLight(0x3a4d3a, 2.4, 5.2, 1.2);
    scene.add(this.closeNavLight);
  }

  toggle(): boolean {
    // Flashlight stays permanently active during gameplay; pressing or calling toggle
    // only tops up a spare battery if depleted.
    this.isOn = true;
    if (this.battery <= 15 && this.spareBatteries > 0) {
      this.useSpareBattery();
    }
    return true;
  }

  cycleRange(direction: 1 | -1 = 1): FlashlightRangeMode {
    const idx = RANGE_ORDER.indexOf(this.rangeMode);
    const nextIdx = (idx + direction + RANGE_ORDER.length) % RANGE_ORDER.length;
    this.rangeMode = RANGE_ORDER[nextIdx];
    return this.rangeMode;
  }

  getRangeLabel(): string {
    return RANGE_PRESETS[this.rangeMode].label;
  }

  getEffectiveDistance(): number {
    if (this.battery <= 0.1) return 7.5;
    return RANGE_PRESETS[this.rangeMode].distance;
  }

  addSpareBattery(count = 1): void {
    this.spareBatteries += count;
    // If current battery is low, partially top up directly for snappy feel
    if (this.battery < 40 && this.spareBatteries > 0) {
      this.useSpareBattery();
    }
  }

  useSpareBattery(): boolean {
    if (this.spareBatteries <= 0 || this.battery >= 98) return false;
    this.spareBatteries--;
    this.battery = Math.min(100, this.battery + 60);
    return true;
  }

  triggerEventFlicker(duration: number, strength = 0.85): void {
    this.flickerRemaining = Math.max(this.flickerRemaining, duration);
    this.flickerStrength = Math.max(this.flickerStrength, strength);
  }

  update(dt: number, camera: THREE.PerspectiveCamera): void {
    this.flickerClock += dt;
    this.isOn = true;
    const preset = RANGE_PRESETS[this.rangeMode];

    // Battery drain at half rate; if empty, consume spare or drop to dim emergency reserve beam
    this.battery = Math.max(0, this.battery - preset.drainPerSec * dt);
    if (this.battery <= 0 && this.spareBatteries > 0) {
      this.useSpareBattery();
    }

    // Update position & slight natural hand-lag aim
    const desiredForward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    this.smoothForward.lerp(desiredForward, 1 - Math.exp(-16 * dt)).normalize();

    this.spotLight.position.copy(camera.position);
    this.spotLight.position.y -= 0.1;
    this.targetPos.copy(camera.position).addScaledVector(this.smoothForward, 8);
    this.target.position.copy(this.targetPos);

    this.closeNavLight.position.copy(camera.position);

    // Apply range preset smoothly
    const targetDistance = this.battery <= 0.1 ? Math.min(12.5, preset.distance * 0.6) : preset.distance;
    this.spotLight.distance = THREE.MathUtils.lerp(this.spotLight.distance, targetDistance, 0.25);
    this.spotLight.angle = THREE.MathUtils.lerp(this.spotLight.angle, preset.angle, 0.25);
    this.spotLight.penumbra = THREE.MathUtils.lerp(this.spotLight.penumbra, preset.penumbra, 0.25);

    let flickerFactor = this.battery <= 0.1 ? 0.34 : 1.0;

    // Low battery sputter
    if (this.battery < 18) {
      const lowRatio = this.battery / 18;
      const sputter = Math.sin(this.flickerClock * 31) * Math.cos(this.flickerClock * 13.5);
      if (sputter > 0.45 + lowRatio * 0.4) {
        flickerFactor *= 0.28;
      } else {
        flickerFactor *= 0.68 + lowRatio * 0.32;
      }
    }

    // Special horror event flickering
    if (this.flickerRemaining > 0) {
      this.flickerRemaining = Math.max(0, this.flickerRemaining - dt);
      const wave =
        Math.sin(this.flickerClock * 43) * Math.sin(this.flickerClock * 19.7);
      if (wave > 0.25) {
        flickerFactor *= 1 - this.flickerStrength * 0.92;
      }
      if (this.flickerRemaining <= 0) {
        this.flickerStrength = 0;
      }
    }

    this.spotLight.intensity = preset.intensity * flickerFactor;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.spotLight);
    scene.remove(this.target);
    scene.remove(this.closeNavLight);
    this.spotLight.dispose();
  }
}
