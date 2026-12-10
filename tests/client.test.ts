import { describe, expect, test } from "bun:test";
import {
  decodeLocalClickHref,
  sanitizeMermaidSourceForRender,
} from "../src/client/lib/mermaid-renderer";
import { highlightSourceLines } from "../src/client/lib/syntax-highlight";
import { classifyNodeRole } from "../src/shared/node-roles";

describe("semantic node color-by-type classification", () => {
  test("classifies nodes into semantic roles consistently", () => {
    expect(
      classifyNodeRole({
        label: "State Store",
        type: "component",
        path: "src/server/storage/store.ts",
        shape: "database",
      }),
    ).toBe("storage");
    expect(
      classifyNodeRole({
        label: "Generate Stream",
        type: "component",
        path: "src/app/api/generate/stream/route.ts",
        shape: "hexagon",
      }),
    ).toBe("worker_async");
    expect(
      classifyNodeRole({
        label: "App Server",
        type: "component",
        path: "src/server/app-server.ts",
        shape: "box",
      }),
    ).toBe("api_pipeline");
    expect(
      classifyNodeRole({
        label: "Diagram Canvas",
        type: "component",
        path: "src/client/components/DiagramCanvas.tsx",
        shape: "box",
      }),
    ).toBe("entry_ui");
    expect(
      classifyNodeRole({
        label: "Types",
        type: "component",
        path: "src/shared/types.ts",
        shape: "box",
      }),
    ).toBe("shared_util");
  });
});

describe("IDE syntax highlighting", () => {
  test("highlights TypeScript code into IDE syntax tokens", () => {
    const { language, lines } = highlightSourceLines(
      `// greeting\nexport async function hello(name: string): Promise<number> {\n  return "hi".length + 42;\n}`,
      "src/demo.ts",
    );
    expect(language.label).toBe("TypeScript");
    expect(lines[0]?.[0]?.kind).toBe("comment");
    expect(
      lines[1]?.some((t) => t.kind === "keyword" && t.text === "export"),
    ).toBe(true);
    expect(
      lines[1]?.some((t) => t.kind === "function" && t.text === "hello"),
    ).toBe(true);
    expect(
      lines[1]?.some((t) => t.kind === "type" && t.text === "Promise"),
    ).toBe(true);
    expect(
      lines[2]?.some((t) => t.kind === "string" && t.text === '"hi"'),
    ).toBe(true);
    expect(
      lines[2]?.some((t) => t.kind === "number" && t.text === "42"),
    ).toBe(true);
  });

  test("highlights Rust code accurately", () => {
    const { language, lines } = highlightSourceLines(
      `pub fn scan(path: &str) -> Result<usize, String> { Ok(10) }`,
      "src-tauri/src/core/scanner.rs",
    );
    expect(language.label).toBe("Rust");
    expect(
      lines[0]?.some((t) => t.kind === "keyword" && t.text === "pub"),
    ).toBe(true);
    expect(
      lines[0]?.some((t) => t.kind === "function" && t.text === "scan"),
    ).toBe(true);
    expect(
      lines[0]?.some((t) => t.kind === "type" && t.text === "Result"),
    ).toBe(true);
  });
});

describe("Mermaid source sanitization & local link decoding", () => {
  test("strips unsafe click directives and config blocks while keeping #local-file links", () => {
    const raw = [
      "%%{init: {'securityLevel': 'loose'}}%%",
      "flowchart TD",
      '  node_a["App"]',
      'click node_a "#local-file/src/client/App.tsx"',
      'click node_b "javascript:alert(1)"',
      'click node_c "https://evil.example.com"',
    ].join("\n");

    const safe = sanitizeMermaidSourceForRender(raw);
    expect(safe).not.toContain("%%{");
    expect(safe).not.toContain("javascript:");
    expect(safe).not.toContain("evil.example.com");
    expect(safe).toContain('click node_a "#local-file/src/client/App.tsx"');
    expect(decodeLocalClickHref("#local-file/src/client/App.tsx")).toBe(
      "src/client/App.tsx",
    );
  });
});
