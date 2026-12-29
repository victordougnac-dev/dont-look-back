import * as THREE from 'three';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type HorrorPacingState = 'EXPLORATION' | 'STALKING' | 'CHASE';

export type EntityAnimState =
  | 'IDLE'
  | 'DANCE'
  | 'STARE'
  | 'HEAD_TILT'
  | 'SNEAK'
  | 'ALIEN_RUN'
  | 'CHASE'
  | 'DISAPPEAR'
  | 'JUMPSCARE';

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
  | 'CORRIDOR_CHARGE'
  | 'DISAPPEARING_FIGURE'
  | 'THE_HEAD_TURN'
  | 'CORNER_APPEARANCE'
  | 'DISTANT_SILHOUETTE'
  | 'QUICK_CROSSING'
  | 'UNEXPECTED_CROSSING'
  | 'THE_PEEKER'
  | 'PEEKER_DISTANT'
  | 'PEEKER_MISSING_OBSERVER'
  | 'PEEKER_CORNER_CHARGE'
  | 'PEEKER_FALSE_DISAPPEAR'
  | 'DISTANT_OBSERVATION'
  | 'THE_OBSERVER'
  | 'THE_HEAD_NOD'
  | 'BEHIND_YOU'
  | 'THE_FLICKER'
  | 'FALSE_SAFE_ROOM'
  | 'SUDDEN_CLOSE'
  | 'CHASE_INITIATION'
  | 'CORNER_AMBUSH'
  | 'CORNER_AMBUSH_FEINT'
  | 'CORNER_CROUCH';

export type ChaseStyle =
  | 'DIRECT_CHARGE'
  | 'LONG_CORRIDOR_HUNT'
  | 'CORNER_AMBUSH'
  | 'SILENT_PURSUIT'
  | 'FAKE_ESCAPE';

export type DistantSightingOutcome =
  | 'run_at_player'
  | 'run_around_corner'
  | 'peek_another_corridor'
  | 'slow_stalk_approach'
  | 'flicker_corner_reappear'
  | 'observe_then_chase';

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
  floor?: number;
}

export interface StairFlightDef {
  id: string;
  topCell: { gx: number; gz: number };
  dx: -1 | 0 | 1;
  dz: -1 | 0 | 1;
  length: number;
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
  kind: 'battery' | 'fuse' | 'keycard' | 'lore' | 'secret_console';
  position: THREE.Vector3;
  floor?: number;
  collected: boolean;
  mesh?: THREE.Object3D;
  loreTitle?: string;
  loreBody?: string;
  loreCategory?: string;
}

export interface PropCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floor?: number;
}

export interface LoreNoteDef {
  title: string;
  category: 'MEMO' | 'SECURITY LOG' | 'MAINTENANCE' | 'INCIDENT';
  body: string;
}

export interface FluorescentFixture {
  position: THREE.Vector3;
  floor?: number;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  baseEmissive: number;
  flickerTimer: number;
  flickerStrength: number;
  isDead: boolean;
  isBroken?: boolean;
}

export interface LevelDefinition {
  id: number;
  name: string;
  subtitle: string;
  sectorCode: string;
  biome?: 'offices' | 'poolrooms' | 'mall' | 'underground' | 'finale';
  nextSectorLabel?: string;
  grid: string[]; // Floor 0 (Ground / Lower). '#' = wall, '.' = floor, 'W' = shallow pool water, 'S' = spawn, 'E' = exit, 'R' = safe room, 'B' = battery, 'K' = fuse/breaker, 'L' = light, 'P' = patrol, 'N' = lore note, 'G' = generator/control room, 'M' = security monitors/desk, 'H' = shelf/storage, 'D' = locked maintenance door, 'C' = keycard, 'X' = secret containment console, '^'/'v' = stairwell shaft
  upperGrid?: string[]; // Optional Floor 1 (Upper). Uses same symbols; 'v' marks descending stairwell cutout
  floorElevation?: number; // World Y of Floor 1 when upperGrid is defined
  stairs?: StairFlightDef[];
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
  industrialFloor?: boolean;
  loreNotes?: LoreNoteDef[];
  tuning: LevelEntityTuning;
}

export type StressLevel = 'Calm' | 'Alert' | 'Nervous' | 'Panicked';

export interface PlayerBehaviorSignals {
  moveKeyPressRate: number;
  directionChanges: number;
  startStops: number;
  sprintLoad: number;
  quickTurns: number;
  lookBehinds: number;
  stillDuration: number;
}

export interface StressSnapshot {
  score: number; // 0..100 (internal hidden estimate)
  level: StressLevel;
  isStillLong: boolean;
  isNearObjective: boolean;
  isDark: boolean;
  postScareErratic: boolean;
}

export type AnimationIntentCategory =
  | 'Observation'
  | 'UnsettlingMovement'
  | 'Disappearance'
  | 'SuddenAppearance'
  | 'Attack';

export interface EncounterRecord {
  type: ScareEventType;
  timestamp: number;
  noticedMonster: boolean;
  becameChase: boolean;
  playerEscaped: boolean;
  jumpscareOccurred: boolean;
  chaseStyle?: ChaseStyle;
  isNonLethalCloseScare?: boolean;
}

export interface EncounterMetrics {
  distantSightings: number;
  cornerEncounters: number;
  chases: number;
  nonLethalJumpscares: number;
  lethalJumpscares: number;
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
  hasKeycard: boolean;
  notesFound: number;
  inSafeRoom: boolean;
  behaviorSignals?: PlayerBehaviorSignals;
}

export type KeybindAction =
  | 'moveForward'
  | 'moveBackward'
  | 'moveLeft'
  | 'moveRight'
  | 'sprint'
  | 'crouch'
  | 'interact'
  | 'pause';

export type KeybindMap = Record<KeybindAction, string>;

export type RadarSize = 'small' | 'medium' | 'large';

export type TouchControlsMode = 'auto' | 'on' | 'off';

export interface GameSaveData {
  highestUnlockedLevel: number;
  currentSector: number;
  completedLevels: number[];
  discoveredNotes: string[];
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  introSeen: boolean;
  hasStartedGame: boolean;
  quality: 'low' | 'medium' | 'high';
  mouseSensitivity: number;
  radarEnabled: boolean;
  radarSize: RadarSize;
  touchControls: TouchControlsMode;
  deathCount: number;
  keybinds: KeybindMap;
}


