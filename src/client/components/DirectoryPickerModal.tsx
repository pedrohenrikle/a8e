import { useEffect, useState } from "react";
import { ArrowUp, Check, Folder, Loader2, X } from "lucide-react";

interface DirectoryPickerModalProps {
  open: boolean;
  initialPath: string;
  onSelect: (dirPath: string) => void;
  onClose: () => void;
}

interface BrowseResult {
  current: string;
  parent: string | null;
  directories: Array<{ name: string; path: string }>;
  error?: string;
}

export function DirectoryPickerModal({
  open,
  initialPath,
  onSelect,
  onClose,
}: DirectoryPickerModalProps) {
  const [current, setCurrent] = useState(initialPath);
  const [data, setData] = useState<BrowseResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (targetPath: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/browse-dirs?path=${encodeURIComponent(targetPath)}`,
      );
      const body = (await res.json()) as BrowseResult;
      if (!res.ok) throw new Error(body.error || "Cannot open directory.");
      setData(body);
      setCurrent(body.current);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to list directory.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void load(initialPath || ".");
    }
  }, [open, initialPath]);

  if (!open) return null;

  return (
    <div className="modal-center" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-label="Browse local directories"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Folder size={16} />
            <span className="drawer-title">{data?.current ?? current}</span>
          </div>
          <button
            type="button"
            className="btn icon-only"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="dir-list">
          {loading && (
            <div className="empty-state" style={{ padding: 24 }}>
              <Loader2 size={18} className="spin" />
            </div>
          )}

          {error && <div className="error-banner">{error}</div>}

          {!loading && data?.parent && (
            <button
              type="button"
              className="dir-row"
              onClick={() => void load(data.parent!)}
            >
              <ArrowUp size={15} />
              <strong>.. (parent directory)</strong>
            </button>
          )}

          {!loading &&
            data?.directories.map((dir) => (
              <button
                key={dir.path}
                type="button"
                className="dir-row"
                onClick={() => void load(dir.path)}
              >
                <Folder size={15} />
                <span>{dir.name}</span>
              </button>
            ))}

          {!loading && data && data.directories.length === 0 && (
            <p style={{ fontSize: 13, color: "var(--ink-muted)", padding: 12 }}>
              No subdirectories here.
            </p>
          )}
        </div>

        <div
          className="drawer-header"
          style={{ borderTop: "1px solid var(--border)", borderBottom: "none" }}
        >
          <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
            Select current directory
          </span>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onSelect(data?.current ?? current);
              onClose();
            }}
          >
            <Check size={14} /> Use This Folder
          </button>
        </div>
      </div>
    </div>
  );
}
