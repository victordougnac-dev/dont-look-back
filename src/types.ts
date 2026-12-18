import * as THREE from 'three';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type HorrorPacingState = 'EXPLORATION' | 'STALKING' | 'CHASE';

export type EntityAnimState =
  | 'IDLE'
  | 'SNEAK'
  | 'DANCE'
  | 'SPRINT'
  | 'DISAPPEAR'
  | 'SCARE';

export type EntityAIState =
  | 'IDLE'
  | 'PATROL'
  | 'INVESTIGATE'
  | 'OBSERVE'
  | 'STALK'
  | 'CHASE'
  | 'SEARCH'
  | 'DISAPPEAR';

export type ScareEventType =
  | 'DISTANT_SILHOUETTE'
  | 'QUICK_CROSSING'
  | 'THE_PEEKER'
  | 'DISTANT_OBSERVATION'
  | 'BEHIND_YOU'
  | 'THE_FLICKER'
  | 'FALSE_SAFE_ROOM'
  | 'SUDDEN_CLOSE'
  | 'CHASE_INITIATION';

export type FlashlightRangeMode = 'CLOSE' | 'BALANCED' | 'LONG';

export interface LevelEntityTuning {
  level: number;
  patrolSpeed: number;
  sneakSpeed: number;
  chaseSpeed: number;
  sightRange: number;
  hearingRange: number;
  reactionDelay: number;
  chaseDuration: number;
  scareIntensity: number; // 0..1
  stalkAggression: number; // 0..1
  unpredictability: number; // 0..1
  allowedScares: ScareEventType[];
  minScareCooldown: number;
  maxScareCooldown: number;
}

export interface CellCoord {
  gx: number;
  gz: number;
}

export interface ScareSpot {
  id: string;
  type: 'crossing' | 'peeker' | 'silhouette' | 'safe_room';
  position: THREE.Vector3;
  targetPosition?: THREE.Vector3;
  lookAt?: THREE.Vector3;
  triggerRadius: number;
}

export interface CollectibleSpawn {
  id: string;
  kind: 'battery' | 'fuse';
  position: THREE.Vector3;
  collected: boolean;
  mesh?: THREE.Object3D;
}

export interface FluorescentFixture {
  position: THREE.Vector3;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  baseEmissive: number;
  flickerTimer: number;
  flickerStrength: number;
  isDead: boolean;
}

export interface LevelDefinition {
  id: number;
  name: string;
  subtitle: string;
  grid: string[]; // '#' = wall, '.' = floor, 'S' = spawn, 'E' = exit, 'R' = safe room floor, 'B' = battery, 'K' = fuse/objective, 'L' = light, 'P' = patrol point
  cellSize: number;
  wallHeight: number;
  fogColor: number;
  fogDensity: number;
  ambientColor: number;
  ambientIntensity: number;
  wallTint: number;
  floorTint: number;
  ceilingTint: number;
  requiredFuses: number;
  tuning: LevelEntityTuning;
}

export interface PlayerSnapshot {
  position: THREE.Vector3;
  yaw: number;
  forward: THREE.Vector3;
  isMoving: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  noiseLevel: number; // 0..1
  flashlightOn: boolean;
  flashlightRange: FlashlightRangeMode;
  battery: number; // 0..100
  spareBatteries: number;
  stamina: number; // 0..100
  health: number; // 0..3
  fusesCollected: number;
  fusesRequired: number;
  inSafeRoom: boolean;
}
