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
  FolderTree,
  ImageDown,
  Layers,
  Loader2,
  Moon,
  Network,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Sun,
  Upload,
  X,
} from "lucide-react";
import type {
  DetailLevel,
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

const MAX_UPLOAD_FILES = 5000;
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
  ".terraform",
  ".terragrunt-cache",
  ".hemttout",
]);

const TEXT_EXT =
  /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|swift|cs|cpp|cc|c|h|hpp|rb|php|ex|exs|scala|clj|vue|svelte|proto|graphql|tf|tfvars|hcl|sqf|fsm|ext|sql|psql|plsql|ddl|dml|sh|bash|zsh|ksh|fish|lua|zig|dart|groovy|nix|prisma|sol|json|toml|yaml|yml|md|mdx|txt|rst|gradle|xml|css|scss|html)$/i;

const DETAIL_OPTIONS: { id: DetailLevel; label: string; hint: string }[] = [
  { id: "overview", label: "Overview", hint: "High-level architecture (~28 nodes)" },
  { id: "detailed", label: "Detailed", hint: "Multi-layer deep modules (~64 nodes)" },
  { id: "deep", label: "Deep", hint: "Maximum file-by-file graph (up to 150 nodes)" },
];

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
  const [detailLevel, setDetailLevel] = useState<DetailLevel>("detailed");
  const [focusPath, setFocusPath] = useState<string>("");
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
  const [scopeOpen, setScopeOpen] = useState<boolean>(false);
  const [scopeQuery, setScopeQuery] = useState<string>("");
  const [toast, setToast] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const svgContainerRef = useRef<HTMLDivElement | null>(null);
  const geometryRef = useRef<CarvedGeometry | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const scopeMenuRef = useRef<HTMLDivElement | null>(null);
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
        const initDepth = cfg.initialDetailLevel || "detailed";
        const initFocus = cfg.initialFocusPath || "";
        setRootPath((prev) => prev || initialPath);
        setDetailLevel(initDepth);
        setFocusPath(initFocus);
        if (cfg.autoGenerate && cfg.initialTargetPath && !autoRanRef.current) {
          autoRanRef.current = true;
          void runGeneration({
            rootPath: cfg.initialTargetPath,
            detailLevel: initDepth,
            focusPath: initFocus || null,
          });
        }
      })
      .catch(() => {
        // ignore if server is starting
      });
  }, [runGeneration]);

  // Close dropdown menus on outside click
  useEffect(() => {
    if (!exportOpen && !scopeOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node) {
        if (exportOpen && !exportMenuRef.current?.contains(e.target)) {
          setExportOpen(false);
        }
        if (scopeOpen && !scopeMenuRef.current?.contains(e.target)) {
          setScopeOpen(false);
        }
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [exportOpen, scopeOpen]);

  const filteredScopes = useMemo(() => {
    const scopes = result?.stats.availableScopes ?? [];
    const q = scopeQuery.trim().toLowerCase();
    if (!q) return scopes;
    return scopes.filter(
      (sc) =>
        sc.path.toLowerCase().includes(q) || sc.label.toLowerCase().includes(q),
    );
  }, [result?.stats.availableScopes, scopeQuery]);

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

  const triggerGenerate = useCallback(
    (opts?: { detail?: DetailLevel; focus?: string; resetFocus?: boolean }) => {
      const nextDetail = opts?.detail ?? detailLevel;
      const nextFocus = opts?.resetFocus ? "" : (opts?.focus ?? focusPath);
      if (opts?.detail !== undefined) setDetailLevel(nextDetail);
      if (opts?.focus !== undefined || opts?.resetFocus) setFocusPath(nextFocus);

      if (sourceTab === "disk") {
        if (!rootPath.trim()) {
          setError("Please enter or pick a local directory path.");
          return;
        }
        void runGeneration({
          rootPath: rootPath.trim(),
          detailLevel: nextDetail,
          focusPath: nextFocus || null,
        });
      } else {
        if (uploadedFiles.length === 0) {
          setError("Please select a local folder to upload in-memory first.");
          return;
        }
        void runGeneration({
          projectName: uploadedProjectName,
          files: uploadedFiles,
          detailLevel: nextDetail,
          focusPath: nextFocus || null,
        });
      }
    },
    [
      detailLevel,
      focusPath,
      rootPath,
      runGeneration,
      sourceTab,
      uploadedFiles,
      uploadedProjectName,
    ],
  );

  const handleSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    if (running) return;
    const pathChanged =
      sourceTab === "disk" &&
      result?.rootPath &&
      rootPath.trim() !== result.rootPath;
    triggerGenerate({ resetFocus: Boolean(pathChanged) });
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
                  <span className="pill-badge success">
                    {result.stats.readFiles.toLocaleString()} /{" "}
                    {result.stats.sourceFilesDiscovered.toLocaleString()} files read
                  </span>
                  <span className="pill-badge">
                    {result.graph.nodes.length} nodes · {result.graph.edges.length} edges
                  </span>
                  {result.stats.totalEdgesTraced > result.graph.edges.length && (
                    <span className="pill-badge" title="Total static imports & symbol references traced across all read files">
                      {result.stats.totalEdgesTraced.toLocaleString()} deps traced
                    </span>
                  )}
                </div>

                <div className="toolbar-group">
                  <div
                    className="segmented compact"
                    role="group"
                    aria-label="Diagram depth"
                  >
                    {DETAIL_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={detailLevel === opt.id ? "active" : ""}
                        title={opt.hint}
                        disabled={running}
                        onClick={() => triggerGenerate({ detail: opt.id })}
                      >
                        <Layers size={12} /> {opt.label}
                      </button>
                    ))}
                  </div>

                  {result.stats.availableScopes.length > 0 && (
                    <div className="dropdown-wrap scope-dropdown" ref={scopeMenuRef}>
                      <button
                        type="button"
                        className={`btn scope-trigger${focusPath ? " active-scope-btn" : ""}`}
                        onClick={() => setScopeOpen((v) => !v)}
                        aria-expanded={scopeOpen}
                        disabled={running}
                        title="Focus diagram on a specific subfolder"
                      >
                        <FolderTree size={14} />
                        <span className="scope-trigger-label">
                          {focusPath ||
                            `Entire repo (${result.stats.readFiles.toLocaleString()} files)`}
                        </span>
                        <ChevronDown size={13} />
                      </button>

                      {focusPath && (
                        <button
                          type="button"
                          className="btn icon-only scope-clear"
                          title="Reset to entire repository"
                          disabled={running}
                          onClick={() => {
                            setScopeOpen(false);
                            triggerGenerate({ resetFocus: true });
                          }}
                        >
                          <X size={13} />
                        </button>
                      )}

                      {scopeOpen && (
                        <div className="dropdown-menu scope-menu" role="menu">
                          <div className="scope-search-box">
                            <input
                              type="text"
                              className="text-input scope-search-input"
                              value={scopeQuery}
                              onChange={(e) => setScopeQuery(e.target.value)}
                              placeholder="Filter folders..."
                              autoFocus
                            />
                          </div>
                          <div className="scope-menu-list">
                            <button
                              type="button"
                              className={`dropdown-item scope-item${!focusPath ? " active" : ""}`}
                              onClick={() => {
                                setScopeOpen(false);
                                setScopeQuery("");
                                triggerGenerate({ resetFocus: true });
                              }}
                            >
                              <span>Entire repo</span>
                              <span className="scope-count">
                                {result.stats.readFiles.toLocaleString()}
                              </span>
                            </button>
                            {filteredScopes.map((sc) => (
                              <button
                                key={sc.path}
                                type="button"
                                className={`dropdown-item scope-item${focusPath === sc.path ? " active" : ""}`}
                                onClick={() => {
                                  setScopeOpen(false);
                                  setScopeQuery("");
                                  triggerGenerate({ focus: sc.path });
                                }}
                              >
                                <span className="scope-item-path">{sc.path}</span>
                                <span className="scope-count">{sc.fileCount}</span>
                              </button>
                            ))}
                            {filteredScopes.length === 0 && (
                              <div className="scope-empty">No matching folders</div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    className="btn"
                    onClick={() => triggerGenerate()}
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
              onFocusScope={(scope) => triggerGenerate({ focus: scope })}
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
