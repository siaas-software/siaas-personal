// The desktop executor returns one exact local attachment reference after publication.
export function mediaDownload(content: string, assistantId?: string) {
  if (!assistantId) return;
  const match =
    /^\[Download \/ Scarica\]\(\/api\/assistants\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\/media\?file=([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\)$/.exec(
      content,
    );
  if (match && match[1] === assistantId)
    return "/api/assistants/" + assistantId + "/media?file=" + match[2];
}
