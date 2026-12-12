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
static TF_SOURCE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?m)^\s*(?:source|config_path)\s*=\s*"([^"\n]{1,300})""#).unwrap()
});
static TF_FILE_FN_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"\b(?:file|templatefile|filebase64|fileset)\s*\(\s*"([^"\n]{1,300})""#).unwrap()
});
static TF_PARENT_FN_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"\bfind_in_parent_folders\s*\(\s*"([^"\n]{1,200})""#).unwrap()
});
static TF_VAR_REF_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\bvar\.[A-Za-z_]\w*").unwrap());
static TF_LOCAL_REF_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\blocal\.[A-Za-z_]\w*").unwrap());
static SH_SOURCE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?m)^[\t ]*(?:source|\.)[\t ]+["']?([^\s"'#;|&()]{1,300})["']?"#).unwrap()
});
static SH_EXEC_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?:^|[\s;&|(])(?:(?:bash|sh|zsh|ksh|fish)\s+(?:-[a-zA-Z]+\s+)*)?["']?((?:\.\.?/|\$\{?[A-Za-z_]\w*\}?/|[A-Za-z0-9_.-]+/)*[^\s"'#;|&()]+\.(?:sh|bash|zsh|ksh|fish))["']?"#).unwrap()
});
static SH_SQL_FILE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?:-f|<)\s*["']?([^\s"'#;|&()]+\.(?:sql|psql|ddl|dml))["']?"#).unwrap()
});
static SH_TF_CHDIR_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"\b(?:terraform|tofu)\s+-chdir=["']?([^\s"'#;|&()]+)["']?"#).unwrap()
});
static SH_PY_EXEC_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"\bpython3?\s+["']?([^\s"'#;|&()]+\.py)["']?"#).unwrap()
});
static SQL_INCLUDE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?im)^[\t ]*(?:\\ir?|SOURCE|\.read)[\t ]+["']?([^\s"'#;]+)["']?"#).unwrap()
});
static SQL_DBT_REF_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"\{\{\s*ref\(\s*['"]([^'"]+)['"](?:\s*,\s*['"]([^'"]+)['"])?\s*\)\s*\}\}"#).unwrap()
});
static SQL_DBT_SOURCE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"\{\{\s*source\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)\s*\}\}"#).unwrap()
});
static SQL_TABLE_REF_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?i)\b(?:FROM|JOIN|INTO|UPDATE|REFERENCES|CALL|EXEC(?:UTE)?)\s+(?:[A-Za-z_]\w*\.)?["`\[]?([A-Za-z_][A-Za-z0-9_]{1,64})["`\]]?"#).unwrap()
});
static SQF_INCLUDE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?m)^[\t ]*#[\t ]*include[\t ]+["<]([^">\n]+)[">]"#).unwrap()
});
static SQF_PREP_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b(?:PREP|PREP_MAIN|FUNC|QFUNC|DFUNC)\s*\(\s*([A-Za-z_]\w*)\s*\)").unwrap()
});
static SQF_SUBPREP_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\bSUBPREP\s*\(\s*([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*)\s*\)").unwrap()
});
static SQF_EFUNC_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b(?:EFUNC|QEFUNC|DEFUNC|FUNC_INNER)\s*\(\s*([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*)\s*\)").unwrap()
});
static SQF_PATHTOF_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b(?:PATHTOF|QPATHTOF)\s*\(\s*([^)\n]+?)\s*\)").unwrap()
});
static SQF_PATHTOEF_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b(?:PATHTOEF|QPATHTOEF)\s*\(\s*([A-Za-z_]\w*)\s*,\s*([^)\n]+?)\s*\)").unwrap()
});
static SQF_EXECVM_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?i)\b(?:execVM|preprocessFileLineNumbers|preprocessFile)\s*\(?\s*["']([^"'\n]+)["']"#).unwrap()
});
static SQF_FNC_CALL_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b([A-Za-z][A-Za-z0-9]*)_([A-Za-z][A-Za-z0-9_]*)_fnc_([A-Za-z_]\w*)\b").unwrap()
});
static SQF_SIMPLE_FNC_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b([A-Za-z][A-Za-z0-9]*)_fnc_([A-Za-z_]\w*)\b").unwrap()
});
static SHELL_VAR_PREFIX_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"^(?:\$\{?[A-Za-z_]\w*\}?|\$\([^)]+\))/"#).unwrap()
});
static SQL_PREFIX_STRIP_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^(?:v?\d+[_-]+|(?:create|alter|drop|init|seed|insert|query|view|fn|sp|proc)_+)").unwrap()
});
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
    sql_by_name: HashMap<String, Option<String>>,
    sqf_by_comp_func: HashMap<(String, String), String>,
    has_sqf: bool,
}

fn sqf_addon_root(path: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = path.split('/').collect();
    for i in 0..parts.len().saturating_sub(1) {
        if matches!(
            parts[i].to_lowercase().as_str(),
            "addons" | "optionals" | "compats"
        ) && i + 1 < parts.len()
        {
            let root = parts[..=i + 1].join("/");
            let comp = parts[i + 1].to_lowercase();
            return Some((root, comp));
        }
    }
    None
}

impl ReferenceResolver {
    pub fn new(path_types: &BTreeMap<String, PathKind>) -> Self {
        let mut blobs = HashSet::new();
        let mut trees = HashSet::new();
        let mut by_stem: HashMap<String, Vec<String>> = HashMap::new();
        let mut type_files: HashMap<&'static str, HashMap<String, Option<String>>> = HashMap::new();
        let mut sql_by_name: HashMap<String, Option<String>> = HashMap::new();
        let mut sqf_by_comp_func: HashMap<(String, String), String> = HashMap::new();
        let mut has_sqf = false;

        for (path, kind) in path_types {
            if *kind == PathKind::Tree {
                trees.insert(path.clone());
                continue;
            }
            blobs.insert(path.clone());
            let stem = stem_of(path).to_string();
            by_stem.entry(stem.clone()).or_default().push(path.clone());

            let ext = extension_of(path);
            if matches!(ext.as_str(), ".sqf" | ".fsm" | ".ext") {
                has_sqf = true;
                if ext == ".sqf" {
                    let lower_stem = stem.to_lowercase();
                    if let Some((_, comp)) = sqf_addon_root(path) {
                        let func_name = lower_stem
                            .strip_prefix("fnc_")
                            .or_else(|| lower_stem.strip_prefix("fn_"))
                            .unwrap_or(&lower_stem)
                            .to_string();
                        sqf_by_comp_func
                            .entry((comp, func_name))
                            .or_insert_with(|| path.clone());
                    }
                }
            }

            if matches!(ext.as_str(), ".sql" | ".psql" | ".plsql" | ".ddl" | ".dml") {
                let lower_stem = stem.to_lowercase();
                let normalized = SQL_PREFIX_STRIP_RE.replace(&lower_stem, "").into_owned();
                for key in [lower_stem, normalized] {
                    if key.len() < 2 {
                        continue;
                    }
                    match sql_by_name.get(&key) {
                        None => {
                            sql_by_name.insert(key, Some(path.clone()));
                        }
                        Some(Some(existing)) if existing != path => {
                            sql_by_name.insert(key, None);
                        }
                        _ => {}
                    }
                }
            }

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
            sql_by_name,
            sqf_by_comp_func,
            has_sqf,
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

    fn resolve_tf_target(&self, dir: &str, raw_spec: &str) -> Option<String> {
        let cleaned = raw_spec
            .trim()
            .replace("${path.module}/", "./")
            .replace("${path.root}/", "")
            .replace("${path.cwd}/", "")
            .replace('\\', "/");
        // Strip Terraform //submodule syntax into a combined relative path
        let normalized = cleaned.replace("//", "/");
        let spec = normalized.trim_end_matches('/');
        if spec.is_empty()
            || spec.starts_with("http://")
            || spec.starts_with("https://")
            || spec.starts_with("git::")
            || spec.starts_with("github.com/")
            || spec.starts_with("registry.terraform.io/")
        {
            return None;
        }

        let resolved = if spec.starts_with('.') {
            join_rel(dir, spec)?
        } else {
            spec.trim_start_matches('/').to_string()
        };

        if self.blobs.contains(&resolved) {
            return Some(resolved);
        }
        for entry in ["main.tf", "terragrunt.hcl", "variables.tf", "outputs.tf"] {
            let cand = format!("{}/{}", resolved, entry);
            if self.blobs.contains(&cand) {
                return Some(cand);
            }
        }
        if self.trees.contains(&resolved) {
            let prefix = format!("{}/", resolved);
            let mut first_tf: Option<&String> = None;
            for b in &self.blobs {
                if b.starts_with(&prefix)
                    && b.ends_with(".tf")
                    && !b[prefix.len()..].contains('/')
                    && first_tf.map_or(true, |cur| b < cur)
                {
                    first_tf = Some(b);
                }
            }
            if let Some(f) = first_tf {
                return Some(f.clone());
            }
            return Some(resolved);
        }
        self.by_suffix(&resolved)
    }

    fn resolve_terraform(
        &self,
        path: &str,
        text: &str,
        out: &mut Vec<String>,
        seen: &mut HashSet<String>,
    ) {
        let dir = dirname(path);
        for caps in TF_SOURCE_RE.captures_iter(text) {
            if let Some(target) = self.resolve_tf_target(dir, &caps[1]) {
                if seen.insert(target.clone()) {
                    out.push(target);
                }
            }
        }
        for caps in TF_FILE_FN_RE.captures_iter(text) {
            if let Some(target) = self.resolve_tf_target(dir, &caps[1]) {
                if seen.insert(target.clone()) {
                    out.push(target);
                }
            }
        }
        for caps in TF_PARENT_FN_RE.captures_iter(text) {
            let fname = &caps[1];
            let mut cur = dir;
            loop {
                let cand = if cur.is_empty() {
                    fname.to_string()
                } else {
                    format!("{}/{}", cur, fname)
                };
                if cand != path && self.blobs.contains(&cand) {
                    if seen.insert(cand.clone()) {
                        out.push(cand);
                    }
                    break;
                }
                if cur.is_empty() {
                    break;
                }
                cur = dirname(cur);
            }
        }
        // Sibling variables.tf / locals.tf wiring within the same Terraform module directory
        let base_name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
        if base_name != "variables.tf" && TF_VAR_REF_RE.is_match(text) {
            let sib = if dir.is_empty() {
                "variables.tf".to_string()
            } else {
                format!("{}/variables.tf", dir)
            };
            if self.blobs.contains(&sib) && seen.insert(sib.clone()) {
                out.push(sib);
            }
        }
        if base_name != "locals.tf" && TF_LOCAL_REF_RE.is_match(text) {
            let sib = if dir.is_empty() {
                "locals.tf".to_string()
            } else {
                format!("{}/locals.tf", dir)
            };
            if self.blobs.contains(&sib) && seen.insert(sib.clone()) {
                out.push(sib);
            }
        }
    }

    fn resolve_shell_path(&self, dir: &str, raw: &str) -> Option<String> {
        let stripped = SHELL_VAR_PREFIX_RE.replace(raw.trim(), "").into_owned();
        let cleaned = stripped.replace('\\', "/");
        if cleaned.is_empty()
            || cleaned.starts_with('/')
            || cleaned.contains('$')
            || cleaned.starts_with('-')
        {
            return None;
        }
        if let Some(rel) = join_rel(dir, &cleaned) {
            if self.blobs.contains(&rel) {
                return Some(rel);
            }
        }
        let from_root = cleaned.trim_start_matches("./");
        if self.blobs.contains(from_root) {
            return Some(from_root.to_string());
        }
        self.by_suffix(from_root)
    }

    fn resolve_shell(
        &self,
        path: &str,
        text: &str,
        out: &mut Vec<String>,
        seen: &mut HashSet<String>,
    ) {
        let dir = dirname(path);
        for caps in SH_SOURCE_RE.captures_iter(text) {
            if let Some(file) = self.resolve_shell_path(dir, &caps[1]) {
                if seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }
        for caps in SH_EXEC_RE.captures_iter(text) {
            if let Some(file) = self.resolve_shell_path(dir, &caps[1]) {
                if seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }
        for caps in SH_SQL_FILE_RE.captures_iter(text) {
            if let Some(file) = self.resolve_shell_path(dir, &caps[1]) {
                if seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }
        for caps in SH_TF_CHDIR_RE.captures_iter(text) {
            if let Some(target) = self.resolve_tf_target(dir, &caps[1]) {
                if seen.insert(target.clone()) {
                    out.push(target);
                }
            }
        }
        for caps in SH_PY_EXEC_RE.captures_iter(text) {
            if let Some(file) = self.resolve_shell_path(dir, &caps[1]) {
                if seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }
    }

    fn resolve_sql(
        &self,
        path: &str,
        text: &str,
        out: &mut Vec<String>,
        seen: &mut HashSet<String>,
    ) {
        let dir = dirname(path);
        for caps in SQL_INCLUDE_RE.captures_iter(text) {
            let raw = caps[1].trim().trim_end_matches(';');
            if let Some(file) = self.resolve_shell_path(dir, raw) {
                if seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }
        for caps in SQL_DBT_REF_RE.captures_iter(text) {
            let model = caps.get(2).map(|m| m.as_str()).unwrap_or(&caps[1]).to_lowercase();
            if let Some(Some(file)) = self.sql_by_name.get(&model) {
                if seen.insert(file.clone()) {
                    out.push(file.clone());
                }
            }
        }
        for caps in SQL_DBT_SOURCE_RE.captures_iter(text) {
            let table = caps[2].to_lowercase();
            if let Some(Some(file)) = self.sql_by_name.get(&table) {
                if seen.insert(file.clone()) {
                    out.push(file.clone());
                }
            }
        }
        // Strip SQL -- line comments and /* */ block comments before matching table/view references
        let no_block = BLOCK_COMMENT_RE.replace_all(text, " ");
        let mut cleaned = String::with_capacity(no_block.len());
        for line in no_block.lines() {
            let code = line.split("--").next().unwrap_or(line);
            cleaned.push_str(code);
            cleaned.push('\n');
        }
        for caps in SQL_TABLE_REF_RE.captures_iter(&cleaned) {
            let ident = caps[1].to_lowercase();
            if matches!(
                ident.as_str(),
                "select" | "where" | "set" | "values" | "table" | "view" | "index" | "dual"
                    | "unnest" | "generate_series" | "lateral" | "only" | "temp" | "temporary"
                    | "if" | "not" | "exists" | "as" | "on" | "using" | "inner" | "left"
                    | "right" | "outer" | "cross" | "full" | "union" | "all"
            ) {
                continue;
            }
            if let Some(Some(file)) = self.sql_by_name.get(&ident) {
                if file != path && seen.insert(file.clone()) {
                    out.push(file.clone());
                }
            }
        }
    }

    fn resolve_arma_virtual_path(
        &self,
        dir: &str,
        addon_root: Option<&str>,
        raw: &str,
    ) -> Option<String> {
        let mut norm = raw.trim().trim_matches('"').trim_matches('\'').replace('\\', "/");
        if norm.is_empty() {
            return None;
        }
        // Strip Arma PBO virtual prefixes like \z\ace\addons\... or \x\cba\addons\...
        let lower = norm.to_lowercase();
        if let Some(idx) = lower.find("/addons/") {
            norm = norm[idx + 1..].to_string();
        } else if let Some(idx) = lower.find("/optionals/") {
            norm = norm[idx + 1..].to_string();
        } else if let Some(idx) = lower.find("/compats/") {
            norm = norm[idx + 1..].to_string();
        } else {
            norm = norm.trim_start_matches('/').to_string();
        }

        if self.blobs.contains(&norm) {
            return Some(norm);
        }
        if let Some(rel) = join_rel(dir, &norm) {
            if self.blobs.contains(&rel) {
                return Some(rel);
            }
        }
        if let Some(root) = addon_root {
            if let Some(rel) = join_rel(root, &norm) {
                if self.blobs.contains(&rel) {
                    return Some(rel);
                }
            }
        }
        self.by_suffix(&norm)
    }

    fn resolve_sqf_func(&self, comp: &str, name: &str) -> Option<String> {
        let comp_l = comp.to_lowercase();
        let name_l = name.to_lowercase();
        if let Some(hit) = self.sqf_by_comp_func.get(&(comp_l.clone(), name_l.clone())) {
            return Some(hit.clone());
        }
        for prefix in ["fnc_", "fn_"] {
            let f = format!("{}/functions/{}{}.sqf", comp_l, prefix, name_l);
            if let Some(hit) = self.by_suffix(&f) {
                return Some(hit);
            }
        }
        None
    }

    fn resolve_sqf(
        &self,
        path: &str,
        text: &str,
        out: &mut Vec<String>,
        seen: &mut HashSet<String>,
    ) {
        let dir = dirname(path);
        let addon = sqf_addon_root(path);
        let addon_root = addon.as_ref().map(|(r, _)| r.as_str());
        let current_comp = addon.as_ref().map(|(_, c)| c.as_str());

        let no_block = BLOCK_COMMENT_RE.replace_all(text, " ");
        let stripped = LINE_COMMENT_RE.replace_all(&no_block, " ");

        // #include directives (both relative and \z\mod\addons\... virtual paths)
        for caps in SQF_INCLUDE_RE.captures_iter(&stripped) {
            if let Some(file) = self.resolve_arma_virtual_path(dir, addon_root, &caps[1]) {
                if file != path && seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }

        // CBA / ACE3 same-component macros: PREP(foo), FUNC(foo), QFUNC(foo)
        if let Some(comp) = current_comp {
            for caps in SQF_PREP_RE.captures_iter(&stripped) {
                if let Some(file) = self.resolve_sqf_func(comp, &caps[1]) {
                    if file != path && seen.insert(file.clone()) {
                        out.push(file);
                    }
                }
            }
            for caps in SQF_SUBPREP_RE.captures_iter(&stripped) {
                let sub = &caps[1];
                let fname = &caps[2];
                if let Some(root) = addon_root {
                    let cand = format!("{}/functions/{}/fnc_{}.sqf", root, sub, fname);
                    if self.blobs.contains(&cand) && cand != path && seen.insert(cand.clone()) {
                        out.push(cand);
                    }
                }
            }
        }

        // Cross-component macros: EFUNC(comp, foo), QEFUNC(comp, foo), FUNC_INNER(comp, foo)
        for caps in SQF_EFUNC_RE.captures_iter(&stripped) {
            if let Some(file) = self.resolve_sqf_func(&caps[1], &caps[2]) {
                if file != path && seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }

        // PATHTOF(...) and PATHTOEF(comp, ...)
        for caps in SQF_PATHTOF_RE.captures_iter(&stripped) {
            if let Some(file) = self.resolve_arma_virtual_path(dir, addon_root, &caps[1]) {
                if file != path && seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }
        for caps in SQF_PATHTOEF_RE.captures_iter(&stripped) {
            let comp = caps[1].trim();
            let rel = caps[2].trim().replace('\\', "/");
            let cand = format!("addons/{}/{}", comp, rel.trim_start_matches('/'));
            let found = if self.blobs.contains(&cand) {
                Some(cand)
            } else {
                self.by_suffix(&format!("{}/{}", comp, rel.trim_start_matches('/')))
            };
            if let Some(file) = found {
                if file != path && seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }

        // Vanilla SQF execVM / preprocessFile / preprocessFileLineNumbers
        for caps in SQF_EXECVM_RE.captures_iter(&stripped) {
            if let Some(file) = self.resolve_arma_virtual_path(dir, addon_root, &caps[1]) {
                if file != path && seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }

        // Direct compiled function calls: ace_medical_fnc_addDamage or TAG_fnc_foo
        for caps in SQF_FNC_CALL_RE.captures_iter(&stripped) {
            let comp = &caps[2];
            let fname = &caps[3];
            if let Some(file) = self.resolve_sqf_func(comp, fname) {
                if file != path && seen.insert(file.clone()) {
                    out.push(file);
                }
            }
        }
        for caps in SQF_SIMPLE_FNC_RE.captures_iter(&stripped) {
            let tag = &caps[1];
            if tag.eq_ignore_ascii_case("bis") {
                continue;
            }
            let fname = &caps[2];
            for prefix in ["fnc_", "fn_"] {
                let key = format!("{}{}", prefix, fname);
                if let Some(cands) = self.by_stem.get(&key) {
                    if cands.len() == 1 {
                        let file = &cands[0];
                        if file.ends_with(".sqf") && file != path && seen.insert(file.clone()) {
                            out.push(file.clone());
                        }
                    }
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
        } else if matches!(ext.as_str(), ".tf" | ".tfvars" | ".hcl") {
            self.resolve_terraform(path, text, &mut out, &mut seen);
        } else if matches!(ext.as_str(), ".sh" | ".bash" | ".zsh" | ".ksh" | ".fish") {
            self.resolve_shell(path, text, &mut out, &mut seen);
        } else if matches!(ext.as_str(), ".sql" | ".psql" | ".plsql" | ".ddl" | ".dml") {
            self.resolve_sql(path, text, &mut out, &mut seen);
        } else if matches!(ext.as_str(), ".sqf" | ".fsm" | ".ext") {
            self.resolve_sqf(path, text, &mut out, &mut seen);
        } else if matches!(ext.as_str(), ".c" | ".cc" | ".cpp" | ".h" | ".hpp") {
            self.resolve_include(path, text, &mut out, &mut seen);
            if self.has_sqf {
                self.resolve_sqf(path, text, &mut out, &mut seen);
            }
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
