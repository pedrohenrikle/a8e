#!/usr/bin/env bun
import { stat } from "node:fs/promises";
import path from "node:path";
import { generateLocalDiagram } from "./server/core/orchestrator";
import { APP_VERSION, startAppServer } from "./server/app-server";

interface CliOptions {
  targetDir: string | null;
  port: number | undefined;
  strictPort: boolean;
  noOpen: boolean;
  outputFormat: "ui" | "mermaid" | "markdown" | "json";
  help: boolean;
  version: boolean;
}

function printHelp() {
  console.log(`a8e v${APP_VERSION} — 100% offline, stateless local codebase architecture visualizer

Usage:
  a8e [directory] [options]

Examples:
  a8e .                    Analyze the current directory and open the interactive diagram
  a8e ../my-project        Analyze ../my-project and open the interactive diagram
  a8e                      Open the interactive UI to pick or upload any local folder
  a8e . --mermaid          Print the Mermaid diagram directly to stdout (no server)
  a8e . --markdown         Print the full Markdown architecture report to stdout
  a8e . --json             Print the full analysis result JSON to stdout

Options:
  -p, --port <number>      Port for the local web UI (default: 3456, auto-increments if busy)
      --no-open            Start the local web UI without launching a browser window
      --mermaid            Output compiled Mermaid source to stdout and exit
      --markdown           Output Markdown architecture report to stdout and exit
      --json               Output JSON graph and metadata to stdout and exit
  -v, --version            Print version
  -h, --help               Show this help message`);
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    targetDir: null,
    port: undefined,
    strictPort: false,
    noOpen: false,
    outputFormat: "ui",
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "-v" || arg === "--version") {
      opts.version = true;
    } else if (arg === "--no-open") {
      opts.noOpen = true;
    } else if (arg === "--mermaid") {
      opts.outputFormat = "mermaid";
    } else if (arg === "--markdown") {
      opts.outputFormat = "markdown";
    } else if (arg === "--json") {
      opts.outputFormat = "json";
    } else if (arg === "-p" || arg === "--port") {
      const next = argv[++i];
      const parsed = Number(next);
      if (!next || !Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        console.error(`Invalid port: ${next ?? "(missing)"}`);
        process.exit(1);
      }
      opts.port = parsed;
      opts.strictPort = true;
    } else if (arg.startsWith("--port=")) {
      const raw = arg.slice("--port=".length);
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        console.error(`Invalid port: ${raw}`);
        process.exit(1);
      }
      opts.port = parsed;
      opts.strictPort = true;
    } else if (arg.startsWith("-")) {
      console.error(`Unknown option: ${arg}\nRun "a8e --help" for usage.`);
      process.exit(1);
    } else if (!opts.targetDir) {
      opts.targetDir = arg;
    } else {
      console.error(`Unexpected argument: ${arg}\nRun "a8e --help" for usage.`);
      process.exit(1);
    }
  }

  return opts;
}

function openBrowser(url: string) {
  try {
    const platform = process.platform;
    const cmd =
      platform === "darwin"
        ? ["open", url]
        : platform === "win32"
          ? ["cmd", "/c", "start", "", url]
          : ["xdg-open", url];
    const child = Bun.spawn(cmd, {
      stdout: "ignore",
      stderr: "ignore",
      stdin: "ignore",
    });
    child.unref();
  } catch {
    // Headless or browser launcher unavailable; URL is printed in terminal.
  }
}

async function resolveDirectory(input: string): Promise<string> {
  const resolved = path.resolve(process.cwd(), input);
  try {
    const info = await stat(resolved);
    if (!info.isDirectory()) {
      console.error(`Not a directory: ${resolved}`);
      process.exit(1);
    }
    return resolved;
  } catch {
    console.error(`Directory not found: ${resolved}`);
    process.exit(1);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  if (opts.version) {
    console.log(`a8e v${APP_VERSION}`);
    process.exit(0);
  }

  const resolvedTarget = opts.targetDir
    ? await resolveDirectory(opts.targetDir)
    : null;

  // Headless stdout output modes (zero HTTP server started)
  if (opts.outputFormat !== "ui") {
    const dir = resolvedTarget ?? process.cwd();
    const result = await generateLocalDiagram({ rootPath: dir }, () => {});
    if (opts.outputFormat === "mermaid") {
      console.log(result.mermaid);
    } else if (opts.outputFormat === "markdown") {
      console.log(result.markdown);
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
    process.exit(0);
  }

  // Interactive local web UI mode
  const server = startAppServer({
    port: opts.port ?? Number(process.env.PORT || 3456),
    strictPort: opts.strictPort,
    initialTargetPath: resolvedTarget,
    autoGenerate: Boolean(resolvedTarget),
  });

  const url = `http://127.0.0.1:${server.port}`;
  console.log(`\n  a8e v${APP_VERSION} — 100% local & stateless`);
  console.log(`  URL:    ${url}`);
  if (resolvedTarget) {
    console.log(`  Target: ${resolvedTarget} (auto-generating diagram)`);
  }
  console.log(`  Press Ctrl+C to stop.\n`);

  if (!opts.noOpen) {
    openBrowser(url);
  }

  const shutdown = () => {
    server.stop(true);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main();
