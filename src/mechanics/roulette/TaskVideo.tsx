import { useEffect, useRef, useState } from "react";
import { loadLocalVideo, saveLocalVideo } from "../../components/media/localVideo";
import { videosRepo } from "../../data";
import { embedUrl } from "../dance/content";
import type { RouletteTask } from "./content";

export function RouletteTaskVideo({ task, playing }: { task: RouletteTask; playing: boolean }) {
  const local = task.video.source === "file";
  const [picked, setPicked] = useState<File | null>(null);
  const [localUrl, setLocalUrl] = useState<string | null | undefined>(undefined);
  const [fileError, setFileError] = useState(false);
  const player = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!local) return;
    let active = true;
    let url = "";
    void (picked ? Promise.resolve(picked) : loadLocalVideo(task.id).then((video) => video?.blob)).then((blob) => {
      if (!active) return;
      if (blob) url = URL.createObjectURL(blob);
      setLocalUrl(url || null);
    }).catch(() => { if (active) setLocalUrl(null); });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [local, task.id, picked]);

  const source = local ? localUrl : task.video.source === "server" && task.video.url ? videosRepo?.fileUrl(task.video.url) : null;
  useEffect(() => {
    const video = player.current;
    if (!video) return;
    if (playing) void video.play().catch(() => undefined);
    else video.pause();
  }, [source, playing]);

  if (task.video.source === "link") {
    const src = embedUrl(task.video.url);
    return src
      ? <iframe className="fr-task__video" src={src} title={task.title || "Видео задания"} allow="fullscreen; encrypted-media; picture-in-picture" allowFullScreen />
      : <p className="fr-screen__note">Ссылка на ролик недоступна.</p>;
  }
  if (source && !fileError) return <video className="fr-task__video" ref={player} src={source} playsInline preload="metadata" controls onError={() => setFileError(true)} />;
  if (local && localUrl !== undefined) return (
    <label className="fr-task__local-video">
      Выбрать видео на этом экране
      <input type="file" accept="video/*" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setFileError(false);
        setPicked(file);
        void saveLocalVideo(task.id, file).catch(() => undefined);
      }} />
      {fileError && <span role="alert">Видео не открылось. Выберите другой файл.</span>}
    </label>
  );
  return task.video.source === "server" ? <p className="fr-screen__note">Видео JoyRest недоступно.</p> : null;
}
