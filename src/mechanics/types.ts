import type { ComponentType } from "react";
import type { Answer, Game, Participant, Session, SessionChange, SessionState } from "../data/types";
import type { PreviewDriver } from "./preview";

export interface Step {
  id: string;
  /** Есть ли на шаге приём ответов. */
  answerable: boolean;
}

export interface ScoreDelta {
  pid: string;
  delta: number;
}

export interface ValidationError {
  /**
   * Где ошибка: `questions/<id вопроса>/<поле>` или `questions` для игры целиком.
   * Конструктор показывает подсказку рядом с этим местом.
   */
  path: string;
  /** Понятная подсказка: что исправить. */
  message: string;
}

export interface EditorProps<Content> {
  /** id игры: картинки хранятся в games/{gameId}/media. */
  gameId: string;
  /** Тема игры: в ней показывается предпросмотр. */
  themeId: string;
  content: Content;
  onChange: (content: Content) => void;
  /** false — игра из библиотеки JoyRest у ведущего: только просмотр. */
  editable: boolean;
  /** Где лежит игра: в игру библиотеки нельзя ставить личные игры (вечер из блоков). */
  scope?: "agency" | "personal";
  /** Название игры (вечер из блоков называет по нему копии игр блоков). */
  gameTitle?: string;
  /** Возраст из общих настроек игры. */
  gameAgeRating?: Game["ageRating"];
  /**
   * Уйти в другую игру (вечер из блоков → конструктор игры блока): конструктор сначала дожидается, пока правки дошли до
   * сервера, как «← К играм». Нет — обычный переход.
   */
  openGame?: (path: string) => void;
}

export interface ViewProps<Content> {
  session: Session;
  content: Content;
}

/** Кто держит телефон: игрок (solo), капитан команды или участник команды (только смотрит). */
export type PhoneRole = "player" | "captain" | "member";

export interface PlayerViewProps<Content, AnswerValue> extends ViewProps<Content> {
  /** Телефон гостя. */
  participant: Participant;
  /** Кто получает очки: сам игрок или его команда. */
  pid: string;
  role: PhoneRole;
  /** Ответ на текущий шаг: null — ответа нет, undefined — ещё выясняем. */
  myAnswer: { value: unknown } | null | undefined;
  /** Ответ отправляется (нет связи — ждёт в очереди). */
  sending: boolean;
  onAnswer: (value: AnswerValue) => void;
  /** Текст, который капитан выбрал из предложений команды. */
  suggestedText?: { text: string };
  /**
   * Режим команд: свой ответ этого телефона (не за команду) на тот же шаг — один на шаг. Так капитан
   * просит подсказку, а участники голосуют («Помощь зала» в «Миллионе на кону»). В режиме solo — нет.
   */
  personal?: PersonalAnswer;
}

export interface PersonalAnswer {
  /** Свой ответ на текущий шаг: null — нет, undefined — ещё выясняем. */
  value: { value: unknown } | null | undefined;
  sending: boolean;
  send: (value: unknown) => void;
}

/** Что нужно для подсчёта очков, кроме самих ответов. */
export interface ScoreContext {
  state: SessionState;
}

/** Моменты игры со встроенной музыкой (файлы — `BUILTIN_MUSIC` в `sound.ts`). */
/** `dragonLobby` и `dragonBattle` — один трек: громко в лобби, тихо фоном боя (громкость — `BUILTIN_VOLUME`). */
export type MusicMoment = "questionIntro" | "superPick" | "mafiaNight" | "durakTable" | "thinkLow" | "thinkHigh" | "dragonLobby" | "dragonBattle" | "milStart" | "milBed" | "milVote" | "lottoIntro" | "aquaMusic" | "treeMusic" | "boardBed";

/**
 * Действия пульта. На настоящей сессии пишут в базу, в «Репетиции» — меняют сессию в памяти.
 */
export interface SessionControl {
  /** Шаг игры и правки таблицы лидеров одной записью. */
  apply(change: SessionChange): Promise<void>;
  /** Убрать ответы шага («Назад» с открытого вопроса). */
  clearAnswers(step: number): Promise<void>;
  /** Свежие ответы шага с сервера: перед подсчётом очков, чтобы не потерять пришедшие в последнюю секунду. */
  freshAnswers(step: number): Promise<Answer[]>;
  /**
   * Спросить подтверждение и завершить игру. `prepare` — необязательная подготовка после согласия, но до закрытия сессии
   * (у игры в комнате: завершить комнату и записать итоги). Ошибка prepare не закрывает сессию.
   */
  requestFinish(prepare?: () => Promise<void>): void;
}

export interface HostControlsProps<Content> extends ViewProps<Content> {
  /** Ответы на текущий шаг (их слушает только пульт). */
  answers: Answer[];
  /** Все участники: игроки, команды и телефоны команд. */
  participants: Participant[];
  control: SessionControl;
  /** Репетиция: гостей нет, ничего не записывается. */
  rehearsal: boolean;
}

/** Предпросмотр и репетиция игры, которая идёт в игровой комнате («Бубликатор»): своя комната в памяти с тестовыми гостями. */
export interface RoomPreviewProps<Content> {
  content: Content;
  /** `preview` — в конструкторе (игра идёт сама); `rehearsal` — «Репетиция» (кнопки пульта нажимает ведущий). */
  mode: "preview" | "rehearsal";
}

/** Единый интерфейс механики (CLAUDE.md, раздел 6). Ядро знает только его. */
export interface Mechanic<Content, AnswerValue, S extends Step = Step> {
  id: string;
  title: string;
  supports: { solo: boolean; teams: boolean; noScreen: boolean };
  /** Содержимое новой игры. */
  create(): Content;
  /**
   * Сырое содержимое из базы (игра или снимок сессии) → формат механики.
   * Ничего не бросает: неизвестные и битые поля заменяются значениями по умолчанию.
   */
  parse(raw: unknown): Content;
  /** id картинок, на которые ссылается игра: копируются вместе с игрой. */
  mediaIds(content: Content): string[];
  Editor: ComponentType<EditorProps<Content>>;
  /** Широкая страница студии для редактора с несколькими колонками. */
  wideEditor?: boolean;
  ScreenView: ComponentType<ViewProps<Content>>;
  PlayerView: ComponentType<PlayerViewProps<Content, AnswerValue>>;
  HostControls: ComponentType<HostControlsProps<Content>>;
  steps(content: Content): S[];
  score(step: S, answers: Answer[], context: ScoreContext): ScoreDelta[];
  validate(content: Content): ValidationError[];
  /** Пульт механики сам показывает кнопку «Таблица на экран» (общая карточка пульта не нужна). */
  ownPeek?: boolean;
  /**
   * Самостоятельная игра со своим видом («Олимп»): тема зашита (`themeId`), при запуске и в
   * конструкторе нет выбора оформления, на пульте — только «Игра» и «Гости» (без звуков, музыки,
   * слайдов, «+10 секунд», «Наградить сейчас»), экран зала не показывает слайды и общий фон.
   * `finale` — после «Завершить игру» как у остальных игр: на телефоне гостя — итог и дела по шагам (`FinalCard`: карточка для
   * сторис, отзыв, чаевые, канал), на экране зала — слайд «Спасибо» с QR поверх своего финала («Бубликатор», решение владельца
   * 13 ноября 2026). У «Олимпа» нет — его финал целиком свой.
   */
  standalone?: { themeId: string; finale?: boolean };
  /**
   * Музыку экрана зала ведёт сама механика («Бубликатор»: своя музыка полёта по сводке комнаты): встроенная музыка платформы
   * (лобби, перерыв, музыка момента) на её экране не играет. Музыка ведущего с пульта — как обычно.
   */
  ownMusic?: boolean;
  /** На время медиа игры приглушить встроенную музыку и фоновый трек ведущего. */
  takesAudio?: (session: Session, content: Content) => boolean;
  /**
   * Нарисованный фон экрана зала во время игры (Figma AI, `public/covers/art/web/<имя>.webp`), только в базовых
   * темах JoyRest — сезонные и праздничные темы остаются со своим живым фоном. null — без фона.
   */
  art?: (content: Content) => string | null;
  /**
   * Пульт механики сам ведёт к награждению («Закончить и наградить», партии): идёт она почти всё время на этапе
   * `question`, поэтому общая кнопка «Наградить сейчас» (только с `ready`, `reveal`, `board`) не показывается.
   */
  ownAward?: boolean;
  /**
   * Пульт механики сам пишет `state.answered` (голоса, ставки, оценки — не все ответы шага): общий счётчик
   * ответов пульта его не перезаписывает.
   */
  ownAnswered?: boolean;
  /** Встроенная музыка момента на экране зала (заставка вопроса, выбор в суперигре); null — нет. */
  music?: (session: Session, content: Content) => MusicMoment | null;
  /**
   * Жеребьёвка на пульте выбрала участника: сделать его первым ходящим (например, право выбора клетки в
   * «Ставке на знания»). null — в этой игре жребий только объявляется на экране.
   */
  firstTurn?: (session: Session, content: Content, pid: string) => SessionChange | null;
  /** Предпросмотр в конструкторе: игра проходит сама с тестовыми командами (`src/mechanics/preview.ts`). */
  preview?: { driver: PreviewDriver<Content>; teams?: number; limit?: number };
  /**
   * Игра в игровой комнате быстрого канала («Бубликатор»): шагов сессии нет, поэтому вместо водителя `preview` — свой
   * предпросмотр и репетиция с комнатой в памяти (правила те же, что на сервере), экран зала, телефон и пульт — настоящие.
   */
  roomPreview?: ComponentType<RoomPreviewProps<Content>>;
  /**
   * Игра идёт в игровой комнате быстрого канала (только свой сервер). Без комнат (откат на Firebase) её нет в выборе формата
   * и в шаблонах библиотеки (`selectableNow`, `demoGamesNow` в реестре; аудит 2d, №12).
   */
  room?: boolean;
}

/**
 * Механика в реестре: ядро не знает формат содержимого, поэтому работает с `unknown`
 * и всегда сначала вызывает `parse`, а потом передаёт результат остальным методам.
 */
export type AnyMechanic = Mechanic<unknown, unknown, Step>;
