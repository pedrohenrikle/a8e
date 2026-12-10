import { useEffect, useMemo, useState } from "react";
import { Check, Copy, FileCode2, Folder, Loader2, X } from "lucide-react";
import { highlightSourceLines } from "../lib/syntax-highlight";

interface FileInspectorDrawerProps {
  filePath: string | null;
  rootPath: string | null;
  uploadedFilesMap: ReadonlyMap<string, string>;
  onSelectPath: (path: string) => void;
  onClose: () => void;
}

type InspectorData =
  | { kind: "blob"; path: string; content: string; size?: number }
  | {
      kind: "tree";
      path: string;
      children: Array<{ name: string; kind: "blob" | "tree"; path: string }>;
    };

export function FileInspectorDrawer({
  filePath,
  rootPath,
  uploadedFilesMap,
  onSelectPath,
  onClose,
}: FileInspectorDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<InspectorData | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!filePath) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filePath, onClose]);

  useEffect(() => {
    if (!filePath) {
      setData(null);
      setError(null);
      return;
    }

    if (!rootPath) {
      const exact = uploadedFilesMap.get(filePath);
      if (exact !== undefined) {
        setData({ kind: "blob", path: filePath, content: exact });
        setError(null);
        return;
      }
      const prefix = `${filePath.replace(/\/+$/, "")}/`;
      const children = new Map<string, "blob" | "tree">();
      for (const key of uploadedFilesMap.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash === -1) children.set(rest, "blob");
        else children.set(rest.slice(0, slash), "tree");
      }
      if (children.size > 0) {
        setData({
          kind: "tree",
          path: filePath,
          children: [...children.entries()]
            .map(([name, kind]) => ({
              name,
              kind,
              path: `${prefix}${name}`,
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        });
        setError(null);
      } else {
        setData(null);
        setError("File content is not available in the uploaded session.");
      }
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    void fetch("/api/local-file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rootPath, relativePath: filePath }),
    })
      .then(async (res) => {
        const body = (await res.json()) as InspectorData & { error?: string };
        if (!res.ok) throw new Error(body.error || `Failed (${res.status})`);
        return body;
      })
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setData(null);
          setError(err instanceof Error ? err.message : "Could not load file.");
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [filePath, rootPath, uploadedFilesMap]);

  const highlighted = useMemo(() => {
    if (data?.kind !== "blob") return null;
    return highlightSourceLines(data.content, data.path);
  }, [data]);

  if (!filePath) return null;

  const handleCopy = async () => {
    if (data?.kind !== "blob") return;
    await navigator.clipboard.writeText(data.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <aside
        className="drawer"
        role="dialog"
        aria-label={`Inspect ${filePath}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <FileCode2 size={16} style={{ flexShrink: 0 }} />
            <span className="drawer-title">{filePath}</span>
            {highlighted && (
              <span className="pill-badge" style={{ flexShrink: 0, fontSize: 11 }}>
                {highlighted.language.label} · {highlighted.lines.length}L
              </span>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            {data?.kind === "blob" && (
              <button type="button" className="btn" onClick={handleCopy}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? "Copied" : "Copy"}
              </button>
            )}
            <button
              type="button"
              className="btn icon-only"
              onClick={onClose}
              aria-label="Close file inspector"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="drawer-body code-ide-surface">
          {loading && (
            <div className="empty-state">
              <Loader2 size={20} className="spin" />
              <p>Reading local file...</p>
            </div>
          )}

          {error && <div className="error-banner">{error}</div>}

          {!loading && data?.kind === "tree" && (
            <div className="dir-list">
              <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "0 0 8px" }}>
                Directory contents ({data.children.length} items)
              </p>
              {data.children.map((child) => (
                <button
                  key={child.path}
                  type="button"
                  className="dir-row"
                  onClick={() => onSelectPath(child.path)}
                >
                  {child.kind === "tree" ? (
                    <Folder size={15} />
                  ) : (
                    <FileCode2 size={15} />
                  )}
                  <span style={{ fontFamily: "var(--mono)", fontSize: 13 }}>
                    {child.name}
                    {child.kind === "tree" ? "/" : ""}
                  </span>
                </button>
              ))}
            </div>
          )}

          {!loading && highlighted && (
            <table className="code-table">
              <tbody>
                {highlighted.lines.map((tokens, index) => (
                  <tr key={index} className="code-row">
                    <td className="code-line-num">{index + 1}</td>
                    <td className="code-line-text">
                      {tokens.map((tok, tIdx) =>
                        tok.kind === "plain" ? (
                          tok.text
                        ) : (
                          <span key={tIdx} className={`tok-${tok.kind}`}>
                            {tok.text}
                          </span>
                        ),
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </aside>
    </div>
  );
}
