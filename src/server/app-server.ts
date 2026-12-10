import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type {
  DiagramStreamEvent,
  GenerateRequestPayload,
  ServerConfigInfo,
} from "../shared/types";
import {
  readSafeTextFile,
  resolveSafeLocalPath,
} from "./core/local-scanner";
import { generateLocalDiagram } from "./core/orchestrator";
import { EMBEDDED_ASSETS } from "./embedded-assets.generated";

export const APP_VERSION = "1.0.0";

const distDir = path.resolve(import.meta.dir, "../../dist");

export interface StartServerOptions {
  port?: number;
  strictPort?: boolean;
  initialTargetPath?: string | null;
  autoGenerate?: boolean;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function handleBrowseDirs(url: URL): Promise<Response> {
  const rawPath = url.searchParams.get("path")?.trim() || process.cwd();
  const resolved = path.resolve(rawPath);
  try {
    const info = await stat(resolved);
    if (!info.isDirectory()) {
      return jsonResponse({ error: "Not a directory." }, 400);
    }
    const entries = await readdir(resolved, { withFileTypes: true });
    const directories = entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => ({
        name: entry.name,
        path: path.join(resolved, entry.name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 120);

    const parent = path.dirname(resolved);
    return jsonResponse({
      current: resolved,
      parent: parent !== resolved ? parent : null,
      directories,
    });
  } catch (err) {
    return jsonResponse(
      {
        error:
          err instanceof Error ? err.message : "Could not list directory.",
      },
      400,
    );
  }
}

async function handleLocalFile(request: Request): Promise<Response> {
  let body: { rootPath?: string; relativePath?: string };
  try {
    body = (await request.json()) as {
      rootPath?: string;
      relativePath?: string;
    };
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const rootPath = body.rootPath?.trim();
  const relativePath = body.relativePath?.trim();
  if (!rootPath || !relativePath) {
    return jsonResponse(
      { error: "Both rootPath and relativePath are required." },
      400,
    );
  }

  const safeFullPath = resolveSafeLocalPath(rootPath, relativePath);
  if (!safeFullPath) {
    return jsonResponse({ error: "Invalid relative path." }, 400);
  }

  try {
    const info = await stat(safeFullPath);
    if (info.isDirectory()) {
      const entries = await readdir(safeFullPath, { withFileTypes: true });
      const children = entries
        .filter((e) => !e.name.startsWith("."))
        .map((e) => ({
          name: e.name,
          kind: e.isDirectory() ? "tree" : "blob",
          path: `${relativePath.replace(/\/+$/, "")}/${e.name}`,
        }))
        .sort((a, b) =>
          a.kind === b.kind
            ? a.name.localeCompare(b.name)
            : a.kind === "tree"
              ? -1
              : 1,
        )
        .slice(0, 200);
      return jsonResponse({
        kind: "tree",
        path: relativePath,
        children,
      });
    }

    const content = await readSafeTextFile(safeFullPath, 512_000);
    if (content === null) {
      return jsonResponse(
        { error: "File is binary, too large (>512 KB), or unreadable." },
        415,
      );
    }

    return jsonResponse({
      kind: "blob",
      path: relativePath,
      size: info.size,
      content,
    });
  } catch {
    return jsonResponse({ error: `Path not found: ${relativePath}` }, 404);
  }
}

async function handleGenerateStream(request: Request): Promise<Response> {
  let payload: GenerateRequestPayload;
  try {
    payload = (await request.json()) as GenerateRequestPayload;
  } catch {
    return jsonResponse({ error: "Invalid JSON request body." }, 400);
  }

  const encoder = new TextEncoder();
  const abortController = new AbortController();

  request.signal.addEventListener(
    "abort",
    () => {
      abortController.abort(new DOMException("Client disconnected.", "AbortError"));
    },
    { once: true },
  );

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (event: DiagramStreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };

      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      void (async () => {
        try {
          send({
            status: "started",
            message: "Starting offline local analysis...",
          });
          const result = await generateLocalDiagram(
            payload,
            send,
            abortController.signal,
          );
          send({ status: "complete", result });
        } catch (error) {
          if (!abortController.signal.aborted) {
            const message =
              error instanceof Error
                ? error.message
                : "Unexpected error during diagram generation.";
            send({ status: "error", error: message });
          }
        } finally {
          close();
        }
      })();
    },
    cancel() {
      abortController.abort(new DOMException("Stream cancelled.", "AbortError"));
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

async function serveFrontendAsset(pathname: string): Promise<Response> {
  const normalized = pathname === "/" ? "/index.html" : pathname;

  // 1. Prefer assets embedded directly inside the compiled binary
  const embedded = EMBEDDED_ASSETS[normalized] ?? EMBEDDED_ASSETS["/index.html"];
  if (embedded) {
    const isHashed = normalized.startsWith("/assets/");
    return new Response(Bun.file(embedded.path), {
      headers: {
        "Content-Type": embedded.contentType,
        "Cache-Control": isHashed
          ? "public, max-age=31536000, immutable"
          : "no-store",
      },
    });
  }

  // 2. Fallback to dist/ on disk during non-compiled local execution
  const safeRel = normalized.replace(/^\/+/, "");
  const resolved = resolveSafeLocalPath(distDir, safeRel);
  if (resolved) {
    const file = Bun.file(resolved);
    if (await file.exists()) {
      return new Response(file);
    }
  }
  const indexFile = Bun.file(path.join(distDir, "index.html"));
  if (await indexFile.exists()) {
    return new Response(indexFile, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  return new Response(
    "Frontend bundle not found. Run `bun run build` or start with `bun run dev`.",
    { status: 404 },
  );
}

export function startAppServer(options: StartServerOptions = {}) {
  const desiredPort = options.port ?? 3456;
  const strictPort = options.strictPort ?? false;
  const initialTargetPath = options.initialTargetPath ?? null;
  const autoGenerate = Boolean(options.autoGenerate && initialTargetPath);

  const fetchHandler = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/api/healthz") {
      return jsonResponse({ ok: true, stateless: true, offline: true });
    }
    if (request.method === "GET" && url.pathname === "/api/config") {
      const config: ServerConfigInfo = {
        cwd: process.cwd(),
        initialTargetPath,
        autoGenerate,
        version: APP_VERSION,
      };
      return jsonResponse(config);
    }
    if (request.method === "GET" && url.pathname === "/api/browse-dirs") {
      return handleBrowseDirs(url);
    }
    if (request.method === "POST" && url.pathname === "/api/local-file") {
      return handleLocalFile(request);
    }
    if (request.method === "POST" && url.pathname === "/api/generate/stream") {
      return handleGenerateStream(request);
    }

    if (url.pathname.startsWith("/api/")) {
      return jsonResponse({ error: "API route not found." }, 404);
    }

    return serveFrontendAsset(url.pathname);
  };

  // Try desired port, or scan up to 20 ports if busy (unless --port was explicit)
  const maxAttempts = strictPort ? 1 : 20;
  let lastError: unknown;
  for (let offset = 0; offset < maxAttempts; offset++) {
    const candidatePort = desiredPort + offset;
    try {
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: candidatePort,
        idleTimeout: 120,
        fetch: fetchHandler,
      });
      return server;
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Could not bind server on port ${desiredPort}.`);
}
