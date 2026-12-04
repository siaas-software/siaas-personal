// UI status only; never rewrite generated content or imply a failed transport
// means a non-idempotent server operation did not complete.
export function chatFailureMessage(error: unknown, italian = false) {
  const message = error instanceof Error ? error.message : "";
  if (/\[media-[a-z-]+(?:, exit \d+)?(?:, sd-cli \d+)?\]$/.test(message))
    return message;
  const reason =
    (error instanceof Error && error.name === "AbortError") ||
    message === "Approval cancelled."
      ? "cancelled"
      : message === "Approval expired."
        ? "expired"
        : /^(Approval invalidated\.|Operation authorization changed\.)$/.test(
              message,
            )
          ? "revoked"
          : message === "Approval rejected."
            ? "rejected"
            : message.startsWith("Connection interrupted.")
              ? "interrupted"
              : "failed";
  const labels = {
    cancelled: ["Response cancelled.", "Risposta annullata."],
    expired: [
      "Approval expired; the operation was not approved.",
      "Approvazione scaduta; operazione non approvata.",
    ],
    revoked: [
      "Operation authorization changed.",
      "Autorizzazione dell’operazione modificata.",
    ],
    rejected: ["Operation rejected.", "Operazione rifiutata."],
    interrupted: ["Connection interrupted.", "Connessione interrotta."],
    failed: ["Response failed.", "Risposta non riuscita."],
  };
  return (
    labels[reason][italian ? 1 : 0] +
    (italian
      ? " Riapri la conversazione e controlla la traccia prima di avviare un’altra operazione."
      : " Reopen the conversation and check its execution trace before starting another operation.")
  );
}
