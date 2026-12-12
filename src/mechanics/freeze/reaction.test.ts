import { it, expect } from "vitest";
import { reactionAt } from "./Reaction";
it("варианты реакции на промах проходят через нейтральную позу", () => {
  expect([0, 440, 815, 820, 1270, 1868, 1870, 2300].map((t) => reactionAt(3, t, true))).toEqual([
    [1, 0],
    [1, 8],
    [1, 0],
    [3, 0],
    [3, 8],
    [3, 0],
    [4, 0],
    [4, 8],
  ]);
  expect(reactionAt(3, 4000, false)).toEqual([3, 8]);
  expect(reactionAt(2, 4000, true)).toEqual([2, 8]);
});
