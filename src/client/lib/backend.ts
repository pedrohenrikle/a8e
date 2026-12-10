import type {
  DiagramResult,
  DiagramStreamEvent,
  GenerateRequestPayload,
  ServerConfigInfo,
} from "../../shared/types";

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const fn = window.__TAURI_INTERNALS__?.invoke;
  if (typeof fn !== "function") {
    return Promise.reject(
      new Error(
        "Tauri IPC is unavailable. Launch via `a8e` or `bun run dev` (Tauri desktop window).",
      ),
    );
  }
  return fn<T>(cmd, args);
}

export async function fetchServerConfig(): Promise<ServerConfigInfo> {
  return invoke<ServerConfigInfo>("get_config");
}

export async function generateDiagramViaBackend(
  payload: GenerateRequestPayload,
  onEvent: (event: DiagramStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  onEvent({
    status: "scanning",
    message: payload.files?.length
      ? `Analyzing ${payload.files.length} local files in Rust...`
      : `Analyzing ${payload.rootPath} natively in Rust...`,
  });

  const result = await invoke<DiagramResult>("generate_diagram", { payload });
  if (signal.aborted) return;
  onEvent({ status: "complete", result });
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
  return invoke<LocalInspectorResponse>("read_local_file", {
    rootPath,
    relativePath,
  });
}

export interface BrowseDirsResult {
  current: string;
  parent: string | null;
  directories: Array<{ name: string; path: string }>;
}

export async function fetchBrowseDirs(
  targetPath: string,
): Promise<BrowseDirsResult> {
  return invoke<BrowseDirsResult>("browse_dirs", {
    path: targetPath || null,
  });
}
