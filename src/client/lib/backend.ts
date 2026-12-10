import type {
  DiagramResult,
  DiagramStreamEvent,
  GenerateRequestPayload,
  ServerConfigInfo,
} from "../../shared/types";
import { streamLocalDiagram } from "./sse-client";

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__?.invoke === "function"
  );
}

async function tauriInvoke<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  return window.__TAURI_INTERNALS__!.invoke<T>(cmd, args);
}

export async function fetchServerConfig(): Promise<ServerConfigInfo> {
  if (isTauriRuntime()) {
    return tauriInvoke<ServerConfigInfo>("get_config");
  }
  const res = await fetch("/api/config");
  if (!res.ok) throw new Error(`Failed to fetch config (${res.status})`);
  return (await res.json()) as ServerConfigInfo;
}

export async function generateDiagramViaBackend(
  payload: GenerateRequestPayload,
  onEvent: (event: DiagramStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  if (isTauriRuntime()) {
    onEvent({
      status: "scanning",
      message: payload.files?.length
        ? `Analyzing ${payload.files.length} local files in Rust...`
        : `Analyzing ${payload.rootPath} natively in Rust...`,
    });
    const result = await tauriInvoke<DiagramResult>("generate_diagram", {
      payload,
    });
    if (signal.aborted) return;
    onEvent({ status: "complete", result });
    return;
  }

  await streamLocalDiagram(payload, onEvent, signal);
}

export type LocalInspectorResponse =
  | { kind: "blob"; path: string; content: string; size?: number }
  | {
      kind: "tree";
      path: string;
      children: Array<{ name: string; kind: "blob" | "tree"; path: string }>;
    };

export async function fetchLocalInspectorFile(
  rootPath: string,
  relativePath: string,
): Promise<LocalInspectorResponse> {
  if (isTauriRuntime()) {
    return tauriInvoke<LocalInspectorResponse>("read_local_file", {
      rootPath,
      relativePath,
    });
  }
  const res = await fetch("/api/local-file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rootPath, relativePath }),
  });
  const body = (await res.json()) as LocalInspectorResponse & {
    error?: string;
  };
  if (!res.ok) throw new Error(body.error || `Failed (${res.status})`);
  return body;
}

export interface BrowseDirsResult {
  current: string;
  parent: string | null;
  directories: Array<{ name: string; path: string }>;
}

export async function fetchBrowseDirs(
  targetPath: string,
): Promise<BrowseDirsResult> {
  if (isTauriRuntime()) {
    return tauriInvoke<BrowseDirsResult>("browse_dirs", {
      path: targetPath || null,
    });
  }
  const res = await fetch(
    `/api/browse-dirs?path=${encodeURIComponent(targetPath)}`,
  );
  const body = (await res.json()) as BrowseDirsResult & { error?: string };
  if (!res.ok) throw new Error(body.error || "Cannot open directory.");
  return body;
}
