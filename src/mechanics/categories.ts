// Категории игр в библиотеке: чтобы не листать длинный список, игры собраны в разделы, раздел
// раскрывается касанием. Категория выводится из механики (квиз с треками — музыкальный), в базе
// ничего не хранится: новая игра сама попадает в свой раздел.
import { trackIds, parseContent as parseQuiz } from "./quiz/content";
import { parseStage } from "./stage/content";

export type CategoryId = "evening" | "quiz" | "music" | "tv" | "adventure" | "olymp" | "cards" | "social" | "active" | "tracking" | "draw" | "other";

export interface Category {
  id: CategoryId;
  title: string;
  icon: string;
  hint: string;
}

/** Порядок разделов на экране. */
export const CATEGORIES: Category[] = [
  { id: "evening", title: "Мероприятия из блоков", icon: "🎉", hint: "Несколько игр подряд по одному коду: общий счёт вечера и победители блоков" },
  { id: "tracking", title: "Интерактивные игры с трекингом", icon: "◎", hint: "Движения телефона, игры на память и танцы" },
  { id: "quiz", title: "Квизы", icon: "🧠", hint: "Вопросы на экране, ответы на телефонах" },
  { id: "music", title: "Музыкальные", icon: "🎵", hint: "«Узнай по нотам», музыкальное лото" },
  { id: "tv", title: "Телешоу", icon: "📺", hint: "«Ставка на знания», «Миллион на кону», «Что скажет большинство», «Гонка на выживание»" },
  { id: "adventure", title: "Приключения и настолки", icon: "🎲", hint: "Настолка, шашки, «Бой с драконом»" },
  { id: "olymp", title: "Олимп", icon: "⚡", hint: "Ролевые истории про греческих богов: «Вечная зима», «Метка Тёмного мира»" },
  { id: "cards", title: "Карточные и кости", icon: "🃏", hint: "«Мафия», «Шпион», «Убежище», «Дурак», «Кости лжеца», «Правда или действие»" },
  { id: "social", title: "Знакомство и общение", icon: "🤝", hint: "«Давайте знакомиться» — игры, чтобы узнать друг друга" },
  { id: "active", title: "Танцы и активные", icon: "💃", hint: "Танцуй как звезда и караоке на поле, танцевальный батл" },
  { id: "draw", title: "Раскраски на перерыв", icon: "🎨", hint: "«Аквариум» и «Ёлка»: гости раскрашивают на телефонах, рисунки оживают на экране" },
  { id: "other", title: "Другие игры", icon: "✨", hint: "Всё остальное" },
];

const BY_MECHANIC: Record<string, CategoryId> = {
  quiz: "quiz",
  wager: "quiz",
  lotto: "music",
  board: "tv",
  millionaire: "tv",
  hundred: "tv",
  survival: "tv",
  quest: "adventure",
  roulette: "adventure",
  checkers: "adventure",
  dragon: "adventure",
  olymp: "olymp",
  dance: "active",
  bublikator: "active",
  matryoshka: "active",
  stage: "active",
  mafia: "cards",
  spy: "cards",
  durak: "cards",
  freeze: "tracking",
  memory: "tracking",
  truth: "cards",
  perudo: "cards",
  wine: "cards",
  bunker: "cards",
  story: "social",
  aquarium: "draw",
  evening: "evening",
};

/** Квиз про музыку: в названии мелодия, песни, музыка (шаблон «Узнай по нотам» — ещё без треков). */
const MUSIC_TITLE = /мелод|музык|песн|хит|по нотам/i;

/** Раздел игры: квиз с треками или про музыку по названию — музыкальный («Узнай по нотам»). */
export function categoryOf(game: { mechanic: string | null; content: unknown; title?: string }): CategoryId {
  if (game.mechanic === "stage") {
    const stage = parseStage(game.content);
    if (stage.variant === "dance" && stage.tiles.some((tile) => tile.motionSong !== null)) return "tracking";
  }
  const id = BY_MECHANIC[game.mechanic ?? ""] ?? "other";
  if (id === "quiz" && (MUSIC_TITLE.test(game.title ?? "") || trackIds(parseQuiz(game.content)).length > 0)) return "music";
  return id;
}

/** Игры по разделам в порядке CATEGORIES. Пустой раздел можно показать для создания первой игры. */
export function groupByCategory<T extends { mechanic: string | null; content: unknown; title?: string }>(games: T[], includeEmpty: readonly CategoryId[] = []): Array<{ category: Category; games: T[] }> {
  const groups = new Map<CategoryId, T[]>();
  for (const g of games) {
    const id = categoryOf(g);
    groups.set(id, [...(groups.get(id) ?? []), g]);
  }
  return CATEGORIES.filter((c) => groups.has(c.id) || includeEmpty.includes(c.id)).map((c) => ({ category: c, games: groups.get(c.id) ?? [] }));
}

/**
 * «Популярные» — над разделами библиотеки (решение владельца 16 октября 2026): самые востребованные форматы по одной
 * игре в этом порядке. Слот берёт первую подходящую игру библиотеки; нет такой — слот пропускается. Игры остаются и в
 * своих разделах.
 */
export const POPULAR_SLOTS: Array<{ title: string; match: (g: { mechanic: string | null; content: unknown; title?: string }) => boolean }> = [
  { title: "Квиз", match: (g) => g.mechanic === "quiz" && categoryOf(g) === "quiz" },
  { title: "Музыкальное лото", match: (g) => g.mechanic === "lotto" },
  { title: "Бой с драконом", match: (g) => g.mechanic === "dragon" },
  { title: "Танцуй как звезда", match: (g) => g.mechanic === "stage" && variantOf(g.content) !== "karaoke" && categoryOf(g) === "active" },
  { title: "Миллион на кону", match: (g) => g.mechanic === "millionaire" },
  { title: "Ставка на знания", match: (g) => g.mechanic === "board" },
  { title: "Что скажет большинство", match: (g) => g.mechanic === "hundred" },
];

function variantOf(content: unknown): unknown {
  return typeof content === "object" && content !== null ? (content as { variant?: unknown }).variant : undefined;
}

/** Игры для блока «Популярные»: по одной на слот, без повторов, в порядке слотов. */
export function popularGames<T extends { mechanic: string | null; content: unknown; title?: string }>(games: T[]): T[] {
  const picked: T[] = [];
  for (const slot of POPULAR_SLOTS) {
    const game = games.find((g) => !picked.includes(g) && slot.match(g));
    if (game) picked.push(game);
  }
  return picked;
}
