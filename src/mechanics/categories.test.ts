import { describe, expect, it } from "vitest";
import { categoryOf, groupByCategory } from "./categories";
import { demoGames, mechanics } from "./registry";
import { DEMO_STAGE_DANCE, TRACKING_DANCE } from "./stage/demo";
import { MOTION_DANCES } from "./stage/dances";
import { validateStage } from "./stage/validate";

describe("категории библиотеки", () => {
  it("квиз с треками — музыкальный, без треков — квиз", () => {
    expect(categoryOf({ mechanic: "quiz", content: { questions: [{ kind: "choice", text: "?" }] } })).toBe("quiz");
    expect(categoryOf({ mechanic: "quiz", content: { questions: [{ kind: "open", text: "?", trackId: "t1" }] } })).toBe("music");
    expect(categoryOf({ mechanic: "quiz", content: { questions: [] }, title: "Узнай по нотам: 90-е" })).toBe("music");
    expect(categoryOf({ mechanic: "unknown", content: null })).toBe("other");
  });

  it("у каждой механики свой раздел, не «Другие»", () => {
    for (const m of mechanics) expect(categoryOf({ mechanic: m.id, content: null }), m.id).not.toBe("other");
  });

  it("шаблоны раскладываются по разделам, порядок разделов постоянный", () => {
    const groups = groupByCategory(demoGames);
    expect(groups.map((g) => g.category.id)).toEqual(["tracking", "quiz", "music", "tv", "adventure", "olymp", "cards", "social", "active", "draw"]);
    expect(groups.reduce((n, g) => n + g.games.length, 0)).toBe(demoGames.length);
    expect(groups.find((g) => g.category.id === "music")?.games.map((g) => g.mechanic).sort()).toEqual(["lotto", "quiz"]);
  });

  it("шаблон трекинга использует действующие хореографии, обычный танец остаётся в своём разделе", () => {
    expect(TRACKING_DANCE.content.tiles.map((tile) => tile.motionSong)).toEqual(MOTION_DANCES.map((dance) => dance.key));
    expect(validateStage(TRACKING_DANCE.content)).toEqual([]);
    expect(categoryOf(TRACKING_DANCE)).toBe("tracking");
    expect(categoryOf({ ...DEMO_STAGE_DANCE, mechanic: "stage" })).toBe("active");
    const invalid = { ...TRACKING_DANCE.content, tiles: TRACKING_DANCE.content.tiles.map((tile) => ({ ...tile, motionSong: "missing" })) };
    expect(categoryOf({ mechanic: "stage", content: invalid })).toBe("active");
  });

  it("пустой раздел для первой игры можно показать явно", () => {
    expect(groupByCategory([])).toEqual([]);
    const groups = groupByCategory([], ["tracking"]);
    expect(groups.map(({ category }) => category.id)).toEqual(["tracking"]);
    expect(groups[0]?.games).toEqual([]);
  });
});

describe("«Популярные» над разделами", () => {
  it("по одной игре на слот, в порядке слотов, без караоке и музыкального квиза", async () => {
    const { popularGames } = await import("./categories");
    const g = (id: string, mechanic: string, content: unknown = {}, title = id) => ({ id, mechanic, content, title });
    const list = [
      g("board", "board"),
      g("melody", "quiz", { questions: [] }, "Узнай по нотам"),
      g("quiz", "quiz", { questions: [] }, "Квиз"),
      g("karaoke", "stage", { variant: "karaoke" }),
      g("tracking", "stage", TRACKING_DANCE.content),
      g("dance", "stage", { variant: "dance" }),
      g("lotto", "lotto"),
      g("mafia", "mafia"),
      g("dragon", "dragon"),
      g("mil", "millionaire"),
      g("hundred", "hundred"),
      g("quiz2", "quiz", { questions: [] }, "Ещё квиз"),
    ];
    expect(popularGames(list).map((x) => x.id)).toEqual(["quiz", "lotto", "dragon", "dance", "mil", "board", "hundred"]);
  });

  it("нет игры формата — слот пропускается", async () => {
    const { popularGames } = await import("./categories");
    expect(popularGames([{ mechanic: "board", content: {}, title: "Своя" }]).map((x) => x.title)).toEqual(["Своя"]);
  });
});
