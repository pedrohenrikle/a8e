import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  AlertCircle,
  ChevronDown,
  Code2,
  Copy,
  Download,
  FileJson,
  FileText,
  FolderOpen,
  FolderSearch,
  ImageDown,
  Loader2,
  Moon,
  Network,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Sun,
  Upload,
} from "lucide-react";
import type {
  DiagramResult,
  GenerateRequestPayload,
  ServerConfigInfo,
  UploadedLocalFile,
} from "../shared/types";
import { ArchitectureReadout } from "./components/ArchitectureReadout";
import { DiagramCanvas } from "./components/DiagramCanvas";
import { DirectoryPickerModal } from "./components/DirectoryPickerModal";
import { FileInspectorDrawer } from "./components/FileInspectorDrawer";
import {
  fetchServerConfig,
  generateDiagramViaBackend,
} from "./lib/backend";
import {
  downloadBlob,
  downloadTextFile,
} from "./lib/export";
import type { CarvedGeometry } from "./carved/carved-geometry";
import {
  buildCarvedStandaloneSvg,
  renderCarvedPngBlob,
} from "./carved/carved-export";

const MAX_UPLOAD_FILES = 1200;
const MAX_UPLOAD_FILE_BYTES = 350_000;
const IGNORED_UPLOAD_SEGMENTS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  "__pycache__",
  ".venv",
  "venv",
  "target",
  ".turbo",
  ".cache",
  "coverage",
]);

const TEXT_EXT =
  /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|swift|cs|cpp|cc|c|h|hpp|rb|php|ex|exs|scala|clj|vue|svelte|proto|graphql|tf|tfvars|hcl|sqf|fsm|ext|sql|psql|plsql|ddl|dml|sh|bash|zsh|ksh|fish|json|toml|yaml|yml|md|mdx|txt|rst|gradle|xml|css|scss|html)$/i;

export function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light",
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const [serverConfig, setServerConfig] = useState<ServerConfigInfo | null>(
    null,
  );
  const [sourceTab, setSourceTab] = useState<"disk" | "upload">("disk");
  const [rootPath, setRootPath] = useState<string>("");
  const [dirModalOpen, setDirModalOpen] = useState<boolean>(false);

  // Browser folder upload state (purely in-memory)
  const [uploadedProjectName, setUploadedProjectName] = useState<string>("");
  const [uploadedFiles, setUploadedFiles] = useState<UploadedLocalFile[]>([]);
  const [uploadLoading, setUploadLoading] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Active run & result state
  const [running, setRunning] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DiagramResult | null>(null);
  const [inspectedFile, setInspectedFile] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const svgContainerRef = useRef<HTMLDivElement | null>(null);
  const geometryRef = useRef<CarvedGeometry | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const autoRanRef = useRef<boolean>(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2200);
  };

  const runGeneration = useCallback(async (payload: GenerateRequestPayload) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setError(null);
    setStatusMessage("Scanning local files...");
    setInspectedFile(null);

    try {
      await generateDiagramViaBackend(
        payload,
        (event) => {
          if (event.status === "complete") {
            setResult(event.result);
            setStatusMessage("");
          } else if (event.status === "error") {
            setError(event.error);
          } else {
            setStatusMessage(event.message);
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(
          err instanceof Error ? err.message : String(err || "Diagram generation failed."),
        );
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }, []);

  // Load stateless config; auto-generate immediately when CLI passed a target path (e.g. `a8e .`)
  useEffect(() => {
    void fetchServerConfig()
      .then((cfg) => {
        setServerConfig(cfg);
        const initialPath = cfg.initialTargetPath || cfg.cwd;
        setRootPath((prev) => prev || initialPath);
        if (cfg.autoGenerate && cfg.initialTargetPath && !autoRanRef.current) {
          autoRanRef.current = true;
          void runGeneration({ rootPath: cfg.initialTargetPath });
        }
      })
      .catch(() => {
        // ignore if server is starting
      });
  }, [runGeneration]);

  // Close export dropdown on outside click
  useEffect(() => {
    if (!exportOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        e.target instanceof Node &&
        !exportMenuRef.current?.contains(e.target)
      ) {
        setExportOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [exportOpen]);

  // In-memory map for inspecting uploaded files when clicking nodes
  const uploadedFilesMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!uploadedFiles.length) return map;
    const topSegments = new Set(
      uploadedFiles.map((f) => f.path.split("/")[0]!).filter(Boolean),
    );
    const stripPrefix =
      topSegments.size === 1 && uploadedFiles.every((f) => f.path.includes("/"))
        ? `${[...topSegments][0]}/`
        : "";
    for (const file of uploadedFiles) {
      const rel = stripPrefix ? file.path.slice(stripPrefix.length) : file.path;
      map.set(rel, file.content);
    }
    return map;
  }, [uploadedFiles]);

  const handleFolderUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setUploadLoading(true);
    setError(null);
    const loaded: UploadedLocalFile[] = [];
    let inferredName = "local-project";

    try {
      const candidates = Array.from(fileList);
      const firstRel = candidates[0]?.webkitRelativePath || "";
      if (firstRel.includes("/")) {
        inferredName = firstRel.split("/")[0] || inferredName;
      }

      for (const file of candidates) {
        if (loaded.length >= MAX_UPLOAD_FILES) break;
        const rel = (file.webkitRelativePath || file.name).replace(/\\/g, "/");
        const segs = rel.split("/");
        if (segs.some((s) => IGNORED_UPLOAD_SEGMENTS.has(s))) continue;
        if (file.size > MAX_UPLOAD_FILE_BYTES) continue;

        const baseName = segs.at(-1) ?? file.name;
        const isReadme = /^readme/i.test(baseName);
        const isManifest =
          /^(?:package\.json|Cargo\.toml|go\.mod|pyproject\.toml|requirements\.txt|Gemfile|Makefile|Dockerfile)$/i.test(
            baseName,
          );
        if (!isReadme && !isManifest && !TEXT_EXT.test(baseName)) continue;

        const text = await file.text();
        if (text.includes("\0")) continue;
        loaded.push({ path: rel, content: text, size: file.size });
      }

      setUploadedProjectName(inferredName);
      setUploadedFiles(loaded);
      showToast(`Loaded ${loaded.length} files from "${inferredName}"`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to read selected folder.",
      );
    } finally {
      setUploadLoading(false);
    }
  };

  const handleSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    if (running) return;

    if (sourceTab === "disk") {
      if (!rootPath.trim()) {
        setError("Please enter or pick a local directory path.");
        return;
      }
      void runGeneration({ rootPath: rootPath.trim() });
    } else {
      if (uploadedFiles.length === 0) {
        setError("Please select a local folder to upload in-memory first.");
        return;
      }
      void runGeneration({
        projectName: uploadedProjectName,
        files: uploadedFiles,
      });
    }
  };

  const stopGeneration = () => {
    abortRef.current?.abort();
    setRunning(false);
    setStatusMessage("Generation cancelled.");
  };

  const handleExportPng = async () => {
    setExportOpen(false);
    const geometry = geometryRef.current;
    const container = svgContainerRef.current;
    if (!geometry || !container || !result) return;
    try {
      const png = await renderCarvedPngBlob(geometry, container);
      const slug =
        result.projectName
          .replace(/[^\w.-]+/g, "-")
          .replace(/^[.-]+|[.-]+$/g, "")
          .toLowerCase() || "local";
      downloadBlob(png, `${slug}-diagram.png`);
      showToast("PNG downloaded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "PNG export failed.");
    }
  };

  const handleExportSvg = () => {
    setExportOpen(false);
    const geometry = geometryRef.current;
    const container = svgContainerRef.current;
    if (!geometry || !container || !result) return;
    const svgString = buildCarvedStandaloneSvg(geometry, container);
    const slug =
      result.projectName
        .replace(/[^\w.-]+/g, "-")
        .replace(/^[.-]+|[.-]+$/g, "")
        .toLowerCase() || "local";
    downloadTextFile(
      svgString,
      `${slug}-diagram.svg`,
      "image/svg+xml;charset=utf-8",
    );
    showToast("SVG downloaded");
  };

  const handleCopyMermaid = async () => {
    setExportOpen(false);
    if (!result) return;
    await navigator.clipboard.writeText(result.mermaid);
    showToast("Mermaid source copied");
  };

  const handleDownloadMermaid = () => {
    setExportOpen(false);
    if (!result) return;
    downloadTextFile(
      result.mermaid,
      `${result.projectName}-diagram.mmd`,
      "text/plain;charset=utf-8",
    );
    showToast("Mermaid .mmd downloaded");
  };

  const handleDownloadMarkdown = () => {
    setExportOpen(false);
    if (!result) return;
    downloadTextFile(
      result.markdown,
      `${result.projectName}-architecture.md`,
      "text/markdown;charset=utf-8",
    );
    showToast("Markdown report downloaded");
  };

  const handleDownloadGraphJson = () => {
    setExportOpen(false);
    if (!result) return;
    downloadTextFile(
      JSON.stringify(result.graph, null, 2),
      `${result.projectName}-graph.json`,
      "application/json;charset=utf-8",
    );
    showToast("Graph AST JSON downloaded");
  };

  return (
    <div className="app-shell">
      <header className="top-header">
        <div className="top-header-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <Network size={18} />
            </div>
            <div>
              <div className="brand-title">a8e</div>
              <div className="brand-sub">
                Stateless offline architecture diagram visualizer
              </div>
            </div>
          </div>

          <div className="header-actions">
            <span className="pill-badge success">
              <ShieldCheck size={13} /> 100% Local &amp; Offline
            </span>
            {toast && <span className="pill-badge accent">{toast}</span>}
            <button
              type="button"
              className="btn icon-only"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              title="Toggle light/dark theme"
              aria-label="Toggle theme"
            >
              {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </div>
      </header>

      <main className="main-content">
        <form className="slab control-card" onSubmit={handleSubmit}>
          <div className="card-top-row">
            <div className="segmented" role="tablist" aria-label="Source input">
              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === "disk"}
                className={sourceTab === "disk" ? "active" : ""}
                onClick={() => setSourceTab("disk")}
              >
                <FolderOpen size={14} /> Local Path
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === "upload"}
                className={sourceTab === "upload" ? "active" : ""}
                onClick={() => setSourceTab("upload")}
              >
                <Upload size={14} /> Pick Folder (In-Memory)
              </button>
            </div>

            {serverConfig && (
              <span className="pill-badge" style={{ fontFamily: "var(--mono)" }}>
                v{serverConfig.version} · Zero network calls
              </span>
            )}
          </div>

          {sourceTab === "disk" ? (
            <div className="input-row">
              <input
                type="text"
                className="text-input path-input"
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                placeholder="/path/to/your/local/repository"
                aria-label="Local directory path"
              />
              <button
                type="button"
                className="btn"
                onClick={() => setDirModalOpen(true)}
              >
                <FolderSearch size={15} /> Browse
              </button>
              {running ? (
                <button
                  type="button"
                  className="btn danger"
                  onClick={stopGeneration}
                >
                  <Square size={14} /> Stop
                </button>
              ) : (
                <button type="submit" className="btn primary">
                  <Play size={14} /> Generate Diagram
                </button>
              )}
            </div>
          ) : (
            <div className="upload-zone">
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  {uploadedFiles.length > 0
                    ? `${uploadedProjectName} — ${uploadedFiles.length} source files loaded in memory`
                    : "Select a local folder from your browser"}
                </div>
                <div style={{ fontSize: 12.5, color: "var(--ink-muted)" }}>
                  Files stay on your machine, read in-memory per request with zero disk writes.
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  ref={fileInputRef}
                  type="file"
                  webkitdirectory=""
                  multiple
                  style={{ display: "none" }}
                  onChange={handleFolderUpload}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadLoading}
                >
                  {uploadLoading ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Upload size={14} />
                  )}
                  Choose Folder
                </button>
                {running ? (
                  <button
                    type="button"
                    className="btn danger"
                    onClick={stopGeneration}
                  >
                    <Square size={14} /> Stop
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="btn primary"
                    disabled={uploadedFiles.length === 0}
                  >
                    <Play size={14} /> Generate Diagram
                  </button>
                )}
              </div>
            </div>
          )}
        </form>

        {error && (
          <div className="error-banner" role="alert">
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ whiteSpace: "pre-wrap" }}>{error}</div>
          </div>
        )}

        {running && (
          <section className="slab status-banner" aria-live="polite">
            <div className="status-line">
              <Loader2 size={16} className="spin" />
              <span>{statusMessage || "Analyzing local files..."}</span>
            </div>
          </section>
        )}

        {result ? (
          <>
            <section className="slab" aria-label="Interactive architecture diagram">
              <div className="workspace-header">
                <div className="workspace-title">
                  <h2>{result.projectName}</h2>
                  <span className="pill-badge success">Static Import Graph</span>
                  <span className="pill-badge">
                    {result.graph.nodes.length} nodes · {result.graph.edges.length} edges
                  </span>
                </div>

                <div className="toolbar-group">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleSubmit()}
                    disabled={running}
                  >
                    <RefreshCw size={14} /> Regenerate
                  </button>

                  <div className="dropdown-wrap" ref={exportMenuRef}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setExportOpen((v) => !v)}
                      aria-expanded={exportOpen}
                    >
                      <Download size={14} /> Export <ChevronDown size={13} />
                    </button>
                    {exportOpen && (
                      <div className="dropdown-menu" role="menu">
                        <button
                          type="button"
                          className="dropdown-item"
                          onClick={handleExportPng}
                        >
                          <ImageDown size={15} /> Download PNG (Hi-Res)
                        </button>
                        <button
                          type="button"
                          className="dropdown-item"
                          onClick={handleExportSvg}
                        >
                          <Download size={15} /> Download SVG
                        </button>
                        <button
                          type="button"
                          className="dropdown-item"
                          onClick={handleCopyMermaid}
                        >
                          <Copy size={15} /> Copy Mermaid Source
                        </button>
                        <button
                          type="button"
                          className="dropdown-item"
                          onClick={handleDownloadMermaid}
                        >
                          <Code2 size={15} /> Download .mmd
                        </button>
                        <button
                          type="button"
                          className="dropdown-item"
                          onClick={handleDownloadMarkdown}
                        >
                          <FileText size={15} /> Download Markdown Report
                        </button>
                        <button
                          type="button"
                          className="dropdown-item"
                          onClick={handleDownloadGraphJson}
                        >
                          <FileJson size={15} /> Download Graph AST (.json)
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <DiagramCanvas
                mermaidSource={result.mermaid}
                isDark={theme === "dark"}
                onSelectFile={setInspectedFile}
                svgContainerRef={svgContainerRef}
                geometryRef={geometryRef}
              />
            </section>

            <ArchitectureReadout
              result={result}
              onSelectFile={setInspectedFile}
            />
          </>
        ) : (
          !running && (
            <section className="slab empty-state">
              <Network size={36} style={{ opacity: 0.45 }} />
              <h3>Generate an interactive architecture diagram locally</h3>
              <p style={{ maxWidth: 540, margin: "0 auto", fontSize: 14 }}>
                Pick any folder on your machine or run{" "}
                <code style={{ fontFamily: "var(--mono)" }}>a8e .</code> directly
                inside a repository. Everything runs 100% locally and offline.
              </p>
            </section>
          )
        )}
      </main>

      <FileInspectorDrawer
        filePath={inspectedFile}
        rootPath={result?.rootPath ?? null}
        uploadedFilesMap={uploadedFilesMap}
        onSelectPath={setInspectedFile}
        onClose={() => setInspectedFile(null)}
      />

      <DirectoryPickerModal
        open={dirModalOpen}
        initialPath={rootPath || serverConfig?.cwd || "."}
        onSelect={(dir) => setRootPath(dir)}
        onClose={() => setDirModalOpen(false)}
      />
    </div>
  );
}
