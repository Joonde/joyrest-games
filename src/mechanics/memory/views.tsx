import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useServerNow } from "../../components/live/useServerNow";
import { clock } from "../../data";
import type { PlayerViewProps, ViewProps } from "../types";
import {
  answerMs,
  directions,
  introMs,
  read,
  replyOf,
  slotAt,
  words,
  type Reply,
  type Settings,
  type Tilt,
  type Input,
} from "./logic";
import { TiltReader, type Reading } from "./tilt";
import "./memory.css";

const accents = { L: "#66f1c4", T: "#ffca81", R: "#c2a3ff", F: "#78cdff" };
const arrows = { L: "←", T: "↓", R: "→", F: "↑" };
const rotations = { L: -28, R: 28, F: 10, T: -10 };
const style = (d: Tilt) => ({ "--light": accents[d], "--roll": rotations[d] + "deg" }) as CSSProperties;
export function Shape({ direction: d }: { direction: Tilt }) {
  return (
    <div aria-hidden className={"jr-mem-icon jr-mem-" + d} style={style(d)}>
      <div className="jr-mem-phone" />
      <b>{arrows[d]}</b>
    </div>
  );
}
export function Chain({
  pattern,
  active = -1,
  reveal = false,
  moves,
}: {
  pattern: Tilt[];
  active?: number;
  reveal?: boolean;
  moves?: Input[];
}) {
  return (
    <div className="jr-mem-chain">
      {pattern.map((d, i) => {
        const seen = reveal || i === active;
        const judged = moves && reveal;
        return (
          <div
            key={i}
            style={seen ? style(d) : undefined}
            className={"jr-mem-card" + (active === i ? " lit" : "") + (judged ? (moves[i] === d ? " right" : " wrong") : "")}
          >
            <small>0{i + 1}</small>
            {seen ? (
              <>
                <Shape direction={d} />
                <b>{words[d]}</b>
              </>
            ) : (
              <span>?</span>
            )}
            {judged && <em>{moves[i] === d ? "✓" : moves[i] === null ? "Пропуск" : words[moves[i]!]}</em>}
          </div>
        );
      })}
    </div>
  );
}
export function Screen({ session, content }: ViewProps<Settings>) {
  const r = read(session.state.result),
    phase = r?.phase;
  const now = useServerNow(60, phase === "show" || phase === "play");
  const elapsed = now - (session.state.startedAt ?? now),
    at = r ? slotAt(r, elapsed) : -1;
  const settings = r?.settings ?? content;
  const playing = phase === "play",
    show = phase === "show";
  const len = r?.pattern.length ?? 3;
  const active = at >= 0 && at < len;
  const timer = playing && active ? 1 - ((elapsed - introMs) % (settings.seconds * 1000)) / (settings.seconds * 1000) : 0;
  const rows = r?.rows.slice().sort((a, b) => b.delta - a.delta) ?? [];
  const title = !r
    ? "Запомни движение"
    : phase === "pause"
      ? "Пауза"
      : phase === "score"
        ? "Результаты"
        : show
          ? at < 0
            ? "Приготовьтесь"
            : active
              ? "Запоминайте"
              : "Ваш ход"
          : at < 0
            ? "Вспоминайте"
            : active
              ? "Повторите по памяти"
              : "Время вышло";
  return (
    <div className="jr-mem jr-mem-screen">
      <div className="jr-mem-top">
        <span>
          JoyRest <i>Play</i>
        </span>
        <b>{r ? "Раунд " + r.number + " / " + settings.rounds : "Тренировка"}</b>
      </div>
      <h1>{title}</h1>
      <p>
        {!r || phase === "pause"
          ? settings.profile === "tap"
            ? "Нажимайте кнопки в нужном порядке"
            : "После наклона возвращайте телефон в центр"
          : show
            ? "Сначала смотрите, потом повторяйте"
            : playing
              ? active
                ? "Один жест на каждом шаге"
                : "Дождитесь сигнала ведущего"
              : "Сверьте порядок движений"}
      </p>
      {playing ? (
        <div className="jr-mem-recall">
          <strong>{active ? "Шаг " + (at + 1) + " из " + len : at < 0 ? "На старт" : "Готово"}</strong>
          <div className="jr-mem-meter">
            <div style={{ width: timer * 100 + "%" }} />
          </div>
          <div className="jr-mem-dots">
            {r!.pattern.map((_, i) => (
              <span key={i} className={i === at ? "now" : i < at ? "past" : ""}>
                {i + 1}
              </span>
            ))}
          </div>
        </div>
      ) : phase === "pause" ? (
        <div className="jr-mem-recall">
          <strong>Будет новая цепочка</strong>
        </div>
      ) : (
        <Chain pattern={r?.pattern ?? ["L", "T", "R"]} active={show ? at : -1} reveal={!r || phase === "score"} />
      )}
      {phase === "score" && (
        <div className="jr-mem-results">
          {rows.slice(0, 4).map((x) => (
            <b key={x.pid}>
              {session.leaderboard[x.pid]?.name ?? "Игрок"}　<i>+{x.delta}</i>
            </b>
          ))}
        </div>
      )}
      <div className="jr-mem-footer">
        <span>{settings.profile === "tilt" ? "Наклоны телефона" : "Кнопки"}</span>
        <span>{settings.price} баллов за раунд</span>
      </div>
    </div>
  );
}

const signalText = {
  offline: "Нет сигнала",
  hold: "Держите телефон ровно",
  center: "Вернитесь в центр",
  ready: "Датчик готов",
};
type Sensor = typeof DeviceMotionEvent & { requestPermission?: () => Promise<string> };
export function Player({ session, content, role, pid, myAnswer, sending, onAnswer }: PlayerViewProps<Settings, Reply>) {
  const { step, startedAt, result } = session.state;
  const r = read(result),
    phase = r?.phase,
    profile = (r?.settings ?? content).profile;
  const member = role === "member";
  const eligible = !member && (!r || r.seats.includes(pid));
  const motion = profile === "tilt" && eligible;
  const now = useServerNow(55, phase === "play" || motion);
  const started = startedAt ?? now;
  const playing = phase === "play" && eligible;
  const reader = useRef(new TiltReader());
  const [listening, setListening] = useState(false);
  const [hint, setHint] = useState("");
  const [signal, setSignal] = useState<Reading["signal"]>("offline");
  const [practice, setPractice] = useState<Tilt | null>(null);
  const [, redraw] = useState(0);
  const attempt = useRef({ step: -1, moves: [] as Input[], lastSlot: -1, interrupted: false, sent: false });
  const onTilt = useRef<(d: Tilt) => void>(() => {});
  const slot = playing && r ? slotAt(r, now - started) : -1;
  const saved = r && myAnswer ? replyOf(myAnswer.value, r) : null;
  const active = attempt.current;
  useEffect(() => {
    if (session.id !== "preview") void clock.sync().catch(() => undefined);
  }, [session.id]);
  useEffect(() => {
    if (!motion || !listening) return;
    const meter = new TiltReader();
    reader.current = meter;
    const listener = (e: DeviceMotionEvent) => {
      const v = e.accelerationIncludingGravity;
      if (v && v.x !== null && v.y !== null && v.z !== null) {
        const x = meter.update([v.x, v.y, v.z], performance.now());
        setSignal(x.signal);
        if (x.gesture) onTilt.current(x.gesture);
      }
    };
    const t = setTimeout(() => {
      if (!meter.live)
        setHint(
          "Нет устойчивых показаний. Держите телефон вертикально экраном к себе. Проверьте разрешение или попросите ведущего включить кнопки.",
        );
    }, 3800);
    window.addEventListener("devicemotion", listener);
    return () => {
      clearTimeout(t);
      window.removeEventListener("devicemotion", listener);
      setListening(false);
      setSignal("offline");
      setHint("");
      setPractice(null);
    };
  }, [motion, listening]);
  useEffect(() => {
    if (!playing || !r) return;
    const a = attempt.current;
    if (a.step !== step) {
      Object.assign(a, {
        step,
        moves: Array(r.pattern.length).fill(null),
        lastSlot: -1,
        interrupted: slot > 0 || document.hidden,
        sent: false,
      });
      reader.current.resetGate();
      redraw((x) => x + 1);
    }
    const hide = () => {
      if (document.hidden && !a.sent) a.interrupted = true;
    };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, [step, playing]);
  async function enable() {
    try {
      if (!window.isSecureContext || typeof DeviceMotionEvent === "undefined") throw Error();
      const api = DeviceMotionEvent as Sensor;
      if (api.requestPermission && (await api.requestPermission()) !== "granted") throw Error();
      setHint("");
      setSignal("hold");
      setListening(true);
    } catch {
      setHint("Нет доступа к движению. Откройте игру по HTTPS в Safari или попросите ведущего выбрать кнопки для всех.");
    }
  }
  function record(d: Tilt) {
    if (
      !playing ||
      !r ||
      !eligible ||
      saved ||
      sending ||
      myAnswer === undefined ||
      active.step !== step ||
      active.sent ||
      active.interrupted
    )
      return;
    const index = slotAt(r, Date.now() + clock.offset() - started);
    if (index < 0 || index >= r.pattern.length || active.moves[index] !== null) return;
    active.moves[index] = d;
    redraw((x) => x + 1);
  }
  onTilt.current = (d) => {
    if (playing) record(d);
    else if (!r || phase === "pause") setPractice(d);
  };
  useEffect(() => {
    if (!r || !playing || active.step !== step || active.sent || saved || myAnswer === undefined || sending) return;
    if (slot >= 0) {
      if (slot > active.lastSlot + 1 || (motion && (!listening || !reader.current.fresh(performance.now()))))
        active.interrupted = true;
      active.lastSlot = slot;
    }
    const last = r.pattern.length - 1;
    if (active.interrupted || slot > last || (slot === last && active.moves[last] !== null)) {
      if (now - started > answerMs(r) + 2200) return;
      active.sent = true;
      onAnswer({ profile, interrupted: active.interrupted, moves: active.moves.slice() });
      redraw((x) => x + 1);
    }
  }, [now, playing, r, slot, saved, step, sending, onAnswer, myAnswer, motion, listening, profile, started, active]);
  const slotDone = active.step === step && active.moves[slot] != null;
  const live = listening && reader.current.fresh(performance.now());
  const wait = !playing && phase !== "score";
  const row = r?.rows.find((x) => x.pid === pid);
  const issue = saved?.interrupted || (active.step === step && active.interrupted);
  return (
    <div className="jr-mem jr-mem-player">
      <div className="jr-mem-top">
        <span>{role === "captain" ? "Капитан" : role === "member" ? "Команда" : "Игрок"}</span>
        <b>{profile === "tap" ? "Кнопки" : "Наклоны"}</b>
      </div>
      {!eligible ? (
        <>
          <h2>{member ? "Отвечает капитан" : "Следующий раунд"}</h2>
          <p>{member ? "Помогите команде запомнить порядок" : "Вы подключились после показа"}</p>
        </>
      ) : r && phase === "score" ? (
        <>
          <h2>
            {row?.hit ?? 0} из {r.pattern.length} · +{row?.delta ?? 0}
          </h2>
          <p>{row?.hit === r.pattern.length ? "Всё верно!" : "Сверьте свои движения"}</p>
          <Chain pattern={r.pattern} moves={saved?.moves ?? (active.step === step ? active.moves : undefined)} reveal />
        </>
      ) : wait ? (
        <>
          <h2>{phase === "show" ? "Смотрите на экран" : phase === "pause" ? "Попробуем заново" : "Готовы?"}</h2>
          <p>
            {phase === "show"
              ? "Запомните порядок движений"
              : motion
                ? "Держите телефон вертикально, экраном к себе. После каждого наклона вернитесь в центр."
                : "На каждом шаге нажмите одну кнопку. Подсказка исчезнет перед ответом."}
          </p>
          {(!r || phase === "pause") && (
            <>
              <Shape direction={practice ?? "L"} />
              <b>{practice ? "Распознано · " + words[practice] : "Проба без очков"}</b>
            </>
          )}
        </>
      ) : issue ? (
        <>
          <h2>Сигнал прерван</h2>
          <p>Попросите ведущего повторить раунд. Штрафа нет.</p>
        </>
      ) : saved || sending || active.sent ? (
        <>
          <h2>{sending ? "Отправляем…" : saved ? "Ответ принят" : "Нет подтверждения"}</h2>
          {!saved && !sending && active.sent ? (
            r && now - started < answerMs(r) + 2200 ? (
              <button
                type="button"
                onClick={() => onAnswer({ profile, interrupted: active.interrupted, moves: active.moves.slice() })}
              >
                Отправить ещё раз
              </button>
            ) : (
              <p>Попросите ведущего повторить раунд</p>
            )
          ) : (
            <p>Дождитесь общего результата</p>
          )}
        </>
      ) : (
        r && (
          <>
            <h2>
              {slot < 0
                ? "Приготовьтесь"
                : slot >= r.pattern.length
                  ? "Время вышло"
                  : "Шаг " + (slot + 1) + " из " + r.pattern.length}
            </h2>
            {slot >= 0 && slot < r.pattern.length && (
              <>
                <div className="jr-mem-meter">
                  <div
                    style={{
                      width:
                        Math.max(
                          0,
                          100 -
                            (100 * ((now - started - introMs) % (r.settings.seconds * 1000))) / (r.settings.seconds * 1000),
                        ) + "%",
                    }}
                  />
                </div>
                <h3>
                  {slotDone
                    ? "Записано • " + words[active.moves[slot]!]
                    : motion
                      ? "Наклоните телефон"
                      : "Выберите направление"}
                </h3>
                <p>{slotDone ? (motion ? "Вернитесь в центр" : "Дождитесь следующего шага") : "Одно движение за шаг"}</p>
              </>
            )}
          </>
        )
      )}
      {eligible && motion && phase !== "score" && (
        <>
          <p role="status">{live ? signalText[signal] : listening ? hint || "Калибровка • держите ровно" : hint}</p>
          {!listening && !playing && (
            <button type="button" className="jr-mem-primary" onClick={() => void enable()}>
              Включить датчик
            </button>
          )}
          {listening && !playing && phase !== "show" && (
            <button type="button" onClick={() => setListening(false)}>
              Отключить датчик
            </button>
          )}
        </>
      )}
      {eligible && !motion && phase !== "score" && phase !== "show" && !saved && (
        <div className="jr-mem-pad">
          {directions.map((d) => (
            <button
              type="button"
              key={d}
              style={style(d)}
              disabled={
                playing &&
                (slot < 0 ||
                  slot >= r!.pattern.length ||
                  slotDone ||
                  active.sent ||
                  !!issue ||
                  sending ||
                  myAnswer === undefined)
              }
              onClick={() => (playing ? record(d) : setPractice(d))}
            >
              <strong>{arrows[d]}</strong>
              {words[d]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
