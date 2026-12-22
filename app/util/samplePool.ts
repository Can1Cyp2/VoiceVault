// app/util/samplePool.ts
//
// Low-latency playback for short samples (metronome clicks, piano notes).
//
// The slow path for one-shot audio is "load a player, then play it" on every
// hit, or "await a seek, then play" on every hit. Both put native round-trips
// in front of the sound. These helpers keep players loaded, rewound and warm so
// a trigger is a single synchronous play() call.

import { Audio } from "./audio";

// Players only need to report back when a clip ends (auto-rewind), so a slow
// status interval keeps a pile of idle players from flooding the JS thread.
const POOL_STATUS_INTERVAL_MS = 1000;

/**
 * A few identical players for one sample, played round-robin so overlapping
 * hits (fast subdivisions, long decays) don't cut each other off.
 */
export class SamplePool {
  private cursor = 0;
  private disposed = false;

  private constructor(private readonly voices: Audio.Sound[]) {}

  static async load(
    source: any,
    voiceCount: number,
    volume: number
  ): Promise<SamplePool> {
    const voices: Audio.Sound[] = [];
    try {
      for (let i = 0; i < Math.max(1, voiceCount); i++) {
        const sound = new Audio.Sound();
        voices.push(sound);
        await sound.loadAsync(source, {
          volume,
          updateIntervalMillis: POOL_STATUS_INTERVAL_MS,
          autoRewind: true,
        });
      }
    } catch (error) {
      await Promise.all(voices.map((v) => v.unloadAsync().catch(() => {})));
      throw error;
    }
    return new SamplePool(voices);
  }

  get voiceCount(): number {
    return this.voices.length;
  }

  /** True while any voice is mid-clip. */
  get isBusy(): boolean {
    return this.voices.some((v) => v.isDirty);
  }

  /**
   * Play the sample now. Prefers an idle (rewound) voice so the hit starts with
   * no seek; if every voice is busy the next one in line is restarted.
   * Returns the voice that was triggered.
   */
  trigger(volume?: number): Audio.Sound | null {
    if (this.disposed) return null;
    const count = this.voices.length;

    let chosen = -1;
    for (let i = 0; i < count; i++) {
      const index = (this.cursor + i) % count;
      if (!this.voices[index].isDirty) {
        chosen = index;
        break;
      }
    }
    if (chosen === -1) chosen = this.cursor;
    this.cursor = (chosen + 1) % count;

    const voice = this.voices[chosen];
    try {
      if (volume !== undefined) void voice.setVolumeAsync(volume);
      voice.triggerNow();
      return voice;
    } catch {
      // Voice was unloaded under us (screen closing); nothing to play.
      return null;
    }
  }

  setVolume(volume: number): void {
    this.voices.forEach((v) => {
      void v.setVolumeAsync(volume).catch(() => {});
    });
  }

  /**
   * Silent play-through of every voice so the first audible hit doesn't pay
   * the cold-start cost of the native audio pipeline. Restores `volume` after.
   */
  async warmUp(volume: number, durationMs: number): Promise<void> {
    await Promise.all(
      this.voices.map(async (voice) => {
        try {
          await voice.setVolumeAsync(0);
          voice.triggerNow();
          await new Promise((resolve) => setTimeout(resolve, durationMs));
          await voice.stopAsync();
        } catch {
          // Best effort: a failed warm-up must not stop the sample working.
        } finally {
          void voice.setVolumeAsync(volume).catch(() => {});
        }
      })
    );
  }

  /** Stop every voice (rewinds them so they are ready to trigger again). */
  async stopAll(): Promise<void> {
    await Promise.all(this.voices.map((v) => v.stopAsync().catch(() => {})));
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await Promise.all(this.voices.map((v) => v.unloadAsync().catch(() => {})));
  }
}

type NoteSamplerOptions = {
  /** Most notes kept loaded at once; the least recently used are evicted. */
  maxLoaded?: number;
  /** Players per note (2+ lets a re-strike overlap the previous ring-out). */
  voicesPerNote?: number;
};

/**
 * Lazily loads piano-note samples into SamplePools and keeps the most recently
 * used ones ready, so pressing a key is a play() call rather than a file load.
 */
export class NoteSampler {
  private readonly pools = new Map<string, SamplePool>(); // insertion order = LRU
  private readonly loading = new Map<string, Promise<SamplePool | null>>();
  private readonly maxLoaded: number;
  private readonly voicesPerNote: number;
  // Bumped by dispose(). Loads that started before it are thrown away, and the
  // sampler stays usable afterwards (it just reloads lazily), so a remount or
  // React strict-mode effect re-run can't leave it permanently dead.
  private epoch = 0;

  constructor(
    private readonly getSource: (note: string) => any | null | undefined,
    options: NoteSamplerOptions = {}
  ) {
    this.maxLoaded = options.maxLoaded ?? 24;
    this.voicesPerNote = options.voicesPerNote ?? 1;
  }

  isReady(note: string): boolean {
    return this.pools.has(note);
  }

  hasSource(note: string): boolean {
    return !!this.getSource(note);
  }

  /** Load a note's sample ahead of time. Safe to call repeatedly. */
  prepare(note: string): Promise<SamplePool | null> {
    const ready = this.pools.get(note);
    if (ready) {
      this.touch(note, ready);
      return Promise.resolve(ready);
    }

    const inFlight = this.loading.get(note);
    if (inFlight) return inFlight;

    const source = this.getSource(note);
    if (!source) return Promise.resolve(null);

    const epoch = this.epoch;
    const promise = SamplePool.load(source, this.voicesPerNote, 1)
      .then(async (pool) => {
        if (epoch !== this.epoch) {
          await pool.dispose();
          return null;
        }
        this.pools.set(note, pool);
        this.evict(note);
        return pool;
      })
      .catch((error) => {
        console.warn("[NoteSampler] Failed to load note:", note, error);
        return null;
      })
      .finally(() => {
        if (this.loading.get(note) === promise) this.loading.delete(note);
      });

    this.loading.set(note, promise);
    return promise;
  }

  /**
   * Play a note. When it is already loaded this is synchronous apart from the
   * returned promise; otherwise it loads first. Resolves to the voice playing.
   */
  async play(note: string): Promise<Audio.Sound | null> {
    const ready = this.pools.get(note);
    if (ready) {
      this.touch(note, ready);
      return ready.trigger(1);
    }
    const pool = await this.prepare(note);
    return pool ? pool.trigger(1) : null;
  }

  async stop(note: string): Promise<void> {
    await this.pools.get(note)?.stopAll();
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.pools.values()].map((p) => p.stopAll()));
  }

  async dispose(): Promise<void> {
    this.epoch += 1;
    const pools = [...this.pools.values()];
    this.pools.clear();
    this.loading.clear();
    await Promise.all(pools.map((p) => p.dispose()));
  }

  private touch(note: string, pool: SamplePool): void {
    this.pools.delete(note);
    this.pools.set(note, pool);
  }

  private evict(justLoaded: string): void {
    while (this.pools.size > this.maxLoaded) {
      // Oldest first, skipping anything still sounding and the note that was
      // just loaded (it is about to be played).
      const victim = [...this.pools.entries()].find(
        ([n, p]) => n !== justLoaded && !p.isBusy
      );
      if (!victim) return;
      this.pools.delete(victim[0]);
      void victim[1].dispose();
    }
  }
}
