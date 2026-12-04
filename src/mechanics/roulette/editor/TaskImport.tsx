import { useState } from "react";
import { LIMITS, newTask, RARITIES, type Rarity, type RouletteContent, type RouletteTask } from "../content";

type Row = { title: string; text: string; rarity: Rarity; points?: number };

function parseRows(source: string): { rows: Row[]; errors: string[] } {
  const rows: Row[] = [];
  const errors: string[] = [];
  source.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const columns = line.split("|").map((column) => column.trim());
    const [title, text, rarityInput, pointsInput] = columns;
    const rarity = RARITIES.find((value) => value === rarityInput);
    const points = Number(pointsInput);
    const prefix = `Строка ${index + 1}. `;
    if (columns.length < 3 || columns.length > 4) errors.push(prefix + "Укажите название, текст, редкость и при необходимости очки через вертикальную черту.");
    else if (!title || title.length > LIMITS.title) errors.push(prefix + `Название должно содержать от 1 до ${LIMITS.title} символов.`);
    else if (text && text.length > LIMITS.text) errors.push(prefix + `Текст должен содержать до ${LIMITS.text} символов.`);
    else if (!rarity) errors.push(prefix + "Редкость должна быть common, rare или legendary.");
    else if (pointsInput && (!/^\d+$/.test(pointsInput) || points > LIMITS.maxPoints)) errors.push(prefix + `Очки должны быть целым числом от 0 до ${LIMITS.maxPoints}.`);
    else rows.push({ title, text: text || title, rarity, ...(pointsInput ? { points } : {}) });
  });
  return { rows, errors };
}

export function TaskImport({ content, remaining, onImport }: {
  content: RouletteContent;
  remaining: number;
  onImport: (tasks: RouletteTask[]) => void;
}) {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<string[]>([]);

  function add() {
    const { rows, errors } = parseRows(input);
    if (errors.length || rows.length === 0 || rows.length > remaining) {
      setMessages(errors.length ? errors : [rows.length ? `Осталось мест для заданий: ${remaining}.` : "Вставьте хотя бы одну строку."]);
      return;
    }
    onImport(rows.map((row) => ({ ...newTask(content, "task", row.rarity), ...row })));
    setInput("");
    setMessages([]);
  }

  return (
    <details className="fr-editor__import">
      <summary>Добавить списком</summary>
      <label className="field">
        Задания, по одному на строку
        <textarea rows={4} maxLength={(LIMITS.title + LIMITS.text + 32) * LIMITS.tasks} value={input} onChange={(event) => {
          setInput(event.target.value);
          setMessages([]);
        }} placeholder="Угадай песню | Назовите исполнителя | common | 50" />
      </label>
      <p className="muted small">Название | текст задания | common, rare или legendary | очки. Пустой текст заменится названием, пустые очки — значением для редкости.</p>
      {messages.length > 0 && <ul className="error fr-editor__issues" role="alert">{messages.map((message) => <li key={message}>{message}</li>)}</ul>}
      <button type="button" className="btn btn--secondary" disabled={remaining === 0} onClick={add}>Добавить задания</button>
    </details>
  );
}
