import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { cleanGameTitle, GAME_TITLE_MAX_LENGTH, isValidGameTitle } from "../../core/games";
import { gamesRepo, permissions, roomsAvailable, sessionsRepo, type AuthUser, type GameScope, type UserProfile } from "../../data";
import { HostGate } from "../../components/HostGate";
import { StudioSkeleton } from "../../components/Skeleton";
import { Message } from "../../components/Status";
import { Fold } from "../../components/Fold";
import { TopBar } from "../../components/TopBar";
import { CATEGORIES, categoryOf } from "../../mechanics/categories";
import { newContent, selectableNow, supportedPlayMode } from "../../mechanics/registry";
import { HIDDEN_MECHANICS } from "../../mechanics/hidden";
import { DEMO_ROULETTE_RAW } from "../../mechanics/roulette/demo";
import { DEFAULT_THEME_ID } from "../../themes/registry";

export function NewGame() {
  return (
    <HostGate skeleton={<StudioSkeleton />}>
      {(user, profile) => <NewGameForm user={user} profile={profile} />}
    </HostGate>
  );
}

function NewGameForm({ profile }: { user: AuthUser; profile: UserProfile }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const testHost = location.hostname === "test.games.joy-rest.ru";
  const rouletteTemplate = params.get("preview") === "roulette" && (testHost || !HIDDEN_MECHANICS.has("roulette"));
  const scope: GameScope = !rouletteTemplate && params.get("scope") === "agency" ? "agency" : "personal";
  const [title, setTitle] = useState(rouletteTemplate ? (testHost ? "Рулетка судьбы · проверка" : "Рулетка судьбы") : "");
  const selectable = selectableNow({ rooms: roomsAvailable, program: Boolean(sessionsRepo.program) });
  const [mechanic, setMechanic] = useState(selectable[0]?.id ?? "quiz");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!permissions.canCreateGame(profile, scope, profile.uid)) {
    return <Message title="Нет доступа">Игры библиотеки JoyRest создаёт администратор агентства.</Message>;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const clean = cleanGameTitle(title);
    if (!isValidGameTitle(clean)) {
      setError("Введите название игры.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const format = rouletteTemplate ? "roulette" : mechanic;
      const id = await gamesRepo.create({
        scope,
        ownerId: profile.uid,
        title: clean,
        mechanic: format,
        themeId: DEFAULT_THEME_ID,
        ageRating: "0+",
        playMode: supportedPlayMode(format, "solo"),
        content: rouletteTemplate ? DEMO_ROULETTE_RAW : newContent(format),
      });
      navigate(`/studio/games/${id}`, { replace: true });
    } catch {
      setError("Не удалось создать игру. Проверьте интернет и попробуйте снова.");
      setBusy(false);
    }
  }

  const back = scope === "agency" ? "/studio?tab=agency" : "/studio";

  return (
    <main className="page">
      <TopBar title={rouletteTemplate ? "Рулетка судьбы" : "Новая игра"} actions={[{ label: "В студию", to: back }]} />
      <form className="card" onSubmit={onSubmit}>
        <h2>{rouletteTemplate ? (testHost ? "Шаблон для проверки" : "Готовый шаблон") : scope === "agency" ? "В библиотеку JoyRest" : "В мои игры"}</h2>
        {rouletteTemplate && <p className="muted small">Готовая командная игра. После создания откройте «Предпросмотр игры» или запустите её с гостями.</p>}
        <label className="field">
          Название
          <input
            required
            maxLength={GAME_TITLE_MAX_LENGTH}
            autoComplete="off"
            placeholder="Например, Свадьба Ани и Миши"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {!rouletteTemplate && (
          <fieldset>
            <legend>Формат игры</legend>
            <p className="muted small">Выбрано: {selectable.find((m) => m.id === mechanic)?.title}. Форматы собраны по разделам — коснитесь раздела.</p>
            {CATEGORIES.map((c) => {
              // «Мероприятие из блоков» и игры в игровой комнате — только на своём сервере.
              const list = selectable.filter((m) => categoryOf({ mechanic: m.id, content: null }) === c.id);
              if (list.length === 0) return null;
              const chosen = list.find((m) => m.id === mechanic);
              return (
                <Fold key={c.id} title={`${c.icon} ${c.title}`} value={chosen ? `✓ ${chosen.title}` : `${list.length}`} open={Boolean(chosen)}>
                  {list.map((m) => (
                    <label key={m.id} className="choice">
                      <input type="radio" name="mechanic" checked={mechanic === m.id} onChange={() => setMechanic(m.id)} />
                      <span className="choice__text">
                        <span className="choice__title">{m.title}</span>
                        <span className="choice__hint">{m.hint}</span>
                      </span>
                    </label>
                  ))}
                </Fold>
              );
            })}
          </fieldset>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="btn btn--block" type="submit" disabled={busy}>
            {busy ? "Создаём…" : "Создать игру"}
          </button>
          <Link className="btn btn--secondary btn--block" to={back}>
            Отмена
          </Link>
        </div>
      </form>
    </main>
  );
}
