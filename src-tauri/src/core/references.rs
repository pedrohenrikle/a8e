use std::collections::{BTreeMap, HashMap, HashSet};

use once_cell::sync::Lazy;
use regex::Regex;

use super::types::PathKind;

pub const MAX_REFERENCES_PER_FILE: usize = 40;

const JS_EXTENSIONS: &[&str] = &[
    ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte",
];

static JS_SOURCE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\.(?:[cm]?[jt]sx?|vue|svelte)$").unwrap());
static JVM_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\.(?:java|kts?|scala)$").unwrap());
static TYPE_NAME_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Z][A-Za-z0-9]{2,}$").unwrap());
static JS_IMPORT_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?:\bfrom|\bimport|\brequire\s*\()\s*\(?\s*["']([^"'\n]{1,300})["']"#).unwrap()
});
static JS_ALIAS_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[~@#]/(.+)$").unwrap());
static JS_SCOPED_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^@[^/]+/([^/]+)").unwrap());
static JS_EXT_SWAP_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\.(m|c)?js(x?)$").unwrap());
static PY_FROM_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?m)^[\t ]*from[\t ]+(\.*)([\w.]*)[\t ]+import[\t ]+(\([^)]*\)|[^\n#]+)")
        .unwrap()
});
static PY_IMPORT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?m)^[\t ]*import[\t ]+([^\n#]+)").unwrap());
static RUST_BRACE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b(crate|super|self)((?:::[A-Za-z_]\w*)*)::\{([^{}]*)\}").unwrap()
});
static RUST_PATH_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\b(crate|super|self)((?:::[A-Za-z_]\w*)+)").unwrap());
static RUST_MOD_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?m)^[\t ]*(?:pub(?:\([^)]*\))?[\t ]+)?mod[\t ]+([A-Za-z_]\w*)[\t ]*;").unwrap()
});
static RUST_USE_LINE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?m)^[\t ]*(?:pub(?:\([^)]*\))?[\t ]+)?use[\t ]+([A-Za-z_]\w*)::([^;]+);").unwrap()
});
static GO_SINGLE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?m)^[\t ]*import[\t ]*(?:[\w.]+[\t ]+)?"([^"\n]+)""#).unwrap());
static GO_BLOCK_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?ms)^[\t ]*import[\t ]*\(([\s\S]*?)\)").unwrap());
static GO_STR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#""([^"\n]+)""#).unwrap());
static JVM_IMPORT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?m)^[\t ]*import[\t ]+(?:static[\t ]+)?([\w.]+)").unwrap());
static C_INCLUDE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?m)^[\t ]*#[\t ]*include[\t ]*"([^"\n]+)""#).unwrap());
static PHP_USE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?m)^[\t ]*use[\t ]+([\w\\]+)").unwrap());
static PHP_REQ_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"\b(?:require|include)(?:_once)?\s*\(?\s*(?:__DIR__\s*\.\s*)?["']([^"'\n]+\.php)["']"#)
        .unwrap()
});
static RUBY_REQ_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"\brequire_relative\s*\(?\s*["']([^"'\n]+)["']"#).unwrap());
static BLOCK_COMMENT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)/\*.*?\*/").unwrap());
static LINE_COMMENT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"//[^\n]*").unwrap());
static PASCAL_WORD_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b[A-Z][A-Za-z0-9]{2,}\b").unwrap());

fn extension_of(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    match name.rfind('.') {
        Some(dot) if dot > 0 => name[dot..].to_lowercase(),
        _ => String::new(),
    }
}

fn stem_of(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    match name.rfind('.') {
        Some(dot) if dot > 0 => &name[..dot],
        _ => name,
    }
}

fn dirname(path: &str) -> &str {
    match path.rfind('/') {
        Some(idx) => &path[..idx],
        None => "",
    }
}

fn join_rel(base: &str, relative: &str) -> Option<String> {
    let mut parts: Vec<&str> = if base.is_empty() {
        Vec::new()
    } else {
        base.split('/').collect()
    };
    for part in relative.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            if parts.is_empty() {
                return None;
            }
            parts.pop();
        } else {
            parts.push(part);
        }
    }
    Some(parts.join("/"))
}

fn type_family(path: &str) -> Option<&'static str> {
    let ext = extension_of(path);
    match ext.as_str() {
        ".cs" => Some("cs"),
        ".java" | ".kt" | ".kts" | ".scala" => Some("jvm"),
        ".swift" => Some("swift"),
        ".php" => Some("php"),
        _ => None,
    }
}

pub struct ReferenceResolver {
    blobs: HashSet<String>,
    trees: HashSet<String>,
    by_stem: HashMap<String, Vec<String>>,
    type_files: HashMap<&'static str, HashMap<String, Option<String>>>,
}

impl ReferenceResolver {
    pub fn new(path_types: &BTreeMap<String, PathKind>) -> Self {
        let mut blobs = HashSet::new();
        let mut trees = HashSet::new();
        let mut by_stem: HashMap<String, Vec<String>> = HashMap::new();
        let mut type_files: HashMap<&'static str, HashMap<String, Option<String>>> = HashMap::new();

        for (path, kind) in path_types {
            if *kind == PathKind::Tree {
                trees.insert(path.clone());
                continue;
            }
            blobs.insert(path.clone());
            let stem = stem_of(path).to_string();
            by_stem.entry(stem.clone()).or_default().push(path.clone());

            if let Some(fam) = type_family(path) {
                if TYPE_NAME_RE.is_match(&stem) && stem.chars().any(|c| c.is_ascii_lowercase()) {
                    let entry = type_files.entry(fam).or_default();
                    if entry.contains_key(&stem) {
                        entry.insert(stem, None);
                    } else {
                        entry.insert(stem, Some(path.clone()));
                    }
                }
            }
        }

        Self {
            blobs,
            trees,
            by_stem,
            type_files,
        }
    }

    fn by_suffix(&self, suffix: &str) -> Option<String> {
        let stem = stem_of(suffix);
        let suffix_slash = format!("/{}", suffix);
        let mut best: Option<&String> = None;
        if let Some(candidates) = self.by_stem.get(stem) {
            for cand in candidates {
                if cand != suffix && !cand.ends_with(&suffix_slash) {
                    continue;
                }
                if best.map_or(true, |b| cand.len() < b.len()) {
                    best = Some(cand);
                }
            }
        }
        best.cloned()
    }

    fn js_file(&self, base: &str) -> Option<String> {
        if self.blobs.contains(base) && !extension_of(base).is_empty() {
            return Some(base.to_string());
        }
        let swapped = JS_EXT_SWAP_RE
            .replace(base, |caps: &regex::Captures| {
                let kind = caps.get(1).map(|m| m.as_str()).unwrap_or("");
                let x = caps.get(2).map(|m| m.as_str()).unwrap_or("");
                if !kind.is_empty() {
                    format!(".{}ts", kind)
                } else {
                    format!(".ts{}", x)
                }
            })
            .into_owned();
        if swapped != base && self.blobs.contains(&swapped) {
            return Some(swapped);
        }
        for ext in JS_EXTENSIONS {
            let candidate = format!("{}{}", base, ext);
            if self.blobs.contains(&candidate) {
                return Some(candidate);
            }
        }
        for ext in JS_EXTENSIONS {
            let candidate = format!("{}/index{}", base, ext);
            if self.blobs.contains(&candidate) {
                return Some(candidate);
            }
        }
        None
    }

    fn resolve_js(&self, path: &str, text: &str, out: &mut Vec<String>, seen: &mut HashSet<String>) {
        let dir = dirname(path);
        for caps in JS_IMPORT_RE.captures_iter(text) {
            let spec = &caps[1];
            if spec.starts_with('.') {
                if let Some(base) = join_rel(dir, spec) {
                    if let Some(file) = self.js_file(&base) {
                        if seen.insert(file.clone()) {
                            out.push(file);
                        }
                    }
                }
                continue;
            }
            if let Some(alias_caps) = JS_ALIAS_RE.captures(spec) {
                let alias = &alias_caps[1];
                let file = self
                    .js_file(&format!("src/{}", alias))
                    .or_else(|| self.js_file(alias));
                if let Some(f) = file {
                    if seen.insert(f.clone()) {
                        out.push(f);
                    }
                }
                continue;
            }
            if let Some(scoped_caps) = JS_SCOPED_RE.captures(spec) {
                let bare = &scoped_caps[1];
                for root in ["packages", "apps", "libs"] {
                    let folder = format!("{}/{}", root, bare);
                    if self.trees.contains(&folder) {
                        if seen.insert(folder.clone()) {
                            out.push(folder);
                        }
                        break;
                    }
                }
            }
        }
    }

    fn python_module(&self, module_name: &str) -> Option<String> {
        let rel = module_name.replace('.', "/");
        self.by_suffix(&format!("{}.py", rel))
            .or_else(|| self.by_suffix(&format!("{}/__init__.py", rel)))
    }

    fn resolve_python(
        &self,
        path: &str,
        text: &str,
        out: &mut Vec<String>,
        seen: &mut HashSet<String>,
    ) {
        let dir = dirname(path);
        for caps in PY_FROM_RE.captures_iter(text) {
            let dots = caps[1].len();
            let module_name = &caps[2];
            let names: Vec<&str> = caps[3]
                .split(',')
                .filter_map(|n| {
                    let cleaned = n.trim().trim_matches(|c| c == '(' || c == ')').trim();
                    let first = cleaned.split_whitespace().next()?;
                    if !first.is_empty() && first.chars().all(|c| c.is_alphanumeric() || c == '_') {
                        Some(first)
                    } else {
                        None
                    }
                })
                .collect();

            if dots > 0 {
                let mut base = dir.to_string();
                let mut ok = true;
                for _ in 1..dots {
                    if base.is_empty() {
                        ok = false;
                        break;
                    }
                    base = dirname(&base).to_string();
                }
                if !ok {
                    continue;
                }
                let folder = if module_name.is_empty() {
                    Some(base)
                } else {
                    join_rel(&base, &module_name.replace('.', "/"))
                };
                let Some(folder) = folder else { continue };

                let mut matched_sub = false;
                for name in &names {
                    let child = [
                        format!("{}/{}.py", folder, name),
                        format!("{}/{}/__init__.py", folder, name),
                    ]
                    .into_iter()
                    .find(|c| self.blobs.contains(c));
                    if let Some(c) = child {
                        if seen.insert(c.clone()) {
                            out.push(c);
                        }
                        matched_sub = true;
                    }
                }
                if !matched_sub {
                    let file = [format!("{}.py", folder), format!("{}/__init__.py", folder)]
                        .into_iter()
                        .find(|c| self.blobs.contains(c));
                    if let Some(f) = file {
                        if seen.insert(f.clone()) {
                            out.push(f);
                        }
                    }
                }
                continue;
            }

            let mut matched_sub = false;
            for name in &names {
                if let Some(child) = self.python_module(&format!("{}.{}", module_name, name)) {
                    if seen.insert(child.clone()) {
                        out.push(child);
                    }
                    matched_sub = true;
                }
            }
            if !matched_sub {
                if let Some(file) = self.python_module(module_name) {
                    if seen.insert(file.clone()) {
                        out.push(file);
                    }
                }
            }
        }

        for caps in PY_IMPORT_RE.captures_iter(text) {
            for entry in caps[1].split(',') {
                let Some(module_name) = entry.trim().split_whitespace().next() else {
                    continue;
                };
                if module_name
                    .chars()
                    .all(|c| c.is_alphanumeric() || c == '_' || c == '.')
                {
                    if let Some(file) = self.python_module(module_name) {
                        if seen.insert(file.clone()) {
                            out.push(file);
                        }
                    }
                }
            }
        }
    }

    fn resolve_rust(
        &self,
        path: &str,
        text: &str,
        out: &mut Vec<String>,
        seen: &mut HashSet<String>,
    ) {
        let dir = dirname(path);
        let crate_root = match path.find("src/") {
            Some(pos) => format!("{}src", &path[..pos]),
            None => dir.to_string(),
        };
        let stem = stem_of(path);
        let self_dir = if matches!(stem, "mod" | "lib" | "main") {
            dir.to_string()
        } else if dir.is_empty() {
            stem.to_string()
        } else {
            format!("{}/{}", dir, stem)
        };

        let module_file = |base: &str, segments: &[&str]| -> Option<String> {
            for len in (1..=segments.len()).rev() {
                let mut parts = Vec::with_capacity(len + 1);
                if !base.is_empty() {
                    parts.push(base);
                }
                parts.extend_from_slice(&segments[..len]);
                let prefix = parts.join("/");
                let rs = format!("{}.rs", prefix);
                if self.blobs.contains(&rs) {
                    return Some(rs);
                }
                let mod_rs = format!("{}/mod.rs", prefix);
                if self.blobs.contains(&mod_rs) {
                    return Some(mod_rs);
                }
            }
            None
        };

        let mut resolve_path = |anchor: &str, rest: &[&str]| {
            let mut base = match anchor {
                "crate" => crate_root.clone(),
                "self" => self_dir.clone(),
                _ => dirname(&self_dir).to_string(),
            };
            let mut idx = 0;
            while idx < rest.len() && rest[idx] == "super" {
                base = dirname(&base).to_string();
                idx += 1;
            }
            if let Some(file) = module_file(&base, &rest[idx..]) {
                if file != path && seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        };

        for caps in RUST_BRACE_RE.captures_iter(text) {
            let anchor = &caps[1];
            let prefix: Vec<&str> = caps[2].split("::").filter(|s| !s.is_empty()).collect();
            for item in caps[3].split(',') {
                let cleaned = item.trim().split_whitespace().next().unwrap_or("");
                let segs: Vec<&str> = cleaned.split("::").filter(|s| !s.is_empty()).collect();
                if !segs.is_empty() && segs[0] != "self" {
                    let mut full = prefix.clone();
                    full.extend(segs);
                    resolve_path(anchor, &full);
                }
            }
            if !prefix.is_empty() {
                resolve_path(anchor, &prefix);
            }
        }

        for caps in RUST_PATH_RE.captures_iter(text) {
            let segs: Vec<&str> = caps[2].split("::").filter(|s| !s.is_empty()).collect();
            resolve_path(&caps[1], &segs);
        }

        for caps in RUST_MOD_RE.captures_iter(text) {
            if let Some(file) = module_file(&self_dir, &[&caps[1]]) {
                if seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }

        // Resolve binary -> sibling lib crate imports (e.g. `use my_crate_lib::core::analyzer::...` or `use my_crate_lib::{run_gui}`)
        let sibling_lib = if crate_root.is_empty() {
            "lib.rs".to_string()
        } else {
            format!("{}/lib.rs", crate_root)
        };
        let has_sibling_lib = self.blobs.contains(&sibling_lib) && sibling_lib != path;
        if has_sibling_lib {
            for caps in RUST_USE_LINE_RE.captures_iter(text) {
                let first = &caps[1];
                if matches!(first, "std" | "core" | "alloc" | "crate" | "super" | "self") {
                    continue;
                }
                let rest = caps[2].trim();
                let before_brace = rest.split('{').next().unwrap_or(rest).trim_end_matches("::");
                let segs: Vec<&str> = before_brace
                    .split("::")
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && *s != "*")
                    .collect();
                if segs.is_empty() {
                    // e.g. `use my_lib::{run_gui, APP_VERSION};` -> points directly to sibling lib.rs
                    if seen.insert(sibling_lib.clone()) {
                        out.push(sibling_lib.clone());
                    }
                } else {
                    let mut matched = false;
                    for len in (1..=segs.len()).rev() {
                        if let Some(file) = module_file(&crate_root, &segs[..len]) {
                            if file != path && seen.insert(file.clone()) {
                                out.push(file);
                            }
                            matched = true;
                            break;
                        }
                    }
                    if !matched && rest.starts_with('{') && seen.insert(sibling_lib.clone()) {
                        out.push(sibling_lib.clone());
                    }
                }
            }
        }
    }

    fn resolve_go(&self, text: &str, out: &mut Vec<String>, seen: &mut HashSet<String>) {
        let mut specs = Vec::new();
        for caps in GO_SINGLE_RE.captures_iter(text) {
            specs.push(caps[1].to_string());
        }
        for block in GO_BLOCK_RE.captures_iter(text) {
            for caps in GO_STR_RE.captures_iter(&block[1]) {
                specs.push(caps[1].to_string());
            }
        }
        for spec in specs {
            let segs: Vec<&str> = spec.split('/').collect();
            if !segs.first().map_or(false, |s| s.contains('.')) {
                continue;
            }
            for start in 1..segs.len() {
                let folder = segs[start..].join("/");
                if self.trees.contains(&folder) {
                    if seen.insert(folder.clone()) {
                        out.push(folder);
                    }
                    break;
                }
            }
        }
    }

    fn resolve_jvm(&self, text: &str, out: &mut Vec<String>, seen: &mut HashSet<String>) {
        for caps in JVM_IMPORT_RE.captures_iter(text) {
            let segs: Vec<&str> = caps[1].split('.').collect();
            for drop in [0usize, 1usize] {
                if segs.len() < 2 + drop {
                    continue;
                }
                let rel = segs[..segs.len() - drop].join("/");
                let file = self
                    .by_suffix(&format!("{}.java", rel))
                    .or_else(|| self.by_suffix(&format!("{}.kt", rel)))
                    .or_else(|| self.by_suffix(&format!("{}.scala", rel)));
                if let Some(f) = file {
                    if seen.insert(f.clone()) {
                        out.push(f);
                    }
                    break;
                }
            }
        }
    }

    fn resolve_include(
        &self,
        path: &str,
        text: &str,
        out: &mut Vec<String>,
        seen: &mut HashSet<String>,
    ) {
        let dir = dirname(path);
        for caps in C_INCLUDE_RE.captures_iter(text) {
            let spec = &caps[1];
            if let Some(rel) = join_rel(dir, spec) {
                if self.blobs.contains(&rel) {
                    if seen.insert(rel.clone()) {
                        out.push(rel);
                    }
                    continue;
                }
            }
            let stripped = spec.trim_start_matches("../").trim_start_matches("./");
            if let Some(f) = self.by_suffix(stripped) {
                if seen.insert(f.clone()) {
                    out.push(f);
                }
            }
        }
    }

    fn resolve_php(
        &self,
        path: &str,
        text: &str,
        out: &mut Vec<String>,
        seen: &mut HashSet<String>,
    ) {
        for caps in PHP_USE_RE.captures_iter(text) {
            let segs: Vec<&str> = caps[1].split('\\').filter(|s| !s.is_empty()).collect();
            if segs.len() < 2 {
                continue;
            }
            let tail = segs[segs.len() - 2..].join("/");
            if let Some(f) = self.by_suffix(&format!("{}.php", tail)) {
                if seen.insert(f.clone()) {
                    out.push(f);
                }
            }
        }
        let dir = dirname(path);
        for caps in PHP_REQ_RE.captures_iter(text) {
            if let Some(rel) = join_rel(dir, &caps[1]) {
                if self.blobs.contains(&rel) && seen.insert(rel.clone()) {
                    out.push(rel);
                }
            }
        }
    }

    fn resolve_ruby(
        &self,
        path: &str,
        text: &str,
        out: &mut Vec<String>,
        seen: &mut HashSet<String>,
    ) {
        let dir = dirname(path);
        for caps in RUBY_REQ_RE.captures_iter(text) {
            if let Some(rel) = join_rel(dir, &caps[1]) {
                let file = if rel.ends_with(".rb") {
                    rel
                } else {
                    format!("{}.rb", rel)
                };
                if self.blobs.contains(&file) && seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }
    }

    fn resolve_type_names(
        &self,
        path: &str,
        text: &str,
        out: &mut Vec<String>,
        seen: &mut HashSet<String>,
    ) {
        let Some(fam) = type_family(path) else { return };
        let Some(names) = self.type_files.get(fam) else { return };
        let no_block = BLOCK_COMMENT_RE.replace_all(text, " ");
        let stripped = LINE_COMMENT_RE.replace_all(&no_block, " ");
        let mut seen_words = HashSet::new();
        for mat in PASCAL_WORD_RE.find_iter(&stripped) {
            let word = mat.as_str();
            if !seen_words.insert(word) {
                continue;
            }
            if let Some(Some(file)) = names.get(word) {
                if file != path && seen.insert(file.clone()) {
                    out.push(file.clone());
                }
            }
        }
    }

    pub fn resolve(&self, path: &str, text: &str) -> Vec<String> {
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        seen.insert(path.to_string());

        let ext = extension_of(path);
        if JS_SOURCE_RE.is_match(path) {
            self.resolve_js(path, text, &mut out, &mut seen);
        } else if ext == ".py" {
            self.resolve_python(path, text, &mut out, &mut seen);
        } else if ext == ".rs" {
            self.resolve_rust(path, text, &mut out, &mut seen);
        } else if ext == ".go" {
            self.resolve_go(text, &mut out, &mut seen);
        } else if matches!(ext.as_str(), ".c" | ".cc" | ".cpp" | ".h" | ".hpp") {
            self.resolve_include(path, text, &mut out, &mut seen);
        } else if ext == ".rb" {
            self.resolve_ruby(path, text, &mut out, &mut seen);
        }

        if JVM_RE.is_match(path) {
            self.resolve_jvm(text, &mut out, &mut seen);
        }
        if ext == ".php" {
            self.resolve_php(path, text, &mut out, &mut seen);
        }
        self.resolve_type_names(path, text, &mut out, &mut seen);

        out.truncate(MAX_REFERENCES_PER_FILE);
        out
    }
}
