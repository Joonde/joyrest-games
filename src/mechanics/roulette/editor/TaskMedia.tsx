import { useState } from "react";
import { Fold } from "../../../components/Fold";
import { compressImage, ImageError } from "../../../components/media/compressImage";
import { MediaImage } from "../../../components/media/MediaImage";
import { LibraryVideoPicker, videoSourceLabel, videoSources } from "../../../components/media/libraryVideo";
import { saveLocalVideo } from "../../../components/media/localVideo";
import { TrackTimeline } from "../../../components/music/TrackTimeline";
import { parseClip } from "../../../core/clip";
import { mediaRepo, tracksRepo } from "../../../data";
import { parseAnswerMusic } from "../../quiz/content";
import { LIMITS, type RoulettePicture, type RouletteTask } from "../content";

export type TaskPatch = Partial<RouletteTask> | ((task: RouletteTask) => Partial<RouletteTask>);

interface Props {
  gameId: string;
  task: RouletteTask;
  editable: boolean;
  hasIssue: (field: string) => boolean;
  onChange: (change: TaskPatch) => void;
}

export function TaskMedia({ gameId, task, editable, hasIssue, onChange }: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const pictureType = task.kind === "pictures";
  const issue = hasIssue("pictures") || task.pictures.some((_picture, index) => hasIssue(`pictures/${index}/image`) || hasIssue(`pictures/${index}/answers`));

  function changePicture(index: number, patch: Partial<RoulettePicture>) {
    onChange((current) => ({ pictures: current.pictures.map((item, i) => i === index ? { ...item, ...patch } : item) }));
  }

  async function upload(file: File, index?: number) {
    setLoading(true);
    setError("");
    try {
      const prepared = await compressImage(file);
      const { mediaId, saved } = mediaRepo.upload(gameId, prepared);
      await saved;
      if (index === undefined) onChange({ imageId: mediaId });
      else changePicture(index, { imageId: mediaId });
    } catch (reason) {
      setError(reason instanceof ImageError ? reason.message : "Картинку не удалось сохранить. Проверьте интернет и выберите её ещё раз.");
    } finally {
      setLoading(false);
    }
  }

  async function chooseLocalVideo(file: File) {
    setLoading(true);
    setError("");
    try {
      await saveLocalVideo(task.id, file);
      onChange((current) => current.video.source === "file" ? { video: { ...current.video, name: file.name.slice(0, 120) } } : {});
    } catch {
      setError("Не получилось сохранить видео на этом устройстве.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Fold title="Картинки" value={pictureType ? `${task.pictures.length}` : task.imageId ? "есть" : "нет"} open={issue}>
        <fieldset className="fr-editor__fields" disabled={loading}>
          <ImageField gameId={gameId} imageId={task.imageId} editable={editable} label="Основная картинка" onUpload={(file) => upload(file)} onRemove={() => onChange({ imageId: null })} />
          {task.imageId && (
            <>
              <label className="field">
                Что изображено
                <input maxLength={LIMITS.imageAlt} value={task.imageAlt} onChange={(e) => onChange({ imageAlt: e.target.value })} />
              </label>
              <label className="field">
                Как показать картинку
                <select value={task.imageFit} onChange={(e) => onChange({ imageFit: e.target.value === "cover" ? "cover" : "contain" })}>
                  <option value="contain">Уместить целиком</option><option value="cover">Заполнить область</option>
                </select>
              </label>
            </>
          )}
          {pictureType && (
            <>
              <p className="muted small">Добавьте от {LIMITS.minPictures} до {LIMITS.pictures} картинок и укажите ответы. Команда отвечает отдельно к каждой картинке.</p>
              {task.pictures.map((picture, index) => (
                <fieldset className="fr-editor__column" key={index}>
                  <legend>Картинка {index + 1}</legend>
                  <ImageField gameId={gameId} imageId={picture.imageId} editable={editable} label={`Загрузить картинку ${index + 1}`}
                    invalid={hasIssue(`pictures/${index}/image`)} onUpload={(file) => upload(file, index)} onRemove={() => changePicture(index, { imageId: null })} />
                  <label className="field">
                    Что изображено
                    <input maxLength={LIMITS.imageAlt} value={picture.alt} onChange={(e) => changePicture(index, { alt: e.target.value })} />
                  </label>
                  <PictureAnswers answers={picture.answers} invalid={hasIssue(`pictures/${index}/answers`)} onChange={(answers) => changePicture(index, { answers })} />
                  {editable && <button type="button" className="btn btn--quiet" onClick={() => onChange((current) => ({ pictures: current.pictures.filter((_item, i) => i !== index) }))}>Убрать картинку {index + 1}</button>}
                </fieldset>
              ))}
              {editable && <button type="button" className="btn btn--secondary" aria-invalid={hasIssue("pictures")} disabled={task.pictures.length >= LIMITS.pictures}
                onClick={() => onChange((current) => ({ pictures: [...current.pictures, { imageId: null, alt: "", answers: [] }] }))}>Добавить картинку</button>}
            </>
          )}
        </fieldset>
      </Fold>
      <Fold title="Видео" value={videoSourceLabel(task.video.source)} open={hasIssue("video")}>
        <fieldset className="fr-editor__fields" disabled={loading}>
          <label className="field">
            Источник видео
            <select value={task.video.source} aria-invalid={hasIssue("video") && task.video.source === "server"} onChange={(e) => {
              const source = videoSources().find((item) => item === e.target.value);
              if (source) onChange({ video: { source, url: "", name: "" } });
            }}>
              {videoSources().map((source) => <option key={source} value={source}>{videoSourceLabel(source)}</option>)}
            </select>
          </label>
          {task.video.source === "server" && <LibraryVideoPicker value={task.video.url} editable={editable} onPick={(video) =>
            onChange({ video: { source: "server", url: video.id, name: video.title.slice(0, 120) } })} />}
          {task.video.source === "link" && <label className="field">
            Ссылка на YouTube, VK Видео или Rutube
            <input maxLength={LIMITS.videoUrl} inputMode="url" aria-invalid={hasIssue("video")} value={task.video.url}
              onChange={(e) => onChange({ video: { ...task.video, url: e.target.value } })} />
          </label>}
          {task.video.source === "file" && (
            <>
              <p className="muted small">Файл хранится в браузере. Если экран зала открыт на другом устройстве, выберите файл там.</p>
              {task.video.name && <span>{task.video.name}</span>}
              {editable && <label className="field">Выбрать видео на этом устройстве
                <input type="file" accept="video/*" onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void chooseLocalVideo(file);
                }} />
              </label>}
            </>
          )}
        </fieldset>
      </Fold>
      {tracksRepo && (
        <>
          <Fold title="Трек задания" value={task.clip.trackId ? "выбран" : "нет"} open={hasIssue("clip")}>
            <div className={hasIssue("clip") ? "edit-issue" : undefined}>
              <TrackTimeline clip={task.clip} disabled={!editable} onChange={(clip) => onChange({ clip })} />
            </div>
          </Fold>
          <Fold title="Музыка на ответ" value={task.answerMusic ? "выбрана" : "нет"} open={hasIssue("answerMusic")}>
            <div className={hasIssue("answerMusic") ? "edit-issue" : undefined}>
              <TrackTimeline answer clip={parseClip(task.answerMusic ?? {})} disabled={!editable} onChange={(clip) => onChange({ answerMusic: parseAnswerMusic(clip) })} />
            </div>
          </Fold>
        </>
      )}
      {(!tracksRepo || !task.clip.trackId) && <label className="fr-editor__check">
        <input type="checkbox" checked={task.clip.confetti} disabled={!editable}
          onChange={(e) => {
            const confetti = e.target.checked;
            onChange((current) => ({ clip: { ...current.clip, confetti } }));
          }} />
        Конфетти на экране при верном ответе
      </label>}
      {loading && <p className="muted small" role="status">Сохраняем файл…</p>}
      {error && <p className="fr-editor__status-error" role="alert">{error}</p>}
    </>
  );
}

function ImageField({ gameId, imageId, editable, label, invalid, onUpload, onRemove }: {
  gameId: string;
  imageId: string | null;
  editable: boolean;
  label: string;
  invalid?: boolean;
  onUpload: (file: File) => void;
  onRemove: () => void;
}) {
  return (
    <div className="fr-editor__fields">
      {imageId && <MediaImage gameId={gameId} mediaId={imageId} variant="small" alt="" className="fr-editor__image" />}
      {editable && <>
        <label className="field">
          {label}
          <input type="file" accept="image/*" aria-invalid={invalid} onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) onUpload(file);
          }} />
        </label>
        {imageId && <button type="button" className="btn btn--quiet" onClick={onRemove}>Убрать файл</button>}
      </>}
    </div>
  );
}

function PictureAnswers({ answers, invalid, onChange }: { answers: string[]; invalid: boolean; onChange: (value: string[]) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="field">
      Верные ответы к картинке через запятую
      <input value={draft ?? answers.join(", ")} aria-invalid={invalid} maxLength={(LIMITS.answer + 2) * LIMITS.answers}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft === null) return;
          onChange(draft.split(",").map((item) => item.trim().slice(0, LIMITS.answer)).filter(Boolean).slice(0, LIMITS.answers));
          setDraft(null);
        }} />
    </label>
  );
}
