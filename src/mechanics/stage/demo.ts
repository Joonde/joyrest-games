// Шаблоны «Танцуй как звезда» и «Караоке на поле» для «Библиотеки JoyRest»: плитки без видео — ведущий в копии
// игры вставляет ссылки на танцевальные ролики и караоке (YouTube, VK Видео, Rutube) или выбирает файлы на ноутбуке.
import { parseStage, type StageContent, type StageVariant } from "./content";
import { MOTION_DANCES } from "./dances";

type Row = [string, Array<[number, string, string, string]>];

// [очки, кто/против кого, трек, задание]; «vs:…» — батл.
const DANCE: Row[] = [
  ["Активные", [
    [100, "a1", "", "Повторяйте движения за экраном"],
    [200, "m2", "", "Два мужчины — синхронно!"],
    [300, "w3", "", "Три девушки в линию"],
    [400, "m2w2", "", "Две пары, меняйтесь местами на припеве"],
    [500, "team", "", "Вся команда — кто громче и веселее"],
  ]],
  ["Медленные", [
    [100, "m1w1", "", "Медленный танец пары"],
    [200, "w1", "", "Соло: плавно и красиво"],
    [300, "m1", "", "Мужское соло — покорите зал"],
    [400, "m1w2", "", "Один кавалер и две дамы"],
    [500, "a4", "", "Четвёрка: вальс по кругу"],
  ]],
  ["Джаз-дэнс", [
    [100, "w2", "", "Свинг: шаги и хлопки"],
    [200, "a2", "", "Бродвей: шляпы воображаемые, улыбки настоящие"],
    [300, "m3", "", "Чарльстон — три джентльмена"],
    [400, "team-w", "", "Девушки команды — кабаре"],
    [500, "m2w3", "", "Финал мюзикла: впятером"],
  ]],
  ["Батлы", [
    [100, "vs:m-w", "", "30 секунд на каждого, повторяйте и импровизируйте"],
    [200, "vs:w-w", "", "Кто точнее за экраном"],
    [300, "vs:pair-pair", "", "Пара на пару"],
    [400, "vs:2w-2m", "", "Девушки против парней"],
    [500, "vs:team-team", "", "Команда на команду — весь зал судит"],
  ]],
];

const KARAOKE: Row[] = [
  ["Хиты", [
    [100, "a1", "", "Поёт один — команда подпевает"],
    [200, "w1", "", "Женское соло"],
    [300, "m1", "", "Мужское соло"],
    [400, "a3", "", "Трио"],
    [500, "team", "", "Вся команда хором"],
  ]],
  ["Дуэты", [
    [100, "m1w1", "", "Дуэт: он и она"],
    [200, "w2", "", "Две подруги"],
    [300, "m2", "", "Два друга"],
    [400, "m2w2", "", "Две пары — на два голоса"],
    [500, "m1w4", "", "Солист и бэк-вокал"],
  ]],
  ["Народные и застольные", [
    [100, "a2", "", "Душевно, по-нашему"],
    [200, "team-w", "", "Девушки команды"],
    [300, "team-m", "", "Мужчины команды"],
    [400, "a5", "", "Пятеро у микрофона"],
    [500, "team", "", "Вся команда, зал подпевает"],
  ]],
  ["Батлы", [
    [100, "vs:m-w", "", "Кто перепоёт"],
    [200, "vs:m-m", "", "Мужской вокальный батл"],
    [300, "vs:w-w", "", "Женский вокальный батл"],
    [400, "vs:pair-pair", "", "Дуэт против дуэта"],
    [500, "vs:cap-cap", "", "Капитаны у микрофона"],
  ]],
];

function build(variant: StageVariant, rows: Row[]): StageContent {
  const categories = rows.map(([title], i) => ({ id: `c${i + 1}`, title }));
  const tiles = rows.flatMap(([, list], ci) =>
    list.map(([points, who, title, note], ti) => {
      const battle = who.startsWith("vs:");
      return { id: `t${ci + 1}_${ti + 1}`, cat: `c${ci + 1}`, points, kind: battle ? "battle" : "perform", who: battle ? "a2" : who, vs: battle ? who.slice(3) : "m-w", title, note, video: { source: "none", url: "", name: "" } };
    }),
  );
  return parseStage({ variant, categories, tiles, gift: 50, voteTime: 20 });
}

export const DEMO_STAGE_DANCE = { title: "Танцуй как звезда", content: build("dance", DANCE) };
export const DEMO_STAGE_KARAOKE = { title: "Караоке на поле", content: build("karaoke", KARAOKE) };

export const TRACKING_DANCE = {
  title: "Танцуй как звезда с трекингом",
  mechanic: "stage",
  themeId: "dancefloor",
  ageRating: "0+",
  playMode: "teams",
  content: parseStage({
    variant: "dance",
    categories: [{ id: "motion", title: "Танцы с телефоном" }],
    tiles: MOTION_DANCES.map((dance, index) => ({
      id: dance.key,
      cat: "motion",
      points: (index + 1) * 100,
      kind: "perform",
      who: `a${dance.dancers}`,
      title: dance.title,
      motionSong: dance.key,
    })),
    gift: 0,
  }),
} as const;
