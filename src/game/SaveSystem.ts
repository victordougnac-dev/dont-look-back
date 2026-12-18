import { GameSaveData } from '../types';

const STORAGE_KEY = 'dont_look_back_save_v1';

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
};

export class SaveSystem {
  static load(): GameSaveData {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SAVE };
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
      };
    } catch {
      return { ...DEFAULT_SAVE };
    }
  }

  static save(data: GameSaveData): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore storage quota errors in sandboxed frames
    }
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
