import { Fragment, useEffect, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { HostGate } from "../../components/HostGate";
import { StudioSkeleton } from "../../components/Skeleton";
import { BackButton } from "../../components/BackButton";
import { TopBar } from "../../components/TopBar";
import { GAME_GUIDES as ALL_GUIDES, GUIDE_INTRO, GUIDE_TROUBLE, type GameGuide, type GuideFlow } from "../../core/guide";
import { NO_MANAGED_TEAM_LOBBY } from "../../core/teamFormation";
import { TEAM_GUIDE } from "../../core/teamGuide";
import { getMechanic } from "../../mechanics/registry";
import { HIDDEN_MECHANICS } from "../../mechanics/hidden";
import type { UserProfile } from "../../data";
import { studioActions } from "./Studio";

/** Скрытые пока форматы (`HIDDEN_MECHANICS`) в инструкции не показываем. */
const GAME_GUIDES = ALL_GUIDES.filter((g) => !HIDDEN_MECHANICS.has(g.mechanic));

/**
 * «Как проводить игры» (`/studio/guide`): инструкция для ведущих из `src/core/guide.ts` — схема каждой игры
 * (кнопки пульта и что в этот момент на телефонах), шаги ведущего и игроков, как объяснить гостям.
 * Правило: меняется механика — в том же PR правится её раздел в guide.ts.
 */
export function Guide() {
  return <HostGate skeleton={<StudioSkeleton />}>{(_user, profile) => <GuidePage profile={profile} />}</HostGate>;
}

/** «Показать вопрос» в тексте — плашкой кнопки (и в «Инструкции менеджера»). */
export function rich(text: string): ReactNode {
  const parts = text.split(/(«[^«»]+(?:«[^«»]*»[^«»]*)*»)/g);
  return parts.map((p, i) =>
    p.startsWith("«") && p.endsWith("»") ? (
      <span key={i} className={p.length <= 24 ? "guide-btn guide-btn--short" : "guide-btn"}>
        {p.slice(1, -1)}
      </span>
    ) : (
      <Fragment key={i}>{p}</Fragment>
    ),
  );
}

function Flow({ flow }: { flow: GuideFlow }) {
  return (
    <div className="guide-flow" aria-label="Схема игры">
      <ol className="guide-flow__steps">
        {flow.host.map((h, i) => {
          const phone = flow.phones[i];
          return (
            <li key={i} className={i + 1 === flow.loop.to ? "guide-step is-loop" : "guide-step"}>
              <span className="guide-step__n" aria-hidden="true">
                {i + 1}
              </span>
              <div className="guide-step__host">
                <span className="guide-step__who">Пульт</span>
                <strong>{h.title}</strong>
                <span>{h.text}</span>
              </div>
              {phone && (
                <div className="guide-step__phone">
                  <span className="guide-step__who">Телефоны</span>
                  <strong>{phone.title}</strong>
                  {phone.text && <span>{phone.text}</span>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <p className="guide-flow__loop">
        ↻ После шага {flow.host.length} — снова шаг {flow.loop.to}: {flow.loop.label}
      </p>
      <p className="muted small">{rich(flow.end)}</p>
    </div>
  );
}

function GameSection({ g }: { g: GameGuide }) {
  return (
    <section id={g.mechanic} className="card stack guide-game">
      <h2>
        <span aria-hidden="true">{g.icon}</span> {g.title}
      </h2>
      <p>{rich(g.summary)}</p>
      {getMechanic(g.mechanic)?.supports.teams && !NO_MANAGED_TEAM_LOBBY.has(g.mechanic) && (
        <p className="guide-note">
          <Link to="/studio/guide#teams">Как играть с командами</Link> — сбор гостей, капитаны и действия с пульта.
        </p>
      )}
      <Flow flow={g.flow} />
      <h3>Что делает ведущий</h3>
      <ol className="guide-list">
        {g.host.map((t, i) => (
          <li key={i}>{rich(t)}</li>
        ))}
      </ol>
      {g.notes?.map((t, i) => (
        <p key={i} className="guide-note">
          {rich(t)}
        </p>
      ))}
      {g.tables?.map((t) => (
        <div key={t.title} className="stack stack--tight">
          <h3>{t.title}</h3>
          <div className="guide-table-wrap">
            <table className="guide-table">
              <thead>
                <tr>
                  {t.head.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.rows.map((r) => (
                  <tr key={r[0]}>
                    {r.map((c, i) => (
                      <td key={i}>{rich(c)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <h3>Что делают игроки</h3>
      <ul className="guide-list">
        {g.players.map((t, i) => (
          <li key={i}>{rich(t)}</li>
        ))}
      </ul>
      <blockquote className="guide-say">
        <span className="guide-step__who">Как объяснить гостям за 20 секунд</span>
        {rich(g.explain)}
      </blockquote>
    </section>
  );
}

function TeamGuide() {
  return (
    <section className="card stack guide-game">
      <h2>Как играть с командами</h2>
      <p>Памятка ведущему для одной игры и программы из нескольких блоков.</p>
      {TEAM_GUIDE.map(({ title, steps }) => (
        <div key={title} className="stack stack--tight">
          <h3>{title}</h3>
          <ol className="guide-list">
            {steps.map((step) => <li key={step}>{rich(step)}</li>)}
          </ol>
        </div>
      ))}
      <blockquote className="guide-say">
        <span className="guide-step__who">Что сказать гостям</span>
        Отсканируйте QR-код, напишите имя и нажмите «Играть». Если собираете команды сами, капитан создаёт команду, а остальные в неё вступают.
        Если делимся случайно, подождите распределения. Между играми оставайтесь на этой странице.
      </blockquote>
    </section>
  );
}

export function GuidePage({ profile }: { profile: UserProfile }) {
  const { hash } = useLocation();
  // Выбрали игру (#quiz, в том числе по ссылке из конструктора) — на странице только её раздел.
  const guides = hash === "#roulette" && location.hostname === "test.games.joy-rest.ru" ? ALL_GUIDES : GAME_GUIDES;
  const selected = guides.find((g) => g.mechanic === hash.slice(1));
  const teams = hash === "#teams";
  useEffect(() => {
    if (!hash || selected || teams) return window.scrollTo(0, 0);
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [hash, selected, teams]);
  if (selected || teams) {
    return (
      <main className="page page--wide guide">
        <TopBar title="Как проводить игры" actions={[{ label: "В студию", to: "/studio" }, ...studioActions(profile)]} />
        <BackButton fallback="/studio/guide" />
        {selected ? <GameSection g={selected} /> : <TeamGuide />}
        <BackButton fallback="/studio/guide" />
        <Link className="btn btn--quiet btn--block" to="/studio/guide" replace>
          Все игры
        </Link>
      </main>
    );
  }
  return (
    <main className="page page--wide guide">
      <TopBar title="Как проводить игры" actions={[{ label: "В студию", to: "/studio" }, ...studioActions(profile)]} />
      <BackButton />
      <h2 className="eg-part">🎲 Выберите игру</h2>
      <nav className="card guide-toc" aria-label="Игры">
        <a href="#start" className="guide-toc__item">
          🚀 Перед вечером
        </a>
        <Link to="/studio/guide#teams" className="guide-toc__item">
          👥 Как играть с командами
        </Link>
        {GAME_GUIDES.map((g) => (
          <Link key={g.mechanic} to={`/studio/guide#${g.mechanic}`} className="guide-toc__item">
            {g.icon} {g.title}
          </Link>
        ))}
        <a href="#trouble" className="guide-toc__item">
          🛟 Если что-то пошло не так
        </a>
      </nav>

      <section id="start" className="card stack guide-game">
        <h2>🚀 Перед вечером: общее для всех игр</h2>
        <p>Запустите сессию в студии и покажите гостям QR-код. Ходом игры управляйте с телефона-пульта. Гости следят за заданиями на экране зала или на телефонах, если игра поддерживает режим без экрана.</p>
        {GUIDE_INTRO.map((block) => (
          <div key={block.title} className="stack stack--tight">
            <h3>{block.title}</h3>
            {block.ordered ? (
              <ol className="guide-list">
                {block.items.map((t, i) => (
                  <li key={i}>{rich(t)}</li>
                ))}
              </ol>
            ) : (
              <ul className="guide-list">
                {block.items.map((t, i) => (
                  <li key={i}>{rich(t)}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </section>


      <section id="trouble" className="card stack guide-game">
        <h2>🛟 Если что-то пошло не так</h2>
        <div className="guide-table-wrap">
          <table className="guide-table">
            <thead>
              <tr>
                <th>Что случилось</th>
                <th>Что делать</th>
              </tr>
            </thead>
            <tbody>
              {GUIDE_TROUBLE.map(([what, how]) => (
                <tr key={what}>
                  <td>{what}</td>
                  <td>{rich(how)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted">
          Перед первым вечером с новой игрой откройте её и посмотрите «Предпросмотр игры», потом пройдите <Link to="/studio">репетицию</Link>: тот же пульт и экран, без гостей,
          ничего не записывается.
        </p>
      </section>
      <BackButton />
    </main>
  );
}
