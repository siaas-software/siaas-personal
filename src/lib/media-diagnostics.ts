export const mediaReasons = ["media-revoked"] as const;
export type MediaReason = typeof mediaReasons[number];

export class MediaFailure extends Error {
  constructor(readonly reason: MediaReason) {
    super(reason);
  }
}

export function describeMediaFailure(error: MediaFailure, italian: boolean) {
  const message = italian
    ? "Autorizzazione revocata. Nessun risultato pubblicato."
    : "Authorization was revoked. No output was published.";
  return message + " [" + error.reason + "]";
}
