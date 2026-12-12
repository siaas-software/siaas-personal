"use client";
import { CapabilitySwitch } from "./settings-controls";
import { useEffect, useState } from "react";
import { mediaJob, videoInputs } from "@/lib/local/media/plan";
import type { Assistant } from "@/lib/catalog";
type Config = {
  enabled: boolean;
  threads: number;
  ffmpeg: boolean;
  generation: boolean;
  components: {
    platform: boolean;
    qualification?: boolean;
    backend: boolean;
    model: boolean;
  };
};
type FileEntry = { id: string; mime: string };
export function MediaSettings({
  assistants,
  italian,
}: {
  assistants: Assistant[];
  italian: boolean;
}) {
  const t = (en: string, it: string) => (italian ? it : en);
  const [config, setConfig] = useState<Config>(),
    [assistant, select] = useState(""),
    [files, setFiles] = useState<FileEntry[]>([]),
    [revision, refresh] = useState(0),
    [error, setError] = useState(false),
    [busy, setBusy] = useState(false);
  const url = "/api/assistants/" + assistant + "/media";
  useEffect(() => {
    const c = new AbortController();
    fetch("/api/local/media", { signal: c.signal, cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const value = await r.json();
        if (!c.signal.aborted) setConfig(value);
      })
      .catch(() => {
        if (!c.signal.aborted) setError(true);
      });
    return () => c.abort();
  }, [revision]);
  useEffect(() => {
    const c = new AbortController();
    setFiles([]);
    if (assistant)
      fetch(url, { signal: c.signal, cache: "no-store" })
        .then(async (r) => {
          if (!r.ok) throw Error();
          const value = await r.json();
          if (!c.signal.aborted) setFiles(value);
        })
        .catch(() => {
          if (!c.signal.aborted) setError(true);
        });
    return () => c.abort();
  }, [assistant, url, revision]);
  async function change(fn: () => Promise<Response>) {
    setBusy(true);
    setError(false);
    try {
      if (!(await fn()).ok) throw Error();
      refresh((r) => r + 1);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const [operation, setOperation] = useState<
    | "resize"
    | "compose"
    | "overlay"
    | "photos-to-video"
    | "transition"
    | "transcode"
    | "join-videos"
  >("resize");
  const candidates = files.filter(
    (f) => f.mime === (videoInputs(operation) ? "video/mp4" : "image/png"),
  );
  const count =
    operation === "resize" || operation === "transcode"
      ? 1
      : operation === "photos-to-video"
        ? 12
        : 2;
  const command = mediaJob.safeParse({
    kind: operation,
    inputs: candidates.slice(0, count).map((f) => f.id),
    width: 640,
    height: 480,
  });
  const qualification = config?.components.qualification === true;
  const deterministic = Boolean(config?.ffmpeg) && !qualification;
  return (
    <section className="panel settings-panel media-settings">
      <h2>Media Engine</h2>
      <p>
        {t(
          "RC7 supports deterministic video processing with FFmpeg. Generative video is disabled on all hardware.",
          "RC7 supporta l’elaborazione video deterministica con FFmpeg. La generazione video è disattivata su tutti i profili hardware.",
        )}
      </p>
      {deterministic && (
        <p>
          {t(
            "Local PNG resize and photo-to-video assembly with FFmpeg.",
            "Ridimensionamento PNG e montaggio di foto in video con FFmpeg locale.",
          )}
        </p>
      )}
      {config && (
        <fieldset disabled={busy}>
          <legend>
            {qualification
              ? t(
                  "Windows Vulkan compatibility test",
                  "Prova di compatibilità Vulkan per Windows",
                )
              : t("CPU processing", "Elaborazione CPU")}
          </legend>
          <CapabilitySwitch
            label={
              qualification
                ? t(
                    "Enable the local Media Engine for testing",
                    "Abilita il Media Engine locale per la prova",
                  )
                : t(
                    "Enable local CPU processing",
                    "Abilita elaborazione CPU locale",
                  )
            }
            hint={t(
              "Applies immediately. Turning this off also disables image generation.",
              "Si applica subito. Disattivando questa opzione si disabilita anche la generazione di immagini.",
            )}
            checked={config.enabled}
            disabled={
              busy || (!qualification && !config.ffmpeg && !config.enabled)
            }
            onChange={(enabled) => {
              void change(() =>
                fetch("/api/local/media", {
                  method: "PUT",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    enabled,
                    generation: enabled && config.generation,
                    threads: config.threads,
                  }),
                }),
              );
            }}
          />
          {!qualification && !config.ffmpeg && (
            <p>
              {t(
                "FFmpeg executable unavailable.",
                "Eseguibile FFmpeg non disponibile.",
              )}
            </p>
          )}
          {!qualification && (
            <label>
              CPU threads{" "}
              <select
                value={config.threads}
                onChange={(e) => {
                  const threads = Number(e.target.value);
                  void change(() =>
                    fetch("/api/local/media", {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        enabled: config.enabled,
                        generation: config.generation,
                        threads,
                      }),
                    }),
                  );
                }}
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          )}
          {deterministic && (
            <p>
              {t(
                "Video generation is unavailable on this profile. Photo assembly and video editing use FFmpeg.",
                "Generazione video non disponibile per questo profilo. Il montaggio delle foto e la modifica dei video usano FFmpeg.",
              )}
            </p>
          )}
          {(config.components.platform || qualification) && (
            <details>
              <summary>
                {qualification
                  ? "stable-diffusion.cpp · SDXS Vulkan"
                  : "stable-diffusion.cpp · SDXS CPU"}
              </summary>
              <p>
                {qualification
                  ? t(
                      "Install the pinned Windows Vulkan build and SDXS model. The 256 × 256 image test checks whether this GPU and driver can render locally.",
                      "Installa la versione Vulkan per Windows e il modello SDXS indicati. La prova con un’immagine di 256 × 256 pixel verifica se questa GPU e il suo driver possono generarla in locale.",
                    )
                  : t(
                      "Linux x64. Install the two pinned files from local storage. One job uses up to 4.5 GiB of virtual address space.",
                      "Linux x64. Installa da disco i due file indicati. Ogni processo ha un limite di 4,5 GiB di spazio di indirizzi virtuali.",
                    )}
              </p>
              {(["backend", "model"] as const).map((k) => (
                <form
                  key={k}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const path = new FormData(e.currentTarget).get("path");
                    void change(() =>
                      fetch("/api/local/media", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ component: k, path }),
                      }),
                    );
                  }}
                >
                  <a
                    href={
                      k === "backend"
                        ? "https://github.com/leejet/stable-diffusion.cpp/releases/tag/master-901-241518b"
                        : "https://huggingface.co/concedo/sdxs-512-tinySDdistilled-GGUF/tree/3144d898d61492f8382ffcabec055733fc5b2a0e"
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    {k === "backend"
                      ? qualification
                        ? "sd-master-241518b-bin-win-vulkan-x64.zip · MIT · 32 MB"
                        : "sd-cli · Ubuntu 24.04 x86_64 ZIP · MIT · 25.5 MB"
                      : "SDXS Q8_0 GGUF · OpenRAIL++ · 683 MB"}
                  </a>
                  {config.components[k] ? (
                    <p>{t("Installed", "Installato")}</p>
                  ) : (
                    <>
                      <label>
                        {t("Local file path", "Percorso del file locale")}
                        <input name="path" required />
                      </label>
                      <button>
                        {t("Verify and install", "Verifica e installa")}
                      </button>
                    </>
                  )}
                </form>
              ))}
              <CapabilitySwitch
                label={
                  qualification
                    ? t(
                        "Allow a 256 × 256 Vulkan image test",
                        "Consenti una prova immagine Vulkan di 256 × 256 pixel",
                      )
                    : t(
                        "Enable CPU image generation",
                        "Abilita generazione immagini su CPU",
                      )
                }
                hint={t(
                  "Applies immediately. Requires the local model and engine.",
                  "Si applica subito. Richiede il modello e il motore locali.",
                )}
                disabled={
                  busy ||
                  !config.components.model ||
                  !config.components.backend ||
                  !config.enabled
                }
                checked={config.generation}
                onChange={(generation) => {
                  void change(() =>
                    fetch("/api/local/media", {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        enabled: config.enabled,
                        threads: config.threads,
                        generation,
                      }),
                    }),
                  );
                }}
              />
              {config.enabled &&
                config.generation &&
                config.components.backend &&
                config.components.model && (
                  <>
                    <p>
                      {t(
                        "Paste this request in the assistant’s chat.",
                        "Incolla questa richiesta nella chat dell’assistente.",
                      )}
                    </p>
                    <pre>
                      {
                        '/media {"kind":"generate-image","prompt":"A red ceramic cup","width":256,"seed":41}'
                      }
                    </pre>
                  </>
                )}
            </details>
          )}
          <label>
            {t("Assistant files", "File dell’assistente")}
            <select value={assistant} onChange={(e) => select(e.target.value)}>
              <option value="">—</option>
              {assistants.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          {assistant && (
            <>
              {deterministic && (
                <label>
                  {t("Add PNG", "Aggiungi PNG")}
                  <input
                    type="file"
                    accept="image/png"
                    disabled={!config.enabled}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      void change(async () => {
                        if (file.size > 4194304) throw Error();
                        const png = await new Promise<string>(
                          (resolve, reject) => {
                            const reader = new FileReader();
                            reader.onerror = () => reject(Error());
                            reader.onload = () =>
                              resolve(String(reader.result).split(",")[1]);
                            reader.readAsDataURL(file);
                          },
                        );
                        return fetch(url, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ png }),
                        });
                      });
                    }}
                  />
                </label>
              )}
              <ul>
                {files.map((f) => (
                  <li key={f.id}>
                    <a href={url + "?file=" + f.id} download>
                      {f.id} · {f.mime}
                    </a>{" "}
                    {deterministic && (
                      <code>
                        {"/media " +
                          JSON.stringify({ kind: "inspect", inputs: [f.id] })}
                      </code>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        void change(() =>
                          fetch(url + "?file=" + f.id, { method: "DELETE" }),
                        )
                      }
                    >
                      {t("Delete", "Elimina")}
                    </button>
                  </li>
                ))}
              </ul>
              {deterministic && (
                <>
                  <label>
                    {t("Operation", "Operazione")}
                    <select
                      value={operation}
                      onChange={(e) =>
                        setOperation(e.target.value as typeof operation)
                      }
                    >
                      {[
                        "resize",
                        "compose",
                        "overlay",
                        "photos-to-video",
                        "transition",
                        "transcode",
                        "join-videos",
                      ].map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                  {command.success ? (
                    <>
                      <p>
                        {t(
                          "Paste in the assistant’s chat. Edit the input order or dimensions as needed.",
                          "Incolla nella chat dell’assistente. Puoi modificare ordine dei file e dimensioni.",
                        )}
                      </p>
                      <pre>{"/media " + JSON.stringify(command.data)}</pre>
                    </>
                  ) : (
                    <p>
                      {t(
                        "Add the required media files for this operation.",
                        "Aggiungi i file richiesti per questa operazione.",
                      )}
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </fieldset>
      )}
      {error && (
        <p role="alert">
          {t(
            "Media request failed. Check the file and storage limits.",
            "Richiesta media fallita. Controlla file e limiti di spazio.",
          )}
        </p>
      )}
    </section>
  );
}
