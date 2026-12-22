import { createPitchFilter } from "../../app/util/pitchFilter";

const STEP = 46; // Android's reading interval

const run = (frequencies: number[], filter = createPitchFilter(), start = 0) =>
  frequencies.map((f, i) => filter.push(f, start + i * STEP));

describe("createPitchFilter", () => {
  it("passes a steady note through after two agreeing readings", () => {
    expect(run([220, 220, 220])).toEqual([null, 220, 220]);
  });

  it("drops a single octave error without disturbing the note", () => {
    expect(run([220, 220, 220, 440, 220]).slice(3)).toEqual([null, 220]);
  });

  it("drops scattered noise that never agrees", () => {
    expect(run([100, 900, 300, 1200, 150])).toEqual([null, null, null, null, null]);
  });

  it("moves to a genuinely new note once three readings agree", () => {
    const out = run([220, 220, 220, 440, 440, 440, 440]);
    expect(out.slice(3)).toEqual([null, null, 440, 440]);
  });

  it("follows a gradual slide without dropouts", () => {
    const slide = Array.from({ length: 24 }, (_, i) => 220 * 2 ** (i / 48)); // 25 cents a reading
    const out = run(slide).slice(1);
    expect(out.every((f) => f !== null)).toBe(true);
    expect(out[out.length - 1]!).toBeGreaterThan(slide[20]);
  });

  it("narrows the swing of small wobbles", () => {
    const out = run([220, 220, 226, 214, 220, 226, 214, 220]).slice(4) as number[];
    out.forEach((f) => expect(Math.abs(f - 220)).toBeLessThan(6));
  });

  it("starts over after silence", () => {
    const filter = createPitchFilter();
    run([220, 220, 220], filter);
    expect(run([330, 330], filter, 2000)).toEqual([null, 330]);
  });

  it("ignores invalid readings", () => {
    expect(run([NaN, -1, 0])).toEqual([null, null, null]);
  });
});
