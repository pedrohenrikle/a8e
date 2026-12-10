import { describe, expect, test } from "bun:test";
import path from "node:path";
import {
  applyEdgeEvidence,
  buildFileTreeLookup,
  compileDiagramGraph,
  normalizeKnownGraphPaths,
  stripUnknownGraphPaths,
  validateDiagramGraph,
} from "../src/server/core/graph-compiler";
import {
  buildFromUploadedFiles,
  resolveSafeLocalPath,
} from "../src/server/core/local-scanner";
import { generateLocalDiagram } from "../src/server/core/orchestrator";
import { createReferenceResolver } from "../src/server/core/source-references";
import type { DiagramGraph, DiagramStreamEvent } from "../src/shared/types";

describe("local-scanner security & upload normalization", () => {
  test("rejects directory traversal paths", () => {
    const root = "/tmp/fake-project";
    expect(resolveSafeLocalPath(root, "src/index.ts")).toBe(
      "/tmp/fake-project/src/index.ts",
    );
    expect(resolveSafeLocalPath(root, "../etc/passwd")).toBeNull();
    expect(resolveSafeLocalPath(root, "src/../../outside.txt")).toBeNull();
  });

  test("strips shared top-level folder prefix from webkitdirectory uploads", async () => {
    const repo = buildFromUploadedFiles("", [
      { path: "my-app/README.md", content: "# My App\nA cool demo project." },
      {
        path: "my-app/src/index.ts",
        content: 'import { run } from "./engine";\nrun();',
      },
      {
        path: "my-app/src/engine.ts",
        content: "export function run() { return 42; }",
      },
    ]);

    expect(repo.projectName).toBe("my-app");
    expect(repo.pathTypes.get("src/index.ts")).toBe("blob");
    expect(repo.pathTypes.get("src")).toBe("tree");
    expect(repo.readme).toContain("My App");
    expect(await repo.readFile("src/engine.ts")).toContain("return 42");
  });
});

describe("source reference resolver", () => {
  test("resolves TypeScript relative and alias imports", () => {
    const pathTypes = new Map([
      ["src/app.ts", "blob" as const],
      ["src/core/engine.ts", "blob" as const],
      ["src/shared/types.ts", "blob" as const],
    ]);
    const resolve = createReferenceResolver(pathTypes);
    const refs = resolve(
      "src/app.ts",
      `
      import { start } from "./core/engine";
      import type { Foo } from "~/shared/types";
      `,
    );
    expect(refs).toContain("src/core/engine.ts");
    expect(refs).toContain("src/shared/types.ts");
  });
});

describe("graph compiler & edge evidence", () => {
  const sampleGraph: DiagramGraph = {
    groups: [{ id: "core", label: "Core Engine", description: null }],
    nodes: [
      {
        id: "entry",
        label: "API Entry",
        type: "component",
        description: null,
        groupId: "core",
        path: "./src/index.ts",
        shape: "circle",
      },
      {
        id: "store",
        label: "State Store",
        type: "component",
        description: null,
        groupId: "core",
        path: "src/store.ts",
        shape: "database",
      },
    ],
    edges: [
      {
        from: "entry",
        to: "store",
        label: "reads `state` [fast]",
        description: null,
        style: "solid",
        evidencePath: null,
      },
    ],
  };

  test("normalizes paths, auto-fills evidence, and compiles safe Mermaid", () => {
    const lookup = buildFileTreeLookup("src/index.ts\nsrc/store.ts\n");
    const normalized = normalizeKnownGraphPaths(sampleGraph, lookup);
    expect(normalized.nodes[0]?.path).toBe("src/index.ts");

    const validation = validateDiagramGraph(normalized, lookup);
    expect(validation.valid).toBe(true);

    const evidenced = applyEdgeEvidence(
      normalized,
      {
        readPaths: ["src/index.ts", "src/store.ts"],
        references: { "src/index.ts": ["src/store.ts"] },
      },
      lookup,
    );
    expect(evidenced.filledEvidenceCount).toBe(1);
    expect(evidenced.graph.edges[0]?.evidencePath).toBe("src/index.ts");

    const mermaid = compileDiagramGraph(evidenced.graph);
    expect(mermaid).toContain("flowchart TD");
    expect(mermaid).toContain('subgraph group_core["Core Engine"]');
    expect(mermaid).toContain("&#96;");
    expect(mermaid).toContain("&#91;");
    expect(mermaid).toContain('click node_entry "#local-file/src/index.ts"');
  });

  test("strips unknown paths without breaking structure", () => {
    const lookup = buildFileTreeLookup("src/index.ts\n");
    const stripped = stripUnknownGraphPaths(sampleGraph, lookup);
    expect(stripped.strippedPathCount).toBe(2);
    expect(stripped.graph.nodes[1]?.path).toBeNull();
  });
});

describe("end-to-end offline local generation", () => {
  test("generates a valid architecture diagram for local-diagram itself", async () => {
    const projectRoot = path.resolve(import.meta.dir, "..");
    const events: DiagramStreamEvent[] = [];

    const result = await generateLocalDiagram(
      { rootPath: projectRoot },
      (ev) => events.push(ev),
    );

    expect(result.projectName).toBe("local-diagram");
    expect(result.graph.nodes.length).toBeGreaterThanOrEqual(4);
    expect(result.graph.edges.length).toBeGreaterThan(0);
    expect(result.mermaid).toContain("flowchart TD");
    expect(result.mermaid).toContain("#local-file/");
    expect(result.markdown).toContain("## Diagram (Mermaid)");
    expect(result.readout.connections.every((c) => Boolean(c.evidencePath))).toBe(
      true,
    );
    expect(events.some((e) => e.status === "scanning")).toBe(true);
  });

  test("generates a valid architecture diagram from uploaded multi-language files", async () => {
    const result = await generateLocalDiagram(
      {
        projectName: "demo-service",
        files: [
          { path: "demo/README.md", content: "# Demo Service\nA multi-layer service." },
          {
            path: "demo/src/server/index.ts",
            content: 'import { handleRequest } from "./router";\nexport const start = () => handleRequest();',
          },
          {
            path: "demo/src/server/router.ts",
            content: 'import { loadUser } from "./storage/db";\nexport function handleRequest() { return loadUser(); }',
          },
          {
            path: "demo/src/server/storage/db.ts",
            content: 'import { formatUser } from "../../shared/format";\nexport function loadUser() { return formatUser("ok"); }',
          },
          {
            path: "demo/src/shared/format.ts",
            content: "export function formatUser(name: string) { return name.trim(); }",
          },
        ],
      },
      () => {},
    );

    expect(result.projectName).toBe("demo-service");
    expect(result.graph.nodes.length).toBe(4);
    expect(result.graph.edges.length).toBeGreaterThanOrEqual(3);
    expect(result.mermaid).toContain("flowchart TD");
    expect(result.mermaid).toContain("roleStorage");
  });
});

import { classifyNodeRole } from "../src/shared/node-roles";
import { highlightSourceLines } from "../src/client/lib/syntax-highlight";

describe("semantic node color-by-type & IDE syntax highlighting", () => {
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

  test("highlights TypeScript code into IDE syntax tokens", () => {
    const { language, lines } = highlightSourceLines(
      `// greeting\nexport async function hello(name: string): Promise<number> {\n  return "hi".length + 42;\n}`,
      "src/demo.ts",
    );
    expect(language.label).toBe("TypeScript");
    expect(lines[0]?.[0]?.kind).toBe("comment");
    expect(lines[1]?.some((t) => t.kind === "keyword" && t.text === "export")).toBe(true);
    expect(lines[1]?.some((t) => t.kind === "function" && t.text === "hello")).toBe(true);
    expect(lines[1]?.some((t) => t.kind === "type" && t.text === "Promise")).toBe(true);
    expect(lines[2]?.some((t) => t.kind === "string" && t.text === '"hi"')).toBe(true);
    expect(lines[2]?.some((t) => t.kind === "number" && t.text === "42")).toBe(true);
  });
});
