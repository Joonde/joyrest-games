import { allDemoGames, mechanics } from "../../src/mechanics/registry";

const excluded = new Set(["mafia", "olymp", "roulette"]);
const games = mechanics.filter((game) => !excluded.has(game.id)).map((game) => {
  const demo = allDemoGames.find((candidate) => candidate.mechanic === game.id);
  return { id: game.id, title: game.title, supports: game.supports, content: demo?.content ?? game.create() };
});
console.log(JSON.stringify(games));
