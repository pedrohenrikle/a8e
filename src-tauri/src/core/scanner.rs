use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Component, Path, PathBuf};

use once_cell::sync::Lazy;
use regex::Regex;

use super::types::{
    BrowseDirsResponse, DirEntryItem, LocalFileResponse, PathKind, TreeChildItem,
    UploadedLocalFile,
};

pub const MAX_SCAN_ENTRIES: usize = 100_000;
pub const MAX_README_BYTES: usize = 128_000;
pub const MAX_LOCAL_FILE_BYTES: usize = 512_000;

static README_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^readme(?:\.(?:md|mdx|txt|rst))?$").unwrap());

const ALWAYS_IGNORED_DIRS: &[&str] = &[
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".output",
    ".turbo",
    ".cache",
    ".parcel-cache",
    ".venv",
    "venv",
    "__pycache__",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
    "dist",
    "build",
    "out",
    "coverage",
    "target",
    ".idea",
    ".vscode",
    ".gradle",
    "vendor",
    "Pods",
    ".wrangler",
    ".open-next",
    ".terraform",
    ".terragrunt-cache",
    ".hemttout",
];

fn is_always_ignored(name: &str) -> bool {
    ALWAYS_IGNORED_DIRS.contains(&name)
}

struct GitignoreRule {
    dir_only: bool,
    regex: Regex,
}

fn compile_gitignore(raw: &str) -> Vec<GitignoreRule> {
    let mut rules = Vec::new();
    for raw_line in raw.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('!') {
            continue;
        }
        let dir_only = line.ends_with('/');
        let cleaned = line.trim_matches('/');
        if cleaned.is_empty() {
            continue;
        }
        let mut escaped = regex::escape(cleaned);
        escaped = escaped.replace(r"\*\*", "___GLOBSTAR___");
        escaped = escaped.replace(r"\*", "[^/]*");
        escaped = escaped.replace(r"\?", "[^/]");
        escaped = escaped.replace("___GLOBSTAR___", ".*");

        let anchored = line.starts_with('/') || cleaned.contains('/');
        let pattern = if anchored {
            format!("^{}(?:/.*)?$", escaped)
        } else {
            format!("(?:^|/){}(?:/.*)?$", escaped)
        };

        if let Ok(regex) = Regex::new(&pattern) {
            rules.push(GitignoreRule { dir_only, regex });
        }
    }
    rules
}

fn matches_gitignore(rules: &[GitignoreRule], rel_path: &str, is_dir: bool) -> bool {
    for rule in rules {
        if rule.dir_only && !is_dir {
            continue;
        }
        if rule.regex.is_match(rel_path) {
            return true;
        }
    }
    false
}

pub fn normalize_rel_path(p: &str) -> String {
    let s = p.replace('\\', "/");
    let s = s.trim_start_matches("./").trim_matches('/');
    s.to_string()
}

pub fn clean_path_string(p: &Path) -> String {
    let s = p.to_string_lossy().into_owned();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

pub fn resolve_safe_local_path(root_dir: &str, relative_path: &str) -> Option<PathBuf> {
    let cleaned = normalize_rel_path(relative_path);
    if cleaned.is_empty() || cleaned.contains('\0') {
        return None;
    }
    let root = fs::canonicalize(root_dir).unwrap_or_else(|_| PathBuf::from(root_dir));
    let mut resolved = root.clone();
    for comp in Path::new(&cleaned).components() {
        match comp {
            Component::Normal(part) => resolved.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if resolved == root || resolved.starts_with(&root) {
        Some(resolved)
    } else {
        None
    }
}

pub fn read_safe_text_file(full_path: &Path, max_bytes: usize) -> Option<String> {
    let meta = fs::metadata(full_path).ok()?;
    if !meta.is_file() || (meta.len() as usize) > max_bytes {
        return None;
    }
    let bytes = fs::read(full_path).ok()?;
    if bytes.len() > max_bytes || bytes.contains(&0) {
        return None;
    }
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

pub struct LocalRepoData {
    pub project_name: String,
    pub root_path: Option<String>,
    pub source_kind: String,
    pub path_types: BTreeMap<String, PathKind>,
    pub file_sizes: HashMap<String, usize>,
    pub readme: String,
    pub total_files: usize,
    pub memory_files: Option<HashMap<String, String>>,
}

impl LocalRepoData {
    pub fn read_file(&self, rel_path: &str) -> Option<String> {
        if let Some(ref mem) = self.memory_files {
            return mem.get(&normalize_rel_path(rel_path)).cloned();
        }
        let root = self.root_path.as_deref()?;
        let full = resolve_safe_local_path(root, rel_path)?;
        read_safe_text_file(&full, MAX_LOCAL_FILE_BYTES)
    }
}

pub fn scan_local_directory(root_input: &str) -> Result<LocalRepoData, String> {
    let resolved_root = fs::canonicalize(root_input)
        .map_err(|_| format!("Directory does not exist or cannot be accessed: {}", root_input))?;
    let root_meta = fs::metadata(&resolved_root)
        .map_err(|_| format!("Directory does not exist: {}", resolved_root.display()))?;
    if !root_meta.is_dir() {
        return Err(format!("Path is not a directory: {}", resolved_root.display()));
    }

    let gitignore_rules = read_safe_text_file(&resolved_root.join(".gitignore"), 64_000)
        .map(|txt| compile_gitignore(&txt))
        .unwrap_or_default();

    let mut path_types = BTreeMap::new();
    let mut file_sizes = HashMap::new();
    let mut total_files = 0usize;
    let mut readme_path: Option<String> = None;

    let mut queue = VecDeque::new();
    queue.push_back(String::new());

    while let Some(current_rel) = queue.pop_front() {
        let current_abs = if current_rel.is_empty() {
            resolved_root.clone()
        } else {
            resolved_root.join(&current_rel)
        };

        let Ok(read_dir) = fs::read_dir(&current_abs) else {
            continue;
        };

        let mut entries: Vec<_> = read_dir.flatten().collect();
        entries.sort_by(|a, b| a.file_name().cmp(&b.file_name()));

        for entry in entries {
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let rel = if current_rel.is_empty() {
                name.clone()
            } else {
                format!("{}/{}", current_rel, name)
            };

            if ft.is_dir() {
                if is_always_ignored(&name) || name.starts_with('.') {
                    continue;
                }
                if matches_gitignore(&gitignore_rules, &rel, true) {
                    continue;
                }
                if path_types.len() >= MAX_SCAN_ENTRIES {
                    continue;
                }
                path_types.insert(rel.clone(), PathKind::Tree);
                queue.push_back(rel);
                continue;
            }

            if !ft.is_file() {
                continue;
            }
            if matches_gitignore(&gitignore_rules, &rel, false) {
                continue;
            }

            total_files += 1;
            if current_rel.is_empty() && readme_path.is_none() && README_RE.is_match(&name) {
                readme_path = Some(rel.clone());
            }

            if path_types.len() >= MAX_SCAN_ENTRIES {
                continue;
            }

            let size = entry.metadata().map(|m| m.len() as usize).unwrap_or(0);
            path_types.insert(rel.clone(), PathKind::Blob);
            file_sizes.insert(rel, size);
        }
    }

    let readme = readme_path
        .and_then(|rp| read_safe_text_file(&resolved_root.join(rp), MAX_README_BYTES))
        .unwrap_or_default();

    let project_name = resolved_root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| resolved_root.to_string_lossy().into_owned());

    Ok(LocalRepoData {
        project_name,
        root_path: Some(clean_path_string(&resolved_root)),
        source_kind: "disk".to_string(),
        path_types,
        file_sizes,
        readme,
        total_files,
        memory_files: None,
    })
}

pub fn build_from_uploaded_files(
    project_name: &str,
    files: &[UploadedLocalFile],
) -> LocalRepoData {
    let mut normalized: Vec<(String, &UploadedLocalFile)> = files
        .iter()
        .filter_map(|f| {
            let p = normalize_rel_path(&f.path);
            if p.is_empty() {
                None
            } else {
                Some((p, f))
            }
        })
        .collect();

    let top_segments: HashSet<&str> = normalized
        .iter()
        .filter_map(|(p, _)| p.split('/').next())
        .collect();

    let strip_prefix = if top_segments.len() == 1
        && normalized.iter().all(|(p, _)| p.contains('/'))
    {
        format!("{}/", top_segments.iter().next().unwrap())
    } else {
        String::new()
    };

    let inferred_name = if !project_name.trim().is_empty() {
        project_name.trim().to_string()
    } else if !strip_prefix.is_empty() {
        strip_prefix.trim_end_matches('/').to_string()
    } else {
        "local-project".to_string()
    };

    let mut path_types = BTreeMap::new();
    let mut file_sizes = HashMap::new();
    let mut memory_files = HashMap::new();
    let mut readme = String::new();
    let mut total_files = 0usize;

    for (raw_path, file) in normalized.drain(..) {
        let rel = if !strip_prefix.is_empty() {
            raw_path
                .strip_prefix(&strip_prefix)
                .unwrap_or(&raw_path)
                .to_string()
        } else {
            raw_path
        };
        if rel.is_empty() {
            continue;
        }
        let segments: Vec<&str> = rel.split('/').collect();
        if segments.iter().any(|s| is_always_ignored(s))
            || segments[..segments.len().saturating_sub(1)]
                .iter()
                .any(|s| s.starts_with('.'))
        {
            continue;
        }

        total_files += 1;
        if segments.len() == 1 && readme.is_empty() && README_RE.is_match(segments[0]) {
            readme = file.content.chars().take(MAX_README_BYTES).collect();
        }
        if path_types.len() >= MAX_SCAN_ENTRIES {
            continue;
        }

        for i in 1..segments.len() {
            let dir = segments[..i].join("/");
            path_types.entry(dir).or_insert(PathKind::Tree);
        }

        let size = file.size.unwrap_or(file.content.len());
        path_types.insert(rel.clone(), PathKind::Blob);
        file_sizes.insert(rel.clone(), size);
        if size <= MAX_LOCAL_FILE_BYTES && !file.content.contains('\0') {
            memory_files.insert(rel, file.content.clone());
        }
    }

    LocalRepoData {
        project_name: inferred_name,
        root_path: None,
        source_kind: "upload".to_string(),
        path_types,
        file_sizes,
        readme,
        total_files,
        memory_files: Some(memory_files),
    }
}

pub fn browse_local_dirs(raw_path: Option<&str>) -> Result<BrowseDirsResponse, String> {
    let base = match raw_path {
        Some(p) if !p.trim().is_empty() => PathBuf::from(p.trim()),
        _ => std::env::current_dir().map_err(|e| e.to_string())?,
    };
    let resolved = fs::canonicalize(&base).map_err(|e| format!("Cannot open directory: {}", e))?;
    if !resolved.is_dir() {
        return Err("Not a directory.".to_string());
    }

    let mut directories = Vec::new();
    let entries = fs::read_dir(&resolved).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else { continue };
        if !ft.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        directories.push(DirEntryItem {
            name: name.clone(),
            path: clean_path_string(&resolved.join(&name)),
        });
    }
    directories.sort_by(|a, b| a.name.cmp(&b.name));
    directories.truncate(120);

    let parent = resolved
        .parent()
        .filter(|p| *p != resolved.as_path())
        .map(clean_path_string);

    Ok(BrowseDirsResponse {
        current: clean_path_string(&resolved),
        parent,
        directories,
    })
}

pub fn read_local_inspector_path(
    root_path: &str,
    relative_path: &str,
) -> Result<LocalFileResponse, String> {
    let full = resolve_safe_local_path(root_path, relative_path)
        .ok_or_else(|| "Invalid relative path.".to_string())?;
    let meta = fs::metadata(&full).map_err(|_| format!("Path not found: {}", relative_path))?;

    if meta.is_dir() {
        let entries = fs::read_dir(&full).map_err(|e| e.to_string())?;
        let base_rel = relative_path.trim_end_matches('/');
        let mut children = Vec::new();
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let kind = if ft.is_dir() { "tree" } else { "blob" };
            children.push(TreeChildItem {
                name: name.clone(),
                kind: kind.to_string(),
                path: format!("{}/{}", base_rel, name),
            });
        }
        children.sort_by(|a, b| match (a.kind.as_str(), b.kind.as_str()) {
            ("tree", "blob") => std::cmp::Ordering::Less,
            ("blob", "tree") => std::cmp::Ordering::Greater,
            _ => a.name.cmp(&b.name),
        });
        children.truncate(200);
        return Ok(LocalFileResponse::Tree {
            path: relative_path.to_string(),
            children,
        });
    }

    let content = read_safe_text_file(&full, MAX_LOCAL_FILE_BYTES)
        .ok_or_else(|| "File is binary, too large (>512 KB), or unreadable.".to_string())?;
    Ok(LocalFileResponse::Blob {
        path: relative_path.to_string(),
        size: meta.len() as usize,
        content,
    })
}
