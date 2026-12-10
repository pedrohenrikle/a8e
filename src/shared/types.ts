export type DiagramNodeShape =
  | "box"
  | "database"
  | "queue"
  | "document"
  | "circle"
  | "hexagon";

export type DiagramEdgeStyle = "solid" | "dashed";

export interface DiagramGraphGroup {
  id: string;
  label: string;
  description: string | null;
}

export interface DiagramGraphNode {
  id: string;
  label: string;
  type: string;
  description: string | null;
  groupId: string | null;
  path: string | null;
  shape: DiagramNodeShape | null;
}

export interface DiagramGraphEdge {
  from: string;
  to: string;
  label: string | null;
  description: string | null;
  style: DiagramEdgeStyle | null;
  evidencePath: string | null;
}

export interface DiagramGraph {
  groups: DiagramGraphGroup[];
  nodes: DiagramGraphNode[];
  edges: DiagramGraphEdge[];
}

export interface UploadedLocalFile {
  path: string;
  content: string;
  size?: number;
}

export interface GenerateRequestPayload {
  /** Analyze a local directory directly on disk. */
  rootPath?: string;
  /** Or analyze files uploaded in-memory from the folder picker. */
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
