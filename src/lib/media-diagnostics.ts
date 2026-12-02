export const mediaReasons = [
  "media-staging", "media-helper", "media-backend-copy", "media-zip", "media-model-copy",
  "media-admission", "media-containment", "media-launch", "media-backend",
  "media-timeout", "media-cancelled", "media-revoked", "media-foreign-placement", "media-evidence",
  "media-decode", "media-log-limit", "media-cleanup", "media-worker",
] as const;
export type MediaReason = typeof mediaReasons[number];

export class MediaFailure extends Error {
  constructor(readonly reason: MediaReason, readonly workerExit?: number, readonly backendExit?: number) {
    super(reason);
  }
}

// Only the pinned helper's final diagnostic line can select a code. Raw text
// may contain backend output or local paths and must never leave the worker.
export function classifyWorker(code: number | null, stderr: string): MediaFailure {
  const exit = code !== null && Number.isInteger(code) && code >= 0 && code <= 0xffffffff ? code : undefined;
  const line = stderr.trimEnd().split(/\r?\n/).at(-1) ?? "";
  let reason: MediaReason = "media-worker";
  const child = /^SIAAS worker: backend exit ([1-9]\d{0,9})$/.exec(line);
  if (exit === 14 && child && Number(child[1]) <= 0xffffffff)
    return new MediaFailure("media-backend", exit, Number(child[1]));
  if (exit !== undefined && exit >= 30 && exit <= 41) return new MediaFailure("media-admission", exit);
  switch (exit) {
    case 11: reason = "media-admission"; break;
    case 12: reason = "media-containment"; break;
    case 13: reason = "media-launch"; break;
    case 16: reason = "media-cancelled"; break;
    case 17: reason = "media-decode"; break;
    case 124: reason = "media-timeout"; break;
  }
  return new MediaFailure(reason, exit);
}

export async function mediaPhase<T>(phase: MediaReason, action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try { return await action(); }
  catch (error) {
    if (signal?.aborted && signal.reason instanceof MediaFailure) throw new MediaFailure(signal.reason.reason, error instanceof MediaFailure ? error.workerExit : undefined, error instanceof MediaFailure ? error.backendExit : undefined);
    if (signal?.aborted) throw new MediaFailure(signal.reason?.name === "TimeoutError" ? "media-timeout" : "media-cancelled");
    if (error instanceof MediaFailure) throw error;
    throw new MediaFailure(phase);
  }
}

const guidance: Record<MediaReason, [string,string]> = {
  "media-staging": ["Check the disposable profile path and its staging ACL.", "Controlla il percorso del profilo di prova e i permessi di staging."],
  "media-helper": ["Verify the worker SHA-256.", "Verifica lo SHA-256 del worker."],
  "media-backend-copy": ["Verify the installed backend archive.", "Verifica l’archivio backend installato."],
  "media-zip": ["Check the archive layout and free staging space.", "Controlla la struttura dello ZIP e lo spazio di staging."],
  "media-model-copy": ["Verify the installed model and free disk space.", "Verifica il modello installato e lo spazio libero."],
  "media-admission": ["Repeat the Vulkan heap probe and verify the driver.", "Ripeti la verifica del budget Vulkan e controlla il driver."],
  "media-containment": ["Run the native Job Object tests.", "Esegui i test nativi del Job Object."],
  "media-launch": ["Check the worker installation and native launch tests.", "Verifica l’installazione del worker e i test di avvio nativi."],
  "media-backend": ["The backend returned a failure. Retain the trace and counter summary.", "Il backend ha restituito un errore. Conserva la traccia e il riepilogo dei contatori."],
  "media-timeout": ["The operation reached its deadline.", "L’operazione ha raggiunto il limite di tempo."],
  "media-revoked": ["Authorization was revoked. No output was published.", "Autorizzazione revocata. Nessun risultato pubblicato."],
  "media-cancelled": ["The operation was cancelled.", "L’operazione è stata annullata."],
  "media-foreign-placement": ["Execution stopped after assignment to a different device.", "Esecuzione interrotta per assegnazione a un dispositivo diverso."],
  "media-evidence": ["The worker could not confirm the qualification measurements or placement.", "Il worker non ha confermato le misure di qualifica o il dispositivo di esecuzione."],
  "media-decode": ["The generated image failed integrity checks.", "L’immagine generata non ha superato i controlli di integrità."],
  "media-log-limit": ["Backend diagnostics exceeded the bounded capture size.", "La diagnostica del backend ha superato il limite di acquisizione."],
  "media-cleanup": ["Inspect the disposable staging directory after exit.", "Controlla la directory di staging del profilo di prova dopo l’uscita."],
  "media-worker": ["Inspect the worker exit and native containment results.", "Controlla il codice di uscita del worker e i risultati del contenimento nativo."],
};

export function describeMediaFailure(error: MediaFailure, italian: boolean) {
  const exit = error.workerExit == null ? "" : ", exit " + error.workerExit;
  const child = error.backendExit == null ? "" : ", sd-cli " + error.backendExit;
  return guidance[error.reason][italian ? 1 : 0] + " [" + error.reason + exit + child + "]";
}
