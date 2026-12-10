import type {
  DiagramStreamEvent,
  GenerateRequestPayload,
} from "../../shared/types";

export async function streamLocalDiagram(
  payload: GenerateRequestPayload,
  onEvent: (event: DiagramStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch("/api/generate/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    try {
      const data = (await response.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // keep status message
    }
    throw new Error(message);
  }

  if (!response.body) {
    throw new Error("Server returned an empty stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";

      for (const block of parts) {
        const lines = block.split("\n");
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          try {
            const parsed = JSON.parse(jsonStr) as DiagramStreamEvent;
            onEvent(parsed);
          } catch {
            // ignore malformed event chunks
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
