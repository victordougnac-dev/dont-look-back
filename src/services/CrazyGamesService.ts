interface CrazyGamesSettings {
  muteAudio?: boolean;
  disableChat?: boolean;
}

interface CrazyGamesSystemInfo {
  device?: {
    type?: 'desktop' | 'tablet' | 'mobile';
  };
  os?: {
    name?: string;
  };
  browser?: {
    name?: string;
  };
}

interface CrazyGamesAdCallbacks {
  adStarted?: () => void;
  adFinished?: () => void;
  adError?: (error: unknown, errorData?: unknown) => void;
}

interface CrazyGamesSDKObject {
  environment?: 'crazygames' | 'local' | 'disabled' | 'uninitialized';
  init: () => Promise<void>;
  game?: {
    settings?: CrazyGamesSettings;
    loadingStart?: () => void;
    loadingStop?: () => void;
    gameplayStart?: () => void;
    gameplayStop?: () => void;
    happytime?: () => void;
    reportGameCompletedPercentage?: (pct: number) => void;
    setGameContext?: (context: Record<string, string>) => void;
    clearGameContext?: () => void;
    addSettingsChangeListener?: (cb: (settings: CrazyGamesSettings) => void) => void;
    removeSettingsChangeListener?: (cb: (settings: CrazyGamesSettings) => void) => void;
  };
  ad?: {
    requestAd?: (type: 'midgame' | 'rewarded', callbacks: CrazyGamesAdCallbacks) => void;
    hasAdblock?: () => Promise<boolean>;
  };
  data?: {
    getItem?: (key: string) => string | null;
    setItem?: (key: string, value: string) => void;
    removeItem?: (key: string) => void;
    clear?: () => void;
  };
  user?: {
    isUserAccountAvailable?: boolean;
    systemInfo?: CrazyGamesSystemInfo;
    getUser?: () => Promise<unknown>;
  };
}

declare global {
  interface Window {
    CrazyGames?: {
      SDK?: CrazyGamesSDKObject;
    };
  }
}

export class CrazyGamesService {
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private gameplayActive = false;
  private loadingStarted = false;
  private loadingStopped = false;
  private lastCompletedPct = -1;
  private adblockDetected = false;
  private adInFlight = false;
  private muteListeners: Array<(muted: boolean) => void> = [];
  private settingsListener: ((settings: CrazyGamesSettings) => void) | null = null;
  private sdkMuteAudio = false;

  private get sdk(): CrazyGamesSDKObject | null {
    if (typeof window === 'undefined') return null;
    return window.CrazyGames?.SDK ?? null;
  }

  private get isUsable(): boolean {
    const s = this.sdk;
    if (!s || !this.initialized) return false;
    const env = s.environment;
    return env === 'crazygames' || env === 'local';
  }

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.doInit();
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    const s = this.sdk;
    if (!s || typeof s.init !== 'function') return;

    try {
      // Wait cleanly for SDK initialization, but never stall boot forever if offline/sandboxed
      await Promise.race([
        s.init(),
        new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
      ]);
      const env = s.environment;
      this.initialized = env === 'crazygames' || env === 'local';
      if (!this.isUsable) return;

      this.sdkMuteAudio = Boolean(s.game?.settings?.muteAudio);
      this.notifyMuteListeners();

      if (s.game?.addSettingsChangeListener) {
        this.settingsListener = (next: CrazyGamesSettings) => {
          this.sdkMuteAudio = Boolean(next?.muteAudio);
          this.notifyMuteListeners();
        };
        s.game.addSettingsChangeListener(this.settingsListener);
      }

      if (s.ad?.hasAdblock) {
        void s.ad
          .hasAdblock()
          .then((res) => {
            this.adblockDetected = Boolean(res);
          })
          .catch(() => {
            // Adblock check failure must never disrupt gameplay
          });
      }
    } catch {
      this.initialized = false;
    }
  }

  private notifyMuteListeners(): void {
    for (const cb of this.muteListeners) {
      try {
        cb(this.sdkMuteAudio);
      } catch {
        // ignore listener errors
      }
    }
  }

  isPlatformMuted(): boolean {
    return this.sdkMuteAudio;
  }

  hasAdblock(): boolean {
    return this.adblockDetected;
  }

  onPlatformMuteChange(cb: (muted: boolean) => void): () => void {
    this.muteListeners.push(cb);
    cb(this.sdkMuteAudio);
    return () => {
      this.muteListeners = this.muteListeners.filter((x) => x !== cb);
    };
  }

  getDeviceType(): 'desktop' | 'tablet' | 'mobile' | 'unknown' {
    if (!this.isUsable) return 'unknown';
    const dt = this.sdk?.user?.systemInfo?.device?.type;
    if (dt === 'mobile' || dt === 'tablet' || dt === 'desktop') return dt;
    return 'unknown';
  }

  isMobileOrTablet(): boolean {
    const dt = this.getDeviceType();
    return dt === 'mobile' || dt === 'tablet';
  }

  loadingStart(): void {
    if (this.loadingStarted || !this.isUsable) return;
    this.loadingStarted = true;
    try {
      this.sdk?.game?.loadingStart?.();
    } catch {
      // ignore
    }
  }

  loadingStop(): void {
    if (this.loadingStopped || !this.isUsable) return;
    this.loadingStopped = true;
    try {
      if (!this.loadingStarted) {
        this.loadingStarted = true;
        this.sdk?.game?.loadingStart?.();
      }
      this.sdk?.game?.loadingStop?.();
    } catch {
      // ignore
    }
  }

  gameplayStart(): void {
    if (this.gameplayActive || !this.isUsable) return;
    this.gameplayActive = true;
    try {
      this.sdk?.game?.gameplayStart?.();
    } catch {
      // ignore
    }
  }

  gameplayStop(): void {
    if (!this.gameplayActive || !this.isUsable) return;
    this.gameplayActive = false;
    try {
      this.sdk?.game?.gameplayStop?.();
    } catch {
      // ignore
    }
  }

  happytime(): void {
    if (!this.isUsable) return;
    try {
      this.sdk?.game?.happytime?.();
    } catch {
      // ignore
    }
  }

  reportCompletion(pct: number): void {
    if (!this.isUsable) return;
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    if (clamped <= this.lastCompletedPct) return;
    this.lastCompletedPct = clamped;
    try {
      this.sdk?.game?.reportGameCompletedPercentage?.(clamped);
    } catch {
      // ignore
    }
  }

  setSectorContext(sectorId: number, sectorName: string): void {
    if (!this.isUsable) return;
    try {
      this.sdk?.game?.setGameContext?.({
        sector: String(sectorId),
        name: sectorName,
      });
    } catch {
      // ignore
    }
  }

  clearContext(): void {
    if (!this.isUsable) return;
    try {
      this.sdk?.game?.clearGameContext?.();
    } catch {
      // ignore
    }
  }

  dataGetItem(key: string): string | null {
    if (!this.isUsable || !this.sdk?.data?.getItem) return null;
    try {
      return this.sdk.data.getItem(key);
    } catch {
      return null;
    }
  }

  dataSetItem(key: string, value: string): void {
    if (!this.isUsable || !this.sdk?.data?.setItem) return;
    try {
      this.sdk.data.setItem(key, value);
    } catch {
      // Ignore dataModuleDisabled / size limits gracefully
    }
  }

  requestMidgameAd(handlers: {
    onAdStart?: () => void;
    onAdEnd: () => void;
  }): void {
    if (!this.isUsable || !this.sdk?.ad?.requestAd || this.adInFlight) {
      handlers.onAdEnd();
      return;
    }

    this.adInFlight = true;
    let settled = false;
    let safetyTimer = 0;

    const finish = () => {
      if (settled) return;
      settled = true;
      this.adInFlight = false;
      window.clearTimeout(safetyTimer);
      handlers.onAdEnd();
    };

    // Guard against stalled callbacks if portal ad frame fails silently
    safetyTimer = window.setTimeout(finish, 45000);

    try {
      this.sdk.ad.requestAd('midgame', {
        adStarted: () => {
          this.gameplayStop();
          handlers.onAdStart?.();
        },
        adFinished: () => {
          finish();
        },
        adError: () => {
          finish();
        },
      });
    } catch {
      finish();
    }
  }

  dispose(): void {
    if (this.settingsListener && this.isUsable) {
      try {
        this.sdk?.game?.removeSettingsChangeListener?.(this.settingsListener);
      } catch {
        // ignore
      }
      this.settingsListener = null;
    }
  }
}

export const crazyGames = new CrazyGamesService();
