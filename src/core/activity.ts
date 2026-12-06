export const ACTIVITY_DAYS = 20;

export const ACTIVITY_CATEGORIES = {
  accounts: "Аккаунты",
  clients: "Клиенты",
  events: "Мероприятия",
  notices: "Уведомления",
  games: "Игры и сессии",
  faults: "Сбои",
} as const;
export type ActivityCategory = keyof typeof ACTIVITY_CATEGORIES;

export const ACTIVITY_SURFACES = { host: "Пульт", screen: "Экран зала", play: "Телефон гостя", vote: "Голосование" } as const;
export type ActivitySurface = keyof typeof ACTIVITY_SURFACES;

export const ACTIVITY_ACTIONS = {
  login: "Вход в студию",
  logout: "Выход из студии",
  password: "Смена пароля",
  accountCreate: "Добавление сотрудника",
  accountAccess: "Изменение прав сотрудника",
  accountActive: "Изменение доступа к аккаунту",
  accountProfession: "Изменение профессии сотрудника",
  accountReset: "Сброс пароля сотрудника",
  clientSave: "Сохранение карточки клиента",
  clientStatus: "Изменение статуса клиента",
  clientTake: "Назначение себя ответственным за клиента",
  clientArchive: "Архивация клиента",
  clientRestore: "Возврат клиента из архива",
  eventSave: "Сохранение мероприятия",
  eventPrepaid: "Отметка о предоплате",
  eventAccept: "Подтверждение мероприятия",
  eventDecline: "Отказ ведущего",
  eventCancel: "Отмена мероприятия",
  eventRestore: "Восстановление мероприятия",
  eventTake: "Смена ответственного за мероприятие",
  eventHeld: "Отметка о проведении мероприятия",
  eventRefund: "Запрос возврата предоплаты",
  eventRefundDone: "Отметка о возврате оплаты",
  eventRest: "Отметка об остатке оплаты",
  eventOvertime: "Отметка о доплате за продление",
  eventDelete: "Удаление мероприятия",
  noticeHide: "Скрытие уведомления",
  noticeRestore: "Возврат уведомления",
  gameCreate: "Создание игры",
  gameEdit: "Сохранение игры",
  gameDelete: "Удаление игры",
  sessionCreate: "Открытие игровой сессии",
  sessionPhase: "Смена состояния сессии",
  sessionFinish: "Завершение сессии",
  roomCommand: "Команда пульта",
  gameRequest: "Ошибка игрового запроса",
  script: "Ошибка скрипта",
  promise: "Необработанная ошибка в браузере",
  resource: "Сбой загрузки игрового модуля",
  offline: "Устройство потеряло связь",
} as const;
export type ActivityAction = keyof typeof ACTIVITY_ACTIONS;

export const ACTIVITY_FAULTS = ["script", "promise", "resource", "offline"] as const;
export const ACTIVITY_ERROR_NAMES = ["Error", "TypeError", "ReferenceError", "SyntaxError", "RangeError", "NetworkError", "ChunkLoadError"] as const;
export const ACTIVITY_ASSET = /^\/assets\/[A-Za-z0-9_-]{1,60}-[A-Za-z0-9_-]{8}\.js$/;
export const ACTIVITY_ID = /^[A-Za-z0-9_\-]{1,160}$/;
export const ACTIVITY_SESSION_CODE = /^\d{6}$/;

export interface ActivityEntry {
  id: string;
  at: number;
  category: ActivityCategory;
  action: ActivityAction;
  actorId: string | null;
  actorName: string | null;
  subjectId: string | null;
  sessionCode: string | null;
  requestId: string;
  status: number | null;
  surface: ActivitySurface | null;
  detail: string | null;
  location: string | null;
  browser: string | null;
  version: string;
}

export interface ActivityPage {
  entries: ActivityEntry[];
  people: Array<{ id: string; name: string }>;
  next: string | null;
}
