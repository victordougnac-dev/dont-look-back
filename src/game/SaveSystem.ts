import { GameSaveData, KeybindAction, KeybindMap, RadarSize, TouchControlsMode } from '../types';
import { crazyGames } from '../services/CrazyGamesService';

const STORAGE_KEY = 'dont_look_back_save_v1';

export const DEFAULT_KEYBINDS: KeybindMap = {
  moveForward: 'KeyW',
  moveBackward: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  sprint: 'ShiftLeft',
  crouch: 'KeyC',
  interact: 'KeyE',
  pause: 'Escape',
};

export function formatKeyCode(code: string): string {
  if (!code) return '---';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map: Record<string, string> = {
    ShiftLeft: 'L-SHIFT',
    ShiftRight: 'R-SHIFT',
    ControlLeft: 'L-CTRL',
    ControlRight: 'R-CTRL',
    AltLeft: 'L-ALT',
    AltRight: 'R-ALT',
    Space: 'SPACE',
    Escape: 'ESC',
    ArrowUp: 'UP',
    ArrowDown: 'DOWN',
    ArrowLeft: 'LEFT',
    ArrowRight: 'RIGHT',
    Tab: 'TAB',
    Enter: 'ENTER',
  };
  return map[code] || code.toUpperCase();
}

const DEFAULT_SAVE: GameSaveData = {
  highestUnlockedLevel: 1,
  currentSector: 1,
  completedLevels: [],
  discoveredNotes: [],
  masterVolume: 0.78,
  musicVolume: 0.75,
  sfxVolume: 0.85,
  introSeen: false,
  hasStartedGame: false,
  quality: 'low',
  mouseSensitivity: 1.0,
  radarEnabled: true,
  radarSize: 'medium',
  touchControls: 'auto',
  deathCount: 0,
  keybinds: { ...DEFAULT_KEYBINDS },
};

const KEYBIND_ACTIONS: KeybindAction[] = [
  'moveForward',
  'moveBackward',
  'moveLeft',
  'moveRight',
  'sprint',
  'crouch',
  'interact',
  'pause',
];

function sanitizeKeybinds(raw: unknown): KeybindMap {
  const out: KeybindMap = { ...DEFAULT_KEYBINDS };
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const action of KEYBIND_ACTIONS) {
      const val = obj[action];
      if (typeof val === 'string' && val.length > 0 && val.length <= 24) {
        out[action] = val;
      }
    }
  }
  return out;
}

function parseSaveJson(raw: string | null): GameSaveData {
  if (!raw) return { ...DEFAULT_SAVE, keybinds: { ...DEFAULT_KEYBINDS } };
  const parsed = JSON.parse(raw) as Partial<GameSaveData>;
  const highest = Math.max(1, Math.min(5, Number(parsed.highestUnlockedLevel) || 1));
  const completed = Array.isArray(parsed.completedLevels)
    ? parsed.completedLevels.filter((n) => typeof n === 'number')
    : [];
  const current = Math.max(
    1,
    Math.min(highest, Number(parsed.currentSector) || (completed.length > 0 ? highest : 1))
  );
  const quality =
    parsed.quality === 'low' || parsed.quality === 'medium' || parsed.quality === 'high'
      ? parsed.quality
      : 'low';
  const radarSize: RadarSize =
    parsed.radarSize === 'small' || parsed.radarSize === 'medium' || parsed.radarSize === 'large'
      ? parsed.radarSize
      : 'medium';
  const touchControls: TouchControlsMode =
    parsed.touchControls === 'auto' ||
    parsed.touchControls === 'on' ||
    parsed.touchControls === 'off'
      ? parsed.touchControls
      : 'auto';
  const mouseSens =
    typeof parsed.mouseSensitivity === 'number'
      ? Math.max(0.35, Math.min(2.4, parsed.mouseSensitivity))
      : 1.0;

  return {
    highestUnlockedLevel: highest,
    currentSector: current,
    completedLevels: completed,
    discoveredNotes: Array.isArray(parsed.discoveredNotes)
      ? parsed.discoveredNotes.filter((s) => typeof s === 'string')
      : [],
    masterVolume: typeof parsed.masterVolume === 'number' ? parsed.masterVolume : 0.78,
    musicVolume: typeof parsed.musicVolume === 'number' ? parsed.musicVolume : 0.75,
    sfxVolume: typeof parsed.sfxVolume === 'number' ? parsed.sfxVolume : 0.85,
    introSeen: Boolean(parsed.introSeen),
    hasStartedGame:
      Boolean(parsed.hasStartedGame) || completed.length > 0 || highest > 1,
    quality,
    mouseSensitivity: mouseSens,
    radarEnabled: typeof parsed.radarEnabled === 'boolean' ? parsed.radarEnabled : true,
    radarSize,
    touchControls,
    deathCount: Math.max(0, Math.floor(Number(parsed.deathCount) || 0)),
    keybinds: sanitizeKeybinds(parsed.keybinds),
  };
}

export class SaveSystem {
  static load(): GameSaveData {
    try {
      const sdkRaw = crazyGames.dataGetItem(STORAGE_KEY);
      if (sdkRaw) {
        return parseSaveJson(sdkRaw);
      }
      const localRaw = localStorage.getItem(STORAGE_KEY);
      if (localRaw) {
        const loaded = parseSaveJson(localRaw);
        // Migrate existing localStorage save into CrazyGames cloud data once available
        crazyGames.dataSetItem(STORAGE_KEY, localRaw);
        return loaded;
      }
      return { ...DEFAULT_SAVE, keybinds: { ...DEFAULT_KEYBINDS } };
    } catch {
      return { ...DEFAULT_SAVE, keybinds: { ...DEFAULT_KEYBINDS } };
    }
  }

  static save(data: GameSaveData): void {
    const serialized = JSON.stringify(data);
    crazyGames.dataSetItem(STORAGE_KEY, serialized);
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota errors in sandboxed frames
    }
  }

  static resetKeybinds(data: GameSaveData): GameSaveData {
    const next: GameSaveData = {
      ...data,
      keybinds: { ...DEFAULT_KEYBINDS },
    };
    this.save(next);
    return next;
  }

  static resetProgress(data: GameSaveData): GameSaveData {
    const next: GameSaveData = {
      ...data,
      highestUnlockedLevel: 1,
      currentSector: 1,
      completedLevels: [],
      discoveredNotes: [],
      hasStartedGame: false,
      introSeen: false,
    };
    this.save(next);
    return next;
  }

  static incrementDeathCount(data: GameSaveData): GameSaveData {
    const next: GameSaveData = {
      ...data,
      deathCount: Math.max(0, data.deathCount) + 1,
    };
    this.save(next);
    return next;
  }

  static markIntroSeen(data: GameSaveData): GameSaveData {
    if (data.introSeen) return data;
    const next: GameSaveData = { ...data, introSeen: true };
    this.save(next);
    return next;
  }

  static markStartedGame(data: GameSaveData, sector = data.currentSector): GameSaveData {
    const next: GameSaveData = {
      ...data,
      hasStartedGame: true,
      currentSector: Math.max(1, Math.min(5, sector)),
    };
    this.save(next);
    return next;
  }

  static markLevelCompleted(data: GameSaveData, levelId: number): GameSaveData {
    const completed = data.completedLevels.includes(levelId)
      ? data.completedLevels
      : [...data.completedLevels, levelId];
    // After beating the final Sector 5, reset currentSector to 1 for a clean replay
    const nextSector = levelId >= 5 ? 1 : Math.min(5, levelId + 1);
    const next: GameSaveData = {
      ...data,
      hasStartedGame: levelId < 5,
      currentSector: nextSector,
      completedLevels: completed,
      highestUnlockedLevel: Math.max(data.highestUnlockedLevel, Math.min(5, levelId + 1)),
    };
    this.save(next);
    return next;
  }

  static recordNote(data: GameSaveData, title: string): GameSaveData {
    if (data.discoveredNotes.includes(title)) return data;
    const next: GameSaveData = {
      ...data,
      discoveredNotes: [...data.discoveredNotes, title],
    };
    this.save(next);
    return next;
  }
}
