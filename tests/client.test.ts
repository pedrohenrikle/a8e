import { describe, expect, test } from "bun:test";
import {
  carveLayout,
  cutPathAroundBoxes,
  roundedPath,
  type Measure,
} from "../src/client/carved/carved-geometry";
import {
  mermaidNodeLabels,
  pathCorners,
  splitNodeLines,
  type CarvedLayout,
} from "../src/client/carved/carved-layout";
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

  test("highlights Terraform (HCL) and SQF accurately", () => {
    const tf = highlightSourceLines(
      `# network\nresource "aws_vpc" "main" {\n  cidr_block = var.cidr\n}`,
      "infra/main.tf",
    );
    expect(tf.language.label).toBe("Terraform");
    expect(tf.lines[0]?.[0]?.kind).toBe("comment");
    expect(
      tf.lines[1]?.some((t) => t.kind === "keyword" && t.text === "resource"),
    ).toBe(true);

    const sqf = highlightSourceLines(
      `#include "script_component.hpp"\nparams ["_unit"];\n[_unit] call EFUNC(common,displayText);`,
      "addons/medical/functions/fnc_addDamage.sqf",
    );
    expect(sqf.language.label).toBe("SQF");
    expect(
      sqf.lines[0]?.some((t) => t.kind === "decorator" && t.text === "#include"),
    ).toBe(true);
    expect(
      sqf.lines[1]?.some((t) => t.kind === "keyword" && t.text === "params"),
    ).toBe(true);
    expect(
      sqf.lines[2]?.some((t) => t.kind === "decorator" && t.text === "EFUNC"),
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

describe("E6 Carved diagram geometry", () => {
  test("parses Mermaid node title + [filename] lines cleanly", () => {
    const src = [
      "flowchart TD",
      '  node_app["App Shell<br/>[App.tsx]"]',
      '  node_actor(("Local Developer"))',
    ].join("\n");
    const parsed = mermaidNodeLabels(src);
    expect(splitNodeLines(parsed.get("node_app") ?? [])).toEqual({
      title: "App Shell",
      detail: null,
      file: "App.tsx",
    });
    expect(splitNodeLines(parsed.get("node_actor") ?? [])).toEqual({
      title: "Local Developer",
      detail: null,
      file: null,
    });
  });

  test("rounds orthogonal corners and cuts channel paths around labels", () => {
    const pts = pathCorners("M0,0 L0,100 L120,100");
    expect(pts.length).toBe(3);
    const rounded = roundedPath(pts, 9);
    expect(rounded).toContain("Q0.0,100.0");

    const cut = cutPathAroundBoxes("M0,50 L200,50", [
      { x: 80, y: 40, w: 40, h: 20, rx: 5 },
    ]);
    expect(cut).toContain("M0.0,50.0L80.0,50.0");
    expect(cut).toContain("M120.0,50.0L200.0,50.0");
  });

  test("carves pockets, tiles, grooves, and labels from extracted layout", () => {
    const layout: CarvedLayout = {
      viewBox: { x: 0, y: 0, w: 500, h: 400 },
      groups: [
        { id: "group_ui", label: "Interactive UI", x: 40, y: 180, w: 260, h: 140 },
      ],
      nodes: [
        {
          id: "node_actor",
          title: "Local Developer",
          detail: null,
          file: null,
          localPath: null,
          tone: "toneIndigo",
          shape: "circle",
          x: 120,
          y: 10,
          w: 76,
          h: 76,
        },
        {
          id: "node_app",
          title: "App Shell",
          detail: null,
          file: "App.tsx",
          localPath: "src/client/App.tsx",
          tone: "toneMint",
          shape: "rect",
          x: 80,
          y: 220,
          w: 160,
          h: 56,
        },
      ],
      edges: [
        {
          id: "L_node_actor_node_app_0",
          from: "node_actor",
          to: "node_app",
          d: "M158,86 L158,220",
        },
      ],
      labels: [
        {
          id: "L_node_actor_node_app_0",
          text: "launches a8e",
          x: 118,
          y: 120,
          w: 80,
          h: 16,
        },
      ],
    };
    const mockMeasure: Measure = Object.assign(
      (text: string) => text.length * 7,
      { size: 1 },
    );
    const carved = carveLayout(layout, { scale: 1, measure: mockMeasure });
    expect(carved.pockets.length).toBe(1);
    expect(carved.pockets[0]?.members).toEqual(["node_app"]);
    expect(carved.tiles.length).toBe(2);
    expect(carved.tiles[0]?.round).toBe(true);
    expect(carved.tiles[1]?.localPath).toBe("src/client/App.tsx");
    expect(carved.grooves.length).toBe(1);
    expect(carved.labels.length).toBe(1);
  });
});
