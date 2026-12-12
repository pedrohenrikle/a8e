import { useMemo, useState } from "react";
import {
  Activity,
  Box,
  Check,
  ChevronDown,
  Code2,
  Copy,
  FileCode2,
  FolderTree,
  GitBranch,
  Layers,
  Search,
} from "lucide-react";
import { getRoleForNode } from "../../shared/node-roles";
import type { DiagramResult } from "../../shared/types";

interface ArchitectureReadoutProps {
  result: DiagramResult;
  onSelectFile: (relativePath: string) => void;
  onFocusScope?: (scopePath: string) => void;
}

function renderInlineProse(text: string) {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("**") && token.endsWith("**")) {
      return <strong key={idx}>{token.slice(2, -2)}</strong>;
    }
    if (token.startsWith("`") && token.endsWith("`")) {
      return (
        <code
          key={idx}
          style={{
            fontFamily: "var(--mono)",
            fontSize: "0.9em",
            background: "var(--surface-muted)",
            padding: "1px 5px",
            borderRadius: 5,
          }}
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{token}</span>;
  });
}

export function ArchitectureReadout({
  result,
  onSelectFile,
  onFocusScope,
}: ArchitectureReadoutProps) {
  const [copiedMermaid, setCopiedMermaid] = useState(false);
  const [fileQuery, setFileQuery] = useState("");
  const [fileFilter, setFileFilter] = useState<"all" | "diagram" | "other">("all");
  const { readout, stats } = result;
  const tracedCount = readout.connections.filter((c) => c.evidencePath).length;

  const filteredFiles = useMemo(() => {
    const q = fileQuery.trim().toLowerCase();
    return (stats.fileIndex ?? []).filter((entry) => {
      if (fileFilter === "diagram" && !entry.inDiagram) return false;
      if (fileFilter === "other" && entry.inDiagram) return false;
      if (!q) return true;
      return (
        entry.path.toLowerCase().includes(q) ||
        entry.label.toLowerCase().includes(q) ||
        entry.group.toLowerCase().includes(q)
      );
    });
  }, [stats.fileIndex, fileQuery, fileFilter]);

  const copyMermaid = async () => {
    await navigator.clipboard.writeText(result.mermaid);
    setCopiedMermaid(true);
    setTimeout(() => setCopiedMermaid(false), 1600);
  };

  return (
    <section className="slab readout-slab" aria-label="Architecture details">
      <div>
        <h3 style={{ marginBottom: 10 }}>How {result.projectName} works</h3>
        <div className="overview-text">
          {readout.explanation
            .split(/\n\s*\n/)
            .filter((p) => p.trim())
            .map((paragraph, idx) => (
              <p key={idx}>{renderInlineProse(paragraph.trim())}</p>
            ))}
        </div>
      </div>

      {readout.entryPoints.length > 0 && (
        <div>
          <h3 style={{ marginBottom: 10, fontSize: 14, color: "var(--ink-muted)" }}>
            Main entry points
          </h3>
          <div className="entry-grid">
            {readout.entryPoints.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="entry-chip"
                onClick={() => onSelectFile(entry.path)}
                title={`Inspect ${entry.path}`}
              >
                <FileCode2 size={14} />
                <strong>{entry.label}</strong>
                <code>{entry.path}</code>
              </button>
            ))}
          </div>
        </div>
      )}

      <details className="disclosure" open>
        <summary>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Layers size={15} />
            Components
            <span className="pill-badge">{readout.componentCount}</span>
          </span>
          <ChevronDown size={15} />
        </summary>
        <div className="disclosure-body">
          {readout.groups.map((group) => (
            <div key={group.id ?? "ungrouped"} className="group-block">
              <h4>{group.label}</h4>
              <ul className="item-list">
                {group.components.map((comp) => {
                  const role = getRoleForNode(comp);
                  return (
                    <li key={comp.id} className="item-row">
                      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                        <strong>{comp.label}</strong>
                        <span className="role-pill">
                          <span
                            className="legend-dot"
                            style={{ background: role.swatch }}
                            aria-hidden="true"
                          />
                          {role.label}
                        </span>
                        {comp.description && (
                          <span style={{ color: "var(--ink-muted)" }}>
                            — {comp.description}
                          </span>
                        )}
                      </div>
                      {comp.path ? (
                        <button
                          type="button"
                          className="file-link-btn"
                          onClick={() => onSelectFile(comp.path!)}
                        >
                          {comp.path}
                        </button>
                      ) : (
                        <span style={{ fontSize: 12, color: "var(--ink-subtle)" }}>
                          External
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </details>

      <details className="disclosure">
        <summary>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <GitBranch size={15} />
            Connections &amp; File Evidence
            <span className="pill-badge success">
              {tracedCount} of {readout.connections.length} traced to a file
            </span>
          </span>
          <ChevronDown size={15} />
        </summary>
        <div className="disclosure-body" style={{ paddingTop: 12 }}>
          {readout.connections.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--ink-muted)" }}>
              No inter-module edges were detected.
            </p>
          ) : (
            <ul className="item-list">
              {readout.connections.map((conn, idx) => (
                <li key={idx} className="item-row">
                  <div>
                    <strong>{conn.from}</strong>
                    <span style={{ color: "var(--ink-subtle)", margin: "0 6px" }}>
                      {conn.dashed ? "-.->" : "→"}
                    </span>
                    <strong>{conn.to}</strong>
                    {conn.label && (
                      <span style={{ color: "var(--ink-muted)" }}>: {conn.label}</span>
                    )}
                    {conn.dashed && (
                      <span
                        className="pill-badge"
                        style={{ marginLeft: 6, padding: "1px 6px", fontSize: 11 }}
                      >
                        indirect
                      </span>
                    )}
                  </div>
                  {conn.evidencePath && (
                    <button
                      type="button"
                      className="file-link-btn"
                      onClick={() => onSelectFile(conn.evidencePath!)}
                      title="Inspect evidence file"
                    >
                      evidence: {conn.evidencePath}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      <details className="disclosure">
        <summary>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Code2 size={15} />
            Compiled Mermaid Source
          </span>
          <ChevronDown size={15} />
        </summary>
        <div className="disclosure-body">
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
            <button type="button" className="btn" onClick={copyMermaid}>
              {copiedMermaid ? <Check size={14} /> : <Copy size={14} />}
              {copiedMermaid ? "Copied" : "Copy Mermaid"}
            </button>
          </div>
          <pre className="code-block">{result.mermaid}</pre>
        </div>
      </details>

      <details className="disclosure">
        <summary>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <FolderTree size={15} />
            All Analyzed Files (File-by-File Index)
            <span className="pill-badge success">
              {(stats.fileIndex?.length ?? stats.readFiles).toLocaleString()} indexed
            </span>
          </span>
          <ChevronDown size={15} />
        </summary>
        <div className="disclosure-body" style={{ paddingTop: 12 }}>
          <div className="file-index-toolbar">
            <div className="file-search-wrap">
              <Search size={14} className="file-search-icon" />
              <input
                type="text"
                className="text-input file-search-input"
                value={fileQuery}
                onChange={(e) => setFileQuery(e.target.value)}
                placeholder="Filter by file path, module name, or subsystem..."
                aria-label="Filter analyzed files"
              />
            </div>
            <div className="segmented compact" role="group" aria-label="Filter indexed files">
              <button
                type="button"
                className={fileFilter === "all" ? "active" : ""}
                onClick={() => setFileFilter("all")}
              >
                All ({stats.fileIndex?.length ?? 0})
              </button>
              <button
                type="button"
                className={fileFilter === "diagram" ? "active" : ""}
                onClick={() => setFileFilter("diagram")}
              >
                In Diagram
              </button>
              <button
                type="button"
                className={fileFilter === "other" ? "active" : ""}
                onClick={() => setFileFilter("other")}
              >
                Other Files
              </button>
            </div>
          </div>

          {filteredFiles.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 10 }}>
              No files match the current filter.
            </p>
          ) : (
            <div className="file-index-scroll">
              <ul className="item-list">
                {filteredFiles.slice(0, 300).map((f) => (
                  <li key={f.path} className="item-row file-index-row">
                    <div className="file-index-main">
                      <button
                        type="button"
                        className="file-link-btn"
                        onClick={() => onSelectFile(f.path)}
                        title={`Inspect ${f.path}`}
                      >
                        {f.path}
                      </button>
                      <span className="pill-badge" style={{ fontSize: 11, padding: "1px 6px" }}>
                        {f.group}
                      </span>
                      {f.inDiagram && (
                        <span className="pill-badge success" style={{ fontSize: 11, padding: "1px 6px" }}>
                          on canvas
                        </span>
                      )}
                    </div>
                    <div className="file-index-meta">
                      <span title="Incoming references (imported by)">← {f.inDegree}</span>
                      <span title="Outgoing references (imports)">→ {f.outDegree}</span>
                      <span>{f.lines.toLocaleString()} ln</span>
                    </div>
                  </li>
                ))}
              </ul>
              {filteredFiles.length > 300 && (
                <div style={{ fontSize: 12, color: "var(--ink-muted)", padding: "8px 4px" }}>
                  Showing first 300 of {filteredFiles.length.toLocaleString()} matching files — type above to narrow down.
                </div>
              )}
            </div>
          )}

          {onFocusScope && (stats.availableScopes?.length ?? 0) > 0 && (
            <div className="group-block" style={{ marginTop: 14 }}>
              <h4>Drill into a Subfolder ({stats.availableScopes.length})</h4>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {stats.availableScopes.slice(0, 24).map((sc) => (
                  <button
                    key={sc.path}
                    type="button"
                    className={`file-link-btn${stats.focusPath === sc.path ? " active-scope" : ""}`}
                    onClick={() => onFocusScope(sc.path)}
                    title={`Focus diagram on ${sc.path}`}
                  >
                    <FolderTree size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                    {sc.path} ({sc.fileCount})
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </details>

      <details className="disclosure">
        <summary>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Activity size={15} />
            Analysis Audit &amp; Diagnostics
            <span className="pill-badge">{stats.elapsedMs} ms</span>
          </span>
          <ChevronDown size={15} />
        </summary>
        <div className="disclosure-body">
          <div className="stats-grid">
            <div className="stat-box">
              <div className="stat-label">Total Scanned</div>
              <div className="stat-val">{stats.totalFiles.toLocaleString()}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Arch Sources</div>
              <div className="stat-val">
                {stats.sourceFilesDiscovered.toLocaleString()}
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Files Read</div>
              <div className="stat-val">{stats.readFiles.toLocaleString()}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Deps Traced</div>
              <div className="stat-val">
                {(stats.totalEdgesTraced ?? 0).toLocaleString()}
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Core Modules</div>
              <div className="stat-val">{stats.coreModules.length}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Execution</div>
              <div className="stat-val" style={{ fontSize: 13 }}>
                100% Offline Static
              </div>
            </div>
          </div>

          {stats.coreModules.length > 0 && (
            <div className="group-block">
              <h4>Detected Core Modules ({stats.coreModules.length})</h4>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {stats.coreModules.map((mod) => (
                  <button
                    key={mod}
                    type="button"
                    className="file-link-btn"
                    onClick={() => onSelectFile(mod)}
                  >
                    <Box size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                    {mod}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
