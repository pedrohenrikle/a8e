import {
  buildArchitectureMarkdown,
  buildDiagramReadout,
} from "../../shared/readout";
import type {
  DiagramResult,
  DiagramStreamEvent,
  GenerateRequestPayload,
} from "../../shared/types";
import {
  applyEdgeEvidence,
  buildFileTreeLookup,
  compileDiagramGraph,
  normalizeKnownGraphPaths,
  stripUnknownGraphPaths,
} from "./graph-compiler";
import {
  buildFromUploadedFiles,
  scanLocalDirectory,
  type LocalRepoData,
} from "./local-scanner";
import { prepareRepositoryContext } from "./repository-context";
import { buildLocalSourceContext } from "./source-context";
import { buildStaticArchitecture } from "./static-analyzer";

export async function generateLocalDiagram(
  payload: GenerateRequestPayload,
  emit: (event: DiagramStreamEvent) => void,
  signal?: AbortSignal,
): Promise<DiagramResult> {
  const startedAt = performance.now();
  signal?.throwIfAborted();

  emit({
    status: "scanning",
    message: payload.files?.length
      ? `Indexing ${payload.files.length} uploaded local files...`
      : `Scanning local directory ${payload.rootPath}...`,
  });

  let repoData: LocalRepoData;
  if (payload.files && payload.files.length > 0) {
    repoData = buildFromUploadedFiles(
      payload.projectName ?? "local-project",
      payload.files,
    );
  } else if (payload.rootPath?.trim()) {
    repoData = await scanLocalDirectory(payload.rootPath.trim());
  } else {
    throw new Error(
      "Provide either a local directory path (rootPath) or uploaded files.",
    );
  }

  signal?.throwIfAborted();

  const repoContext = prepareRepositoryContext(repoData);
  const sourceContext = await buildLocalSourceContext({
    repoData,
    selectedPaths: repoContext.selectedPaths,
    referencePaths: repoContext.referencePaths,
    signal,
  });

  emit({
    status: "analyzing",
    message: `Analyzed ${sourceContext.readPaths.length} source files (${sourceContext.coreModules.length} core modules detected)...`,
    sourceFileCount: sourceContext.readPaths.length,
    totalFiles: repoData.totalFiles,
  });

  emit({
    status: "graph",
    message: "Synthesizing architecture graph from static imports & references...",
  });

  const { explanation, graph } = buildStaticArchitecture({
    repoData,
    sourceContext,
  });

  signal?.throwIfAborted();
  emit({
    status: "compiling",
    message: "Verifying edge evidence and compiling deterministic Mermaid...",
  });

  const fileTreeLookup = buildFileTreeLookup(repoData.fileTree);
  const normalized = normalizeKnownGraphPaths(graph, fileTreeLookup);
  const stripped = stripUnknownGraphPaths(normalized, fileTreeLookup);
  const evidenced = applyEdgeEvidence(
    stripped.graph,
    {
      readPaths: sourceContext.readPaths,
      references: sourceContext.references,
    },
    fileTreeLookup,
  );

  const finalGraph = evidenced.graph;
  const mermaid = compileDiagramGraph(finalGraph);
  const readout = buildDiagramReadout(finalGraph, explanation);
  const markdown = buildArchitectureMarkdown({
    projectName: repoData.projectName,
    mermaid,
    readout,
  });

  return {
    projectName: repoData.projectName,
    rootPath: repoData.rootPath,
    sourceKind: repoData.sourceKind,
    explanation,
    graph: finalGraph,
    mermaid,
    readout,
    markdown,
    stats: {
      totalFiles: repoData.totalFiles,
      sourceFilesDiscovered: repoContext.sourceFilesDiscovered,
      readFiles: sourceContext.readPaths.length,
      coreModules: sourceContext.coreModules,
      readPaths: sourceContext.readPaths,
      elapsedMs: Math.round(performance.now() - startedAt),
      strippedPathCount: stripped.strippedPathCount,
      strippedEvidenceCount:
        stripped.strippedEvidenceCount + evidenced.strippedEvidenceCount,
      filledEvidenceCount: evidenced.filledEvidenceCount,
    },
    generatedAt: new Date().toISOString(),
  };
}
