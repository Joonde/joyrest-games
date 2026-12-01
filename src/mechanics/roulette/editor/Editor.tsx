import { useEffect, useRef, useState } from "react";
import { useConfirm } from "../../../components/ConfirmDialog";
import { Tabs } from "../../../components/Tabs";
import type { EditorProps } from "../../types";
import {
  catalogThemes, KIND_TITLES, LIMITS, newId, newTask, newTheme, POINTERS, RARITIES, RARITY_TITLES, SKINS,
  THEME_ICONS, type BoardMode, type PointerId, type RouletteContent, type RouletteTask, type RouletteTheme, type SkinId,
} from "../content";
import { validateRoulette } from "../validate";
import { TaskFields } from "./TaskFields";
import { TaskImport } from "./TaskImport";
import "./editor.css";

const sections = [
  { id: "content", label: "Содержание" },
  { id: "themes", label: "Темы и задания" },
  { id: "rarity", label: "Редкость и шансы" },
  { id: "wheel", label: "Колесо и эффекты" },
  { id: "rules", label: "Правила и очки" },
] as const;
type Section = (typeof sections)[number]["id"];

const skinNames: Record<SkinId, string> = { royal: "Королевское", olympus: "Олимпийское", neon: "Неоновое", noir: "Нуар" };
const pointerNames: Record<PointerId, string> = {
  arrow: "Стрелка", bottle: "Бутылка", dagger: "Кинжал", sword: "Меч", spear: "Копьё",
  trident: "Трезубец", key: "Ключ", scepter: "Скипетр", quill: "Перо",
};
const iconNames: Record<RouletteTheme["icon"], string> = {
  music: "Музыка", dance: "Танец", film: "Кино", mic: "Микрофон", bolt: "Молния", swords: "Поединок",
  question: "Вопрос", chat: "Разговор", sparkles: "Искры", gift: "Подарок", glass: "Бокал", trophy: "Кубок",
  star: "Звезда", heart: "Сердце", camera: "Камера", book: "Книга",
};
const boardNames: Record<BoardMode, string> = { each: "После каждого хода", rounds: "В конце круга", manual: "По кнопке на пульте" };

export function RouletteEditor({ content, editable, gameTitle, onChange }: EditorProps<RouletteContent>) {
  const [section, setSection] = useState<Section>("content");
  const [themeId, setThemeId] = useState("");
  const [taskId, setTaskId] = useState("");
  const [dialog, confirm] = useConfirm();
  const taskList = useRef<HTMLElement>(null);
  const taskEditor = useRef<HTMLElement>(null);
  const theme = content.themes.find((t) => t.id === themeId) ?? content.themes[0];
  const task = theme?.tasks.find((t) => t.id === taskId) ?? theme?.tasks[0];
  const available = catalogThemes(content);
  const errors = validateRoulette(content);
  const weightsError = errors.some((error) => error.path === "rarity/weights");
  const catalogError = errors.some((error) => error.path === "themes");
  const weightSum = RARITIES.reduce((sum, rarity) => sum + content.weights[rarity], 0);
  const patch = (change: Partial<RouletteContent>) => onChange({ ...content, ...change });

  useEffect(() => {
    const reveal = () => {
      const first = validateRoulette(content)[0];
      if (!first) return;
      const [group, id, , task] = first.path.split("/");
      setSection(group === "rarity" ? "rarity" : "themes");
      if (id && group === "themes") setThemeId(id);
      if (task) setTaskId(task);
    };
    window.addEventListener("joyrest:reveal-issues", reveal);
    return () => window.removeEventListener("joyrest:reveal-issues", reveal);
  }, [content]);

  function updateTheme(change: Partial<RouletteTheme>) {
    if (!theme) return;
    patch({ themes: content.themes.map((t) => t.id === theme.id ? { ...t, ...change } : t) });
  }

  function updateTask(change: Partial<RouletteTask>) {
    if (task && theme) updateTheme({ tasks: theme.tasks.map((t) => t.id === task.id ? { ...t, ...change } : t) });
  }

  function addTasks(tasks: RouletteTask[]) {
    if (!theme || tasks.length + theme.tasks.length > LIMITS.tasks) return;
    updateTheme({ tasks: [...theme.tasks, ...tasks] });
    setTaskId(tasks[0]?.id ?? "");
    showOnPhone(taskEditor);
  }

  return (
    <section className="card fr-editor" aria-label="Конструктор рулетки">
      <h2>Конструктор рулетки</h2>
      <Tabs items={[...sections]} value={section} onChange={(next) => setSection(next)} label="Разделы рулетки" idPrefix="fr" scroll />
      <div id={`fr-panel-${section}`} role="tabpanel" aria-labelledby={`fr-tab-${section}`}>
        {section === "content" && (
          <fieldset className="fr-editor__fields" disabled={!editable}>
            <p><strong>{gameTitle || "Рулетка судьбы"}</strong> · Командная игра с экраном зала</p>
            <label className="field">
              Описание игры
              <textarea rows={3} maxLength={LIMITS.description} value={content.description} onChange={(e) => patch({ description: e.target.value })} />
            </label>
            <p className="small">Тем в каталоге: {available.length}. Кругов: {content.rounds}. Тем на команду: {content.themesPerTeam}.</p>
            <p className={errors.length ? "error" : "success"}>{errors.length ? `Замечаний перед запуском: ${errors.length}` : "Игра готова к запуску."}</p>
          </fieldset>
        )}
        {section === "themes" && (
          <div className="fr-editor__workbench">
            <section className="fr-editor__column">
              <h3>Темы</h3>
              {catalogError && <p className="error edit-issue" tabIndex={-1}>{errors.find((error) => error.path === "themes")?.message}</p>}
              {content.themes.map((t) => (
                <button key={t.id} type="button" className="btn btn--secondary" aria-pressed={t.id === theme?.id} onClick={() => { setThemeId(t.id); setTaskId(""); showOnPhone(taskList); }}>
                  {t.name || "Тема без названия"} · {t.tasks.length}{!t.active && " · выключена"}
                </button>
              ))}
              {editable && <button type="button" className="btn" disabled={content.themes.length >= LIMITS.themes} onClick={() => {
                const created = newTheme();
                patch({ themes: [...content.themes, created] });
                setThemeId(created.id);
                setTaskId("");
                showOnPhone(taskList);
              }}>Добавить тему</button>}
            </section>
            {theme && (
              <>
                <section className="fr-editor__column" ref={taskList}>
                  <h3>Задания темы</h3>
                  <fieldset className="fr-editor__fields" disabled={!editable}>
                    <label className="field">
                      Название темы
                      <input maxLength={LIMITS.themeName} value={theme.name} aria-invalid={errors.some((error) => error.path === `themes/${theme.id}/name`)} onChange={(e) => updateTheme({ name: e.target.value })} />
                    </label>
                    <label className="field">
                      Подпись на колесе
                      <input maxLength={LIMITS.themeShort} value={theme.short} onChange={(e) => updateTheme({ short: e.target.value })} />
                    </label>
                    <label className="field">
                      Значок темы
                      <select value={theme.icon} onChange={(e) => updateTheme({ icon: e.target.value as RouletteTheme["icon"] })}>
                        {THEME_ICONS.map((icon) => <option key={icon} value={icon}>{iconNames[icon]}</option>)}
                      </select>
                    </label>
                    <label className="fr-editor__check"><input type="checkbox" checked={theme.active} onChange={(e) => updateTheme({ active: e.target.checked })} /> Тема включена</label>
                  </fieldset>
                  {theme.tasks.map((t) => (
                    <button key={t.id} type="button" className="btn btn--secondary" aria-pressed={t.id === task?.id} onClick={() => { setTaskId(t.id); showOnPhone(taskEditor); }}>
                      {t.title || "Задание без названия"}{!t.active && " · выключено"}
                    </button>
                  ))}
                  {editable && (
                    <>
                      <button type="button" className="btn" disabled={theme.tasks.length >= LIMITS.tasks} onClick={() => addTasks([newTask(content)])}>Добавить задание</button>
                      <TaskImport key={theme.id} content={content} remaining={LIMITS.tasks - theme.tasks.length} onImport={addTasks} />
                      <button type="button" className="btn btn--quiet" onClick={() => confirm({
                        title: "Удалить тему?",
                        text: `«${theme.name || "Тема без названия"}» и все её задания будут удалены из этой игры.`,
                        confirmLabel: "Удалить тему",
                        run: () => patch({ themes: content.themes.filter((t) => t.id !== theme.id) }),
                      })}>Удалить тему</button>
                    </>
                  )}
                </section>
                <section className="fr-editor__column" ref={taskEditor}>
                  <h3>Редактор задания</h3>
                  {task ? (
                    <>
                      <TaskFields key={task.id} task={task} editable={editable} issues={errors.filter((error) => error.path.startsWith(`themes/${theme.id}/tasks/${task.id}/`))} onChange={updateTask} />
                      {editable && (
                        <div className="row">
                          <button type="button" className="btn btn--secondary" disabled={theme.tasks.length >= LIMITS.tasks} onClick={() => addTasks([{ ...task, id: newId("t") }])}>Дублировать</button>
                          <button type="button" className="btn btn--quiet" onClick={() => confirm({
                            title: "Удалить задание?",
                            text: task.title || KIND_TITLES[task.kind],
                            confirmLabel: "Удалить задание",
                            run: () => updateTheme({ tasks: theme.tasks.filter((t) => t.id !== task.id) }),
                          })}>Удалить задание</button>
                        </div>
                      )}
                    </>
                  ) : <p className="muted small">Добавьте задание в тему.</p>}
                </section>
              </>
            )}
          </div>
        )}
        {section === "rarity" && (
          <fieldset className="fr-editor__fields" disabled={!editable}>
            <p className={weightsError ? "fr-editor__status-error" : "muted"}>Сумма шансов: {weightSum} %. Для запуска нужна сумма 100 %.</p>
            <div className="fr-editor__grid">
              {RARITIES.map((rarity, index) => (
                <div key={rarity} className="fr-editor__column">
                  <h3>{RARITY_TITLES[rarity]}</h3>
                  <label className="field">
                    Шанс, %
                    <input type="number" min={0} max={100} value={content.weights[rarity]} aria-invalid={weightsError && index === 0} onChange={(e) => patch({ weights: { ...content.weights, [rarity]: boundedInput(e.currentTarget, 100) } })} />
                  </label>
                  <label className="field">
                    Очки новых заданий
                    <input type="number" min={0} max={LIMITS.maxPoints} value={content.rarityPoints[rarity]} onChange={(e) => patch({ rarityPoints: { ...content.rarityPoints, [rarity]: boundedInput(e.currentTarget, LIMITS.maxPoints) } })} />
                  </label>
                </div>
              ))}
            </div>
            <label className="fr-editor__check"><input type="checkbox" checked={content.noTwoLegendary} onChange={(e) => patch({ noTwoLegendary: e.target.checked })} /> Не выдавать два легендарных задания подряд одной команде</label>
          </fieldset>
        )}
        {section === "wheel" && (
          <fieldset className="fr-editor__fields" disabled={!editable}>
            <p className="muted small">Длительность уже действует в игре. Выбранные вид, указатель и заставка сохраняются для следующих этапов.</p>
            <div className="fr-editor__grid">
              <label className="field">
                Вид колеса
                <select value={content.skin} onChange={(e) => patch({ skin: e.target.value as SkinId })}>
                  {SKINS.map((skin) => <option key={skin} value={skin}>{skinNames[skin]}</option>)}
                </select>
              </label>
              <label className="field">
                Указатель
                <select value={content.pointer} onChange={(e) => patch({ pointer: e.target.value as PointerId })}>
                  {POINTERS.map((pointer) => <option key={pointer} value={pointer}>{pointerNames[pointer]}</option>)}
                </select>
              </label>
              <label className="field">
                Вращение, секунд
                <select value={content.spinSeconds} onChange={(e) => patch({ spinSeconds: Number(e.target.value) })}>
                  {Array.from({ length: LIMITS.maxSpin - LIMITS.minSpin + 1 }, (_, index) => index + LIMITS.minSpin).map((seconds) => <option key={seconds}>{seconds}</option>)}
                </select>
              </label>
            </div>
            <label className="fr-editor__check"><input type="checkbox" checked={content.intro} onChange={(e) => patch({ intro: e.target.checked })} /> Показывать заставку перед заданием</label>
          </fieldset>
        )}
        {section === "rules" && (
          <fieldset className="fr-editor__fields" disabled={!editable}>
            <div className="fr-editor__grid">
              <label className="field">
                Тем на команду
                <select value={content.themesPerTeam} onChange={(e) => patch({ themesPerTeam: e.target.value === "2" ? 2 : 1 })}>
                  <option value="1">Одна</option>
                  <option value="2">Две</option>
                </select>
              </label>
              <label className="field">
                Кругов
                <select value={content.rounds} onChange={(e) => patch({ rounds: Number(e.target.value) })}>
                  {Array.from({ length: LIMITS.maxRounds }, (_, index) => index + 1).map((rounds) => <option key={rounds}>{rounds}</option>)}
                </select>
              </label>
              <label className="field">
                Штраф за пропуск, очков
                <input type="number" min={0} max={LIMITS.maxPoints} value={content.refusePenalty} onChange={(e) => patch({ refusePenalty: boundedInput(e.currentTarget, LIMITS.maxPoints) })} />
              </label>
              <label className="field">
                Когда показывать таблицу
                <select value={content.boardMode} onChange={(e) => patch({ boardMode: e.target.value as BoardMode })}>
                  {Object.entries(boardNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
            </div>
            <p className="muted small">Режим автоматического показа таблицы сохраняется для следующего этапа.</p>
            <label className="fr-editor__check"><input type="checkbox" checked={content.phoneImages} onChange={(e) => patch({ phoneImages: e.target.checked })} /> Показывать изображения на телефонах</label>
            <label className="fr-editor__check"><input type="checkbox" checked={content.adult} onChange={(e) => patch({ adult: e.target.checked })} /> Разрешить задания 18+</label>
          </fieldset>
        )}
      </div>
      {dialog}
    </section>
  );
}

function boundedInput(input: HTMLInputElement, max: number): number {
  return Math.min(max, Math.max(0, Math.round(input.valueAsNumber || 0)));
}

function showOnPhone(target: { current: HTMLElement | null }) {
  if (window.matchMedia("(max-width: 849px)").matches) {
    requestAnimationFrame(() => target.current?.scrollIntoView({ block: "start" }));
  }
}
