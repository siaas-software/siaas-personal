export const mediaReasons = [
  "media-staging", "media-helper", "media-backend-copy", "media-zip", "media-model-copy",
  "media-admission", "media-containment", "media-launch", "media-backend",
  "media-timeout", "media-cancelled", "media-foreign-placement", "media-evidence",
  "media-decode", "media-log-limit", "media-cleanup", "media-worker",
] as const;
export type MediaReason = typeof mediaReasons[number];

export class MediaFailure extends Error {
  constructor(readonly reason: MediaReason, readonly workerExit?: number) {
    super(reason);
  }
}

// Only the pinned helper's final diagnostic line can select a code. Raw text
// may contain backend output or local paths and must never leave the worker.
export function classifyWorker(code: number | null, stderr: string): MediaFailure {
  const exit = code !== null && Number.isInteger(code) && code >= 0 && code <= 0xffffffff ? code : undefined;
  const line = stderr.trimEnd().split(/\r?\n/).at(-1) ?? "";
  let reason: MediaReason = "media-worker";
  if (exit === 124 || line === "SIAAS worker: wall limit reached") reason = "media-timeout";
  else if (line === "SIAAS worker: controller closed") reason = "media-cancelled";
  else if (line === "SIAAS worker: backend failed") reason = "media-backend";
  else if (/^SIAAS worker: (?:Vulkan |invalid Vulkan |unexpected Vulkan |less than 2 GiB|device enumeration|qualification requires exactly one Vulkan|VK_EXT_memory_budget|system Vulkan loader|extension enumeration)/.test(line)) reason = "media-admission";
  else if (/^SIAAS worker: (?:job |SetInformationJobObject:|IsProcessInJob:|QueryInformationJobObject:|attribute list|UpdateProcThreadAttribute:)/.test(line)) reason = "media-containment";
  else if (/^SIAAS worker: (?:resume failed|Windows directory unavailable)/.test(line)) reason = "media-launch";
  else if (/^SIAAS worker: (?:invalid PNG|invalid output file|output file changed|output size changed)/.test(line)) reason = "media-decode";
  return new MediaFailure(reason, exit);
}

export async function mediaPhase<T>(phase: MediaReason, action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try { return await action(); }
  catch (error) {
    if (signal?.aborted) throw new MediaFailure(signal.reason?.name === "TimeoutError" ? "media-timeout" : "media-cancelled");
    if (error instanceof MediaFailure) throw error;
    throw new MediaFailure(phase);
  }
}
