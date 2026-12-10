import { z } from "zod";

export const MAX_GRAPH_GROUPS = 10;
export const MAX_GRAPH_NODES = 34;
export const MAX_GRAPH_EDGES = 48;
export const MAX_GRAPH_LABEL_LENGTH = 72;
export const MAX_GRAPH_TYPE_LENGTH = 72;
export const MAX_GRAPH_DESCRIPTION_LENGTH = 240;
export const MAX_GRAPH_PATH_LENGTH = 512;

export function normalizeDiagramText(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function renderableDiagramTextSchema(maxLength: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine((value) => normalizeDiagramText(value).length > 0, {
      message: "Must contain visible text.",
    });
}

export const diagramNodeShapeSchema = z.enum([
  "box",
  "database",
  "queue",
  "document",
  "circle",
  "hexagon",
]);

export const diagramEdgeStyleSchema = z.enum(["solid", "dashed"]);

export const diagramGroupSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]*$/),
  label: renderableDiagramTextSchema(MAX_GRAPH_LABEL_LENGTH),
  description: z.string().trim().max(MAX_GRAPH_DESCRIPTION_LENGTH).nullable(),
});

export const diagramNodeSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]*$/),
  label: renderableDiagramTextSchema(MAX_GRAPH_LABEL_LENGTH),
  type: renderableDiagramTextSchema(MAX_GRAPH_TYPE_LENGTH),
  description: z.string().trim().max(MAX_GRAPH_DESCRIPTION_LENGTH).nullable(),
  groupId: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]*$/)
    .nullable(),
  path: z.string().trim().min(1).max(MAX_GRAPH_PATH_LENGTH).nullable(),
  shape: diagramNodeShapeSchema.nullable(),
});

export const diagramEdgeSchema = z.object({
  from: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]*$/),
  to: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]*$/),
  label: renderableDiagramTextSchema(MAX_GRAPH_LABEL_LENGTH).nullable(),
  description: z.string().trim().max(MAX_GRAPH_DESCRIPTION_LENGTH).nullable(),
  style: diagramEdgeStyleSchema.nullable(),
  evidencePath: z
    .string()
    .trim()
    .max(MAX_GRAPH_PATH_LENGTH)
    .nullable()
    .default(null),
});

export const diagramGraphSchema = z.object({
  groups: z.array(diagramGroupSchema).max(MAX_GRAPH_GROUPS),
  nodes: z.array(diagramNodeSchema).min(1).max(MAX_GRAPH_NODES),
  edges: z.array(diagramEdgeSchema).max(MAX_GRAPH_EDGES),
});

export type DiagramNodeShape = z.infer<typeof diagramNodeShapeSchema>;
export type DiagramEdgeStyle = z.infer<typeof diagramEdgeStyleSchema>;
export type DiagramGraphGroup = z.infer<typeof diagramGroupSchema>;
export type DiagramGraphNode = z.infer<typeof diagramNodeSchema>;
export type DiagramGraphEdge = z.infer<typeof diagramEdgeSchema>;
export type DiagramGraph = z.infer<typeof diagramGraphSchema>;

export type RepositoryPathType = "blob" | "tree";

export interface UploadedLocalFile {
  path: string;
  content: string;
  size?: number;
}

export interface GenerateRequestPayload {
  /** Analyze a local directory directly on disk. */
  rootPath?: string;
  /** Or analyze files uploaded in-memory from the browser folder picker. */
  projectName?: string;
  files?: UploadedLocalFile[];
}

export interface ReadoutComponent {
  id: string;
  label: string;
  type: string;
  description: string | null;
  path: string | null;
  shape: DiagramNodeShape | null;
}

export interface ReadoutGroup {
  id: string | null;
  label: string;
  description: string | null;
  components: ReadoutComponent[];
}

export interface ReadoutConnection {
  from: string;
  to: string;
  fromId: string;
  toId: string;
  label: string | null;
  description: string | null;
  dashed: boolean;
  evidencePath: string | null;
}

export interface ReadoutEntryPoint {
  id: string;
  label: string;
  path: string;
}

export interface DiagramReadout {
  explanation: string;
  entryPoints: ReadoutEntryPoint[];
  groups: ReadoutGroup[];
  connections: ReadoutConnection[];
  componentCount: number;
}

export interface GenerationStats {
  totalFiles: number;
  sourceFilesDiscovered: number;
  readFiles: number;
  coreModules: string[];
  readPaths: string[];
  elapsedMs: number;
  strippedPathCount: number;
  strippedEvidenceCount: number;
  filledEvidenceCount: number;
}

export interface DiagramResult {
  projectName: string;
  rootPath: string | null;
  sourceKind: "disk" | "upload";
  explanation: string;
  graph: DiagramGraph;
  mermaid: string;
  readout: DiagramReadout;
  markdown: string;
  stats: GenerationStats;
  generatedAt: string;
}

export type DiagramStreamEvent =
  | {
      status: "started" | "scanning" | "analyzing" | "graph" | "compiling";
      message: string;
      sourceFileCount?: number;
      totalFiles?: number;
    }
  | {
      status: "complete";
      result: DiagramResult;
    }
  | {
      status: "error";
      error: string;
    };

export interface ServerConfigInfo {
  cwd: string;
  initialTargetPath: string | null;
  autoGenerate: boolean;
  version: string;
}
