import { GameSaveData, KeybindAction, KeybindMap, RadarSize } from '../types';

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

export class SaveSystem {
  static load(): GameSaveData {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SAVE, keybinds: { ...DEFAULT_KEYBINDS } };
      const parsed = JSON.parse(raw) as Partial<GameSaveData>;
      const highest = Math.max(
        1,
        Math.min(5, Number(parsed.highestUnlockedLevel) || 1)
      );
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
        masterVolume:
          typeof parsed.masterVolume === 'number' ? parsed.masterVolume : 0.78,
        musicVolume:
          typeof parsed.musicVolume === 'number' ? parsed.musicVolume : 0.75,
        sfxVolume: typeof parsed.sfxVolume === 'number' ? parsed.sfxVolume : 0.85,
        introSeen: Boolean(parsed.introSeen),
        hasStartedGame:
          Boolean(parsed.hasStartedGame) || completed.length > 0 || highest > 1,
        quality,
        mouseSensitivity: mouseSens,
        radarEnabled: typeof parsed.radarEnabled === 'boolean' ? parsed.radarEnabled : true,
        radarSize,
        keybinds: sanitizeKeybinds(parsed.keybinds),
      };
    } catch {
      return { ...DEFAULT_SAVE, keybinds: { ...DEFAULT_KEYBINDS } };
    }
  }

  static save(data: GameSaveData): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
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
    const nextSector = Math.min(5, levelId + 1);
    const next: GameSaveData = {
      ...data,
      hasStartedGame: true,
      currentSector: nextSector,
      completedLevels: completed,
      highestUnlockedLevel: Math.max(data.highestUnlockedLevel, nextSector),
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
