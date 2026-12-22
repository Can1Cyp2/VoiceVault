// Tests for the low-latency audio path (Sound.triggerNow, SamplePool, NoteSampler)
// against a fake expo-audio player, so timing-critical behaviour is covered
// without a device: no seek in front of a clean play(), auto-rewind after a
// clip ends, round-robin voice choice, LRU eviction, and dispose safety.

type Listener = (status: any) => void;

class MockPlayer {
  isLoaded = true;
  currentStatus = { isLoaded: true };
  volume = 1;
  loop = false;
  play = jest.fn();
  pause = jest.fn();
  remove = jest.fn();
  seekTo = jest.fn(() => Promise.resolve());
  listeners: Listener[] = [];
  addListener = jest.fn((_event: string, cb: Listener) => {
    this.listeners.push(cb);
    return { remove: () => (this.listeners = this.listeners.filter((l) => l !== cb)) };
  });
  emit(status: any) {
    this.listeners.forEach((l) => l(status));
  }
}

const mockPlayers: MockPlayer[] = [];

jest.mock("expo-audio", () => ({
  // plain functions (not jest.fn) so restoreMocks in the jest config can't blank them
  createAudioPlayer: () => {
    const p = new MockPlayer();
    mockPlayers.push(p);
    return p;
  },
  getRecordingPermissionsAsync: () => Promise.resolve({}),
  requestRecordingPermissionsAsync: () => Promise.resolve({}),
  setAudioModeAsync: () => Promise.resolve(),
}));

import { Audio } from "../../app/util/audio";
import { NoteSampler, SamplePool } from "../../app/util/samplePool";

const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  mockPlayers.length = 0;
});

describe("Sound.triggerNow", () => {
  const load = async () => {
    const sound = new Audio.Sound();
    await sound.loadAsync(1, { autoRewind: true });
    return { sound, player: mockPlayers[mockPlayers.length - 1] };
  };

  it("plays a clean sound with no seek in front of it", async () => {
    const { sound, player } = await load();
    sound.triggerNow();
    expect(player.seekTo).not.toHaveBeenCalled();
    expect(player.play).toHaveBeenCalledTimes(1);
  });

  it("restarts a sound that is still playing", async () => {
    const { sound, player } = await load();
    sound.triggerNow();
    sound.triggerNow();
    expect(player.seekTo).toHaveBeenCalledWith(0);
    expect(player.play).toHaveBeenCalledTimes(2);
  });

  it("rewinds itself when the clip finishes so the next hit needs no seek", async () => {
    const { sound, player } = await load();
    sound.triggerNow();
    expect(sound.isDirty).toBe(true);

    player.emit({ didJustFinish: true });
    expect(player.seekTo).toHaveBeenCalledTimes(1);
    await flush();
    expect(sound.isDirty).toBe(false);

    player.seekTo.mockClear();
    sound.triggerNow();
    expect(player.seekTo).not.toHaveBeenCalled();
  });

  it("does not start again when rewound after finishing (Android keeps its play intent)", async () => {
    const { sound, player } = await load();
    // Like ExoPlayer: play intent survives the end of a clip, and a seek back
    // from the end resumes playback unless the player was paused first.
    let playIntent = false;
    let restarts = 0;
    player.play.mockImplementation(() => void (playIntent = true));
    player.pause.mockImplementation(() => void (playIntent = false));
    player.seekTo.mockImplementation(() => {
      if (playIntent) restarts += 1;
      return Promise.resolve();
    });

    sound.triggerNow();
    player.emit({ didJustFinish: true });
    await flush();
    expect(restarts).toBe(0);

    sound.triggerNow(); // still plays normally on the next hit
    expect(playIntent).toBe(true);
  });

  it("does not mark the sound clean if it was re-triggered during the rewind", async () => {
    const { sound, player } = await load();
    sound.triggerNow();
    player.emit({ didJustFinish: true });
    sound.triggerNow(); // struck again before the rewind resolved
    await flush();
    expect(sound.isDirty).toBe(true);
  });

  it("changes generation on trigger and stop", async () => {
    const { sound } = await load();
    const g0 = sound.generation;
    sound.triggerNow();
    const g1 = sound.generation;
    await sound.stopAsync();
    expect(g1).not.toBe(g0);
    expect(sound.generation).not.toBe(g1);
    expect(sound.isDirty).toBe(false);
  });

  it("does not mark the sound clean if it was struck again while stopping", async () => {
    const { sound } = await load();
    sound.triggerNow();
    const stopping = sound.stopAsync();
    sound.triggerNow(); // struck again before the stop's seek resolved
    await stopping;
    expect(sound.isDirty).toBe(true);
  });

  it("stops listening for the end of the clip once unloaded", async () => {
    const { sound, player } = await load();
    await sound.unloadAsync();
    expect(player.listeners).toHaveLength(0);
    expect(() => sound.triggerNow()).toThrow();
  });
});

describe("SamplePool", () => {
  it("loads the requested number of voices", async () => {
    const pool = await SamplePool.load(1, 3, 1);
    expect(pool.voiceCount).toBe(3);
    expect(mockPlayers).toHaveLength(3);
  });

  it("prefers an idle voice over restarting a busy one", async () => {
    const pool = await SamplePool.load(1, 3, 1);
    pool.trigger();
    pool.trigger();
    pool.trigger();
    // three different players, none restarted via a seek
    expect(mockPlayers.map((p) => p.play.mock.calls.length)).toEqual([1, 1, 1]);
    mockPlayers.forEach((p) => expect(p.seekTo).not.toHaveBeenCalled());
  });

  it("reuses a voice once it has finished and rewound", async () => {
    const pool = await SamplePool.load(1, 2, 1);
    pool.trigger();
    mockPlayers[0].emit({ didJustFinish: true });
    await flush();
    pool.trigger(); // goes to the other (idle) voice
    pool.trigger(); // now voice 0 is idle again
    expect(mockPlayers[0].play).toHaveBeenCalledTimes(2);
    expect(mockPlayers[0].seekTo).toHaveBeenCalledTimes(1); // only the auto-rewind
  });

  it("restarts the next voice when all are busy", async () => {
    const pool = await SamplePool.load(1, 2, 1);
    pool.trigger();
    pool.trigger();
    pool.trigger(); // steals voice 0
    expect(mockPlayers[0].play).toHaveBeenCalledTimes(2);
    expect(mockPlayers[0].seekTo).toHaveBeenCalledWith(0);
  });

  it("warm-up leaves voices silent-then-restored and rewound", async () => {
    const pool = await SamplePool.load(1, 2, 0.8);
    await pool.warmUp(0.8, 1);
    mockPlayers.forEach((p) => {
      expect(p.play).toHaveBeenCalledTimes(1);
      expect(p.pause).toHaveBeenCalled();
      expect(p.volume).toBeCloseTo(0.8);
    });
    expect(pool.isBusy).toBe(false);
  });

  it("does nothing after dispose", async () => {
    const pool = await SamplePool.load(1, 2, 1);
    await pool.dispose();
    expect(pool.trigger()).toBeNull();
    mockPlayers.forEach((p) => expect(p.remove).toHaveBeenCalled());
  });
});

describe("NoteSampler", () => {
  const source = (note: string) => (note.startsWith("X") ? null : 1);

  it("loads a note once even when prepared concurrently", async () => {
    const sampler = new NoteSampler(source);
    await Promise.all([sampler.prepare("C4"), sampler.prepare("C4")]);
    expect(mockPlayers).toHaveLength(1);
    expect(sampler.isReady("C4")).toBe(true);
  });

  it("returns null for notes without a sample", async () => {
    const sampler = new NoteSampler(source);
    expect(await sampler.play("X1")).toBeNull();
    expect(sampler.hasSource("X1")).toBe(false);
  });

  it("plays a loaded note synchronously with no seek", async () => {
    const sampler = new NoteSampler(source);
    await sampler.prepare("C4");
    const voice = await sampler.play("C4");
    expect(voice).not.toBeNull();
    expect(mockPlayers[0].play).toHaveBeenCalledTimes(1);
    expect(mockPlayers[0].seekTo).not.toHaveBeenCalled();
  });

  it("evicts the least recently used idle note past maxLoaded", async () => {
    const sampler = new NoteSampler(source, { maxLoaded: 2 });
    await sampler.prepare("C4");
    await sampler.prepare("D4");
    await sampler.prepare("C4"); // touch C4, so D4 is now oldest
    await sampler.prepare("E4");
    expect(sampler.isReady("C4")).toBe(true);
    expect(sampler.isReady("D4")).toBe(false);
    expect(sampler.isReady("E4")).toBe(true);
  });

  it("never evicts a note that is still sounding", async () => {
    const sampler = new NoteSampler(source, { maxLoaded: 1 });
    await sampler.play("C4"); // C4 is now playing
    await sampler.prepare("D4");
    expect(sampler.isReady("C4")).toBe(true);
  });

  it("plays a new note even when every loaded note is still sounding", async () => {
    const sampler = new NoteSampler(source, { maxLoaded: 1 });
    await sampler.play("C4");
    expect(await sampler.play("D4")).not.toBeNull();
    expect(sampler.isReady("D4")).toBe(true);
  });

  it("discards loads that finish after dispose, and stays usable", async () => {
    const sampler = new NoteSampler(source);
    const pending = sampler.prepare("C4");
    await sampler.dispose();
    expect(await pending).toBeNull();
    expect(sampler.isReady("C4")).toBe(false);

    // A later prepare (remount / strict-mode effect re-run) works normally
    const again = await sampler.prepare("C4");
    expect(again).not.toBeNull();
    expect(sampler.isReady("C4")).toBe(true);
  });
});
