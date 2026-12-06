/**
 * Streaming `/completion` for a sitting. The harness client stays non-streaming (piece counts);
 * this path is the room, where tokens have to be visible as they arrive.
 */
export type StreamedPiece = {
  readonly content: string;
  readonly stop: boolean;
  readonly stop_type?: string;
  readonly stopping_word?: string;
};

export async function* streamCompletion(
  baseUrl: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): AsyncGenerator<StreamedPiece> {
  const response = await fetch(new URL("/completion", baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, stream: true }),
    ...(signal !== undefined ? { signal } : {}),
  });
  if (!response.ok || response.body === null) {
    throw new Error(
      `llama.cpp /completion: HTTP ${response.status} ${await response.text()}`,
    );
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const raw = trimmed.slice(5).trim();
      if (raw === "[DONE]" || raw.length === 0) continue;
      const parsed = JSON.parse(raw) as {
        content?: unknown;
        stop?: unknown;
        stop_type?: unknown;
        stopping_word?: unknown;
      };
      yield {
        content: typeof parsed.content === "string" ? parsed.content : "",
        stop: parsed.stop === true,
        ...(typeof parsed.stop_type === "string"
          ? { stop_type: parsed.stop_type }
          : {}),
        ...(typeof parsed.stopping_word === "string"
          ? { stopping_word: parsed.stopping_word }
          : {}),
      };
    }
  }
}

export async function slotAction(
  baseUrl: string,
  action: "save" | "restore",
  filename: string,
): Promise<Record<string, unknown>> {
  const url = new URL("/slots/0", baseUrl);
  url.searchParams.set("action", action);
  url.searchParams.set("filename", filename);
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ filename }),
  });
  if (!response.ok) {
    throw new Error(
      `llama.cpp /slots: HTTP ${response.status} ${await response.text()}`,
    );
  }
  return (await response.json()) as Record<string, unknown>;
}
