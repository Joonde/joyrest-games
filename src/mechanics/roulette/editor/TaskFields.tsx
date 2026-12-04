import { useState } from "react";
import { readNumber } from "../../quiz/orderNumber";
import type { ValidationError } from "../../types";
import { BONUS_EFFECTS, DEFAULT_SECONDS, EFFECT_TITLES, KIND_TITLES, LIMITS, parseSeconds, RARITIES, RARITY_TITLES, TASK_KINDS, type RouletteTask } from "../content";

import { TaskMedia, type TaskPatch } from "./TaskMedia";

type Props = {
  gameId: string;
  defaultPoints: number;
  task: RouletteTask;
  editable: boolean;
  issues: ValidationError[];
  onChange: (patch: TaskPatch) => void;
};

export function TaskFields({ gameId, defaultPoints, task, editable, issues, onChange }: Props) {
  const hasIssue = (field: string) => issues.some((error) => error.path.split("/").slice(4).join("/") === field);
  const choice = task.kind === "choice" || task.kind === "speed";
  const order = task.kind === "order";
  const voting = task.kind === "dance" || task.kind === "karaoke";
  const options = [...task.options];
  while (options.length < (order ? LIMITS.minOrder : LIMITS.minOptions)) options.push("");
  const changeOption = (index: number, value: string) => {
    onChange({ options: options.map((option, i) => i === index ? value : option) });
  };

  return (
    <fieldset className="fr-editor__fields" disabled={!editable}>
      <label className="field">
        Название задания
        <input maxLength={LIMITS.title} value={task.title} aria-invalid={hasIssue("title")} onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      <label className="field">
        Текст задания
        <textarea rows={3} maxLength={LIMITS.text} value={task.text} aria-invalid={hasIssue("text")} onChange={(e) => onChange({ text: e.target.value })} />
      </label>
      <div className="fr-editor__grid">
        <label className="field">
          Тип задания
          <select value={task.kind} onChange={(e) => onChange({ kind: e.target.value as RouletteTask["kind"] })}>
            {TASK_KINDS.map((kind) => <option key={kind} value={kind}>{KIND_TITLES[kind]}</option>)}
          </select>
        </label>
        <label className="field">
          Редкость
          <select value={task.rarity} onChange={(e) => onChange({ rarity: e.target.value as RouletteTask["rarity"] })}>
            {RARITIES.map((rarity) => <option key={rarity} value={rarity}>{RARITY_TITLES[rarity]}</option>)}
          </select>
        </label>
        <label className="field">
          Очки задания
          <input type="number" min={0} max={LIMITS.maxPoints} value={task.points} onChange={(e) => onChange({ points: Math.min(LIMITS.maxPoints, Math.max(0, Math.round(e.currentTarget.valueAsNumber || 0))) })} />
        </label>
        <IntegerSeconds key={task.seconds} seconds={task.seconds} onChange={(seconds) => onChange({ seconds })} />
      </div>
      <div className="row">
        <button type="button" className="btn btn--quiet" onClick={() => onChange({ points: defaultPoints })}>Очки по редкости ({defaultPoints})</button>
        <button type="button" className="btn btn--quiet" onClick={() => onChange({ seconds: DEFAULT_SECONDS[task.kind] })}>Время по типу ({DEFAULT_SECONDS[task.kind]} с)</button>
      </div>
      {(choice || order) && (
        <fieldset className="fr-editor__fields">
          <legend>{order ? "Карточки в верном порядке" : "Варианты ответа"}</legend>
          {options.map((option, index) => (
            <div className="fr-editor__option" key={index}>
              <label className="field">
                {order ? "Карточка" : "Вариант"} {index + 1}
                <input maxLength={LIMITS.option} value={option} aria-invalid={hasIssue("options") && !option} onChange={(e) => changeOption(index, e.target.value)} />
              </label>
              {choice && (
                <label className="fr-editor__check">
                  <input type="checkbox" checked={task.correct.includes(index)} aria-invalid={hasIssue("correct") && index === 0} onChange={(e) => onChange({
                    options,
                    correct: e.target.checked ? [...task.correct, index] : task.correct.filter((i) => i !== index),
                  })} />
                  Верный вариант {index + 1}
                </label>
              )}
            </div>
          ))}
          <div className="row">
            <button type="button" className="btn btn--secondary" disabled={options.length >= LIMITS.options} onClick={() => onChange({ options: [...options, ""] })}>Добавить строку</button>
            <button type="button" className="btn btn--quiet" disabled={options.length <= (order ? LIMITS.minOrder : LIMITS.minOptions)} onClick={() => onChange({
              options: options.slice(0, -1), correct: task.correct.filter((i) => i < options.length - 1),
            })}>Убрать последнюю</button>
          </div>
          {choice && (
            <label className="field">
              Если верных вариантов несколько
              <select value={task.choiceMode} onChange={(e) => onChange({ choiceMode: e.target.value === "all" ? "all" : "any" })}>
                <option value="any">Выбрать один из верных</option>
                <option value="all">Выбрать все верные</option>
              </select>
            </label>
          )}
          {order && (
            <label className="fr-editor__check"><input type="checkbox" checked={task.partial} onChange={(e) => onChange({ partial: e.target.checked })} /> Давать часть очков за карточки на своих местах</label>
          )}
        </fieldset>
      )}
      {(task.kind === "open" || task.kind === "buzz") && (
        <label className="field">
          {task.kind === "open" ? "Верные ответы, каждый с новой строки" : "Ответ для ведущего"}
          <textarea rows={3} value={task.answers.join("\n")} aria-invalid={hasIssue("answers")} onChange={(e) => onChange({
            answers: e.target.value.split("\n").slice(0, LIMITS.answers).map((answer) => answer.slice(0, LIMITS.answer)),
          })} />
        </label>
      )}
      {task.kind === "number" && (
        <>
          <NumberAnswer value={task.numberAnswer} invalid={hasIssue("numberAnswer")} onChange={(numberAnswer) => onChange({ numberAnswer })} />
          <label className="field">
            Единица измерения
            <input maxLength={LIMITS.unit} value={task.unit} onChange={(e) => onChange({ unit: e.target.value })} />
          </label>
          <label className="field">
            Начисление очков
            <select value={task.scoring} onChange={(e) => onChange({ scoring: e.target.value === "closest" ? "closest" : "places" })}>
              <option value="closest">За ближайший ответ</option><option value="places">За три ближайших ответа</option>
            </select>
          </label>
        </>
      )}
      {voting && (
        <label className="field">
          Кто оценивает
          <select value={task.rate} onChange={(e) => onChange({ rate: e.target.value === "captains" ? "captains" : "host" })}>
            <option value="host">Ведущий</option><option value="captains">Капитаны других команд</option>
          </select>
        </label>
      )}
      {task.kind === "battle" && (
        <>
          <label className="field">
            Кто выбирает соперника
            <select value={task.opponent} onChange={(e) => onChange({ opponent: e.target.value as RouletteTask["opponent"] })}>
              <option value="captain">Капитан</option><option value="host">Ведущий</option><option value="random">Случайный соперник</option>
            </select>
          </label>
          <label className="field">
            Кто определяет победителя
            <select value={task.judge} onChange={(e) => onChange({ judge: e.target.value as RouletteTask["judge"] })}>
              <option value="host">Ведущий</option><option value="captains">Капитаны других команд</option><option value="hall">Зал, результат вводит ведущий</option>
            </select>
          </label>
        </>
      )}
      {task.kind === "bonus" && (
        <label className="field">
          Бонус
          <select value={task.effect} aria-invalid={hasIssue("effect")} onChange={(e) => {
            const effect = BONUS_EFFECTS.find((kind) => kind === e.target.value);
            if (effect) onChange({ effect });
          }}>
            {BONUS_EFFECTS.map((effect) => <option key={effect} value={effect}>{EFFECT_TITLES[effect]}</option>)}
          </select>
        </label>
      )}
      <label className="fr-editor__check"><input type="checkbox" checked={task.active} onChange={(e) => onChange({ active: e.target.checked })} /> Задание включено</label>
      <label className="fr-editor__check"><input type="checkbox" checked={task.adult} onChange={(e) => onChange({ adult: e.target.checked })} /> Задание 18+</label>
      <label className="fr-editor__check"><input type="checkbox" checked={task.alcohol} onChange={(e) => onChange({ alcohol: e.target.checked })} /> Задание с напитком</label>
      <label className="fr-editor__check"><input type="checkbox" checked={task.sport} onChange={(e) => onChange({ sport: e.target.checked })} /> Спортивное задание</label>
      {(task.alcohol || task.sport) && (
        <label className="field">
          Безопасная альтернатива
          <input maxLength={LIMITS.alt} value={task.alt} aria-invalid={hasIssue("alt")} onChange={(e) => onChange({ alt: e.target.value })} />
        </label>
      )}
      <label className="field">
        Заметка ведущему
        <textarea rows={2} maxLength={LIMITS.note} value={task.note} onChange={(e) => onChange({ note: e.target.value })} />
      </label>
      <TaskMedia gameId={gameId} task={task} editable={editable} hasIssue={hasIssue} onChange={onChange} />
      {issues.length > 0 && (
        <ul className="fr-editor__issues error edit-issue" tabIndex={-1}>
          {issues.map((error) => <li key={error.path}>{error.message}</li>)}
        </ul>
      )}
    </fieldset>
  );
}

function IntegerSeconds({ seconds, onChange }: { seconds: number; onChange: (seconds: number) => void }) {
  const [input, setInput] = useState(String(seconds));
  return (
    <label className="field">
      Время, секунд
      <input type="number" min={0} max={LIMITS.maxSeconds} value={input} onChange={(e) => setInput(e.target.value)} onBlur={(e) => {
        const value = parseSeconds(e.currentTarget.valueAsNumber, seconds);
        setInput(String(value));
        if (value !== seconds) onChange(value);
      }} />
      <span className="muted small">0 для задания без таймера. С таймером от {LIMITS.minSeconds} до {LIMITS.maxSeconds} с.</span>
    </label>
  );
}

function NumberAnswer({ value, invalid, onChange }: { value: number | null; invalid: boolean; onChange: (value: number | null) => void }) {
  const [text, setText] = useState(() => value === null ? "" : String(value).replace(".", ","));
  return (
    <label className="field">
      Верное число
      <input inputMode="decimal" maxLength={LIMITS.answer} value={text} aria-invalid={invalid} onChange={(event) => {
        const input = event.target.value;
        setText(input);
        onChange(readNumber(input));
      }} />
    </label>
  );
}
