use std::collections::{HashMap, HashSet};
use std::time::Instant;

use once_cell::sync::Lazy;
use regex::Regex;

use super::node_roles::{classify_node_role, role_spec, NODE_ROLE_ORDER};
use super::references::ReferenceResolver;
use super::scanner::{
    build_from_uploaded_files, normalize_rel_path, scan_local_directory, LocalRepoData,
    MAX_LOCAL_FILE_BYTES,
};
use super::types::{
    normalize_diagram_text, DetailLevel, DiagramEdgeStyle, DiagramGraph, DiagramGraphEdge,
    DiagramGraphGroup, DiagramGraphNode, DiagramNodeShape, DiagramReadout, DiagramResult,
    FileIndexEntry, GenerateRequestPayload, GenerationStats, PathKind, ReadoutComponent,
    ReadoutConnection, ReadoutEntryPoint, ReadoutGroup, ScopeOption,
};

const MAX_DEEP_READ_FILES: usize = 10_000;
const MAX_FILE_INDEX_ENTRIES: usize = 2_500;
const MAX_AVAILABLE_SCOPES: usize = 80;
const MAX_NODE_FILE_HINT_LENGTH: usize = 34;

struct DetailBudget {
    max_nodes: usize,
    max_groups: usize,
    max_edges: usize,
    max_core_modules: usize,
    group_penalty: f64,
}

fn budget_for_detail(level: DetailLevel) -> DetailBudget {
    match level {
        DetailLevel::Overview => DetailBudget {
            max_nodes: 28,
            max_groups: 8,
            max_edges: 64,
            max_core_modules: 20,
            group_penalty: 3.5,
        },
        DetailLevel::Detailed => DetailBudget {
            max_nodes: 64,
            max_groups: 14,
            max_edges: 150,
            max_core_modules: 40,
            group_penalty: 2.0,
        },
        DetailLevel::Deep => DetailBudget {
            max_nodes: 150,
            max_groups: 26,
            max_edges: 360,
            max_core_modules: 80,
            group_penalty: 0.75,
        },
    }
}

struct FileInsight {
    path: String,
    refs: Vec<String>,
    lines: usize,
    is_barrel: bool,
    has_tauri_cmd: bool,
    has_tauri_client: bool,
    sql_defs: Vec<String>,
    sql_uses: Vec<String>,
}

static EXCLUDED_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(^|/)(?:\.[^/]+|tests?|__tests__|__mocks__|mocks?|testdata|fixtures?|e2e|cypress|examples?(?:_src)?|samples?|demos?|stories|storybook|docs?(?:_src)?|tutorials?(?:_src)?|documentation|bench|benchmarks?|vendor|third_party|node_modules|dist|build|generated|migrations?|alembic|assets|locales?|translations?)(/|$)|(?:\.test(?:-d)?|\.spec|\.generated|\.min|\.stories|\.designer)\.|(?:_pb2(?:_grpc)?\.py|\.pb(?:\.gw)?\.go|\.g\.cs)$|(?:^|/)(?:test\.[^/]+|bench(?:mark|marker)?\.[^/]+|test_[^/]+|[^/]+_test\.[^/]+)$").unwrap()
});
static BARREL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?:^|/)(?:index|mod|__init__)\.[^/]+$").unwrap());
static SOURCE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|swift|cs|cpp|cc|c|h|hpp|rb|php|ex|exs|scala|clj|vue|svelte|proto|graphql|tf|tfvars|hcl|sh|bash|zsh|ksh|fish|sql|psql|plsql|ddl|dml|sqf|fsm|ext|lua|zig|dart|groovy|nix|prisma|sol)$").unwrap()
});
static MANIFEST_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:package\.json|Cargo\.toml|go\.mod|pyproject\.toml|requirements\.txt|build\.gradle(?:\.kts)?|mix\.exs|composer\.json|Gemfile|CMakeLists\.txt|hemtt\.toml|addon\.toml)$").unwrap()
});
static SENSITIVE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:.*(?:secrets?|credentials?|passwords?|private[_-]?key).*|\.env.*|.*\.(?:pem|key|p12|pfx))$").unwrap()
});
static SUPPORTING_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:types?|index|mod|__init__|constants?|utils?|helpers?|errors?|[^/]*Error)\.[^/]+$|\.d\.ts$").unwrap()
});
static REEXPORT_LINE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^(?:export\s+(?:\*|\{[^}]*\}|type\s+\{[^}]*\})\s+from\s|export\s+\*\s+as\s|(?:pub(?:\([^)]*\))?\s+)?(?:mod|use)\s|from\s+\.\S*\s+import\s)").unwrap()
});

// Ranking regexes
static SCORE_MAIN_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(?:main|apps?|server|applications?|Program)\.").unwrap());
static SCORE_ROUTE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(?:route|\+server|\+page\.server)\.[cm]?[jt]sx?$").unwrap());
static SCORE_PAGE_CLIENT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)page-client\.[cm]?[jt]sx?$").unwrap());
static SCORE_PAGE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^page\.[jt]sx$").unwrap());
static SCORE_HOOK_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^use[A-Z].*\.[cm]?[jt]sx?$").unwrap());
static SCORE_INDEX_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(?:index|lib|mod)\.").unwrap());
static SCORE_MID_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:controller|manager|routes|query|ingest|search|auth|parser|context|session|templating)").unwrap()
});
static SCORE_HIGH_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:webhook|router|routes|routing|handler|controller|tasks|worker|pipeline|engine|manager|repository|storage|database|client|service)").unwrap()
});
static SCORE_PIPE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:pipeline|engine|orchestrat|review|retriev|embedding|inference|query|ingest)").unwrap()
});
static SCORE_LOW_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:config|types|constants|utils|helpers|schema|models)").unwrap()
});
static SCORE_TELEM_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:analytics|telemetry|instrumentation|logger|logging)").unwrap()
});
static SCORE_HEALTH_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?:^|/)(?:healthz?|readyz?|livez?)(?:/|\.)").unwrap());
static SCORE_SCRIPTS_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?:^|/)scripts?/").unwrap());
static SCORE_SHELL_OR_SQF_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\.(?:sh|bash|zsh|ksh|fish|sqf|sql|psql|ddl|dml|tf|hcl)$").unwrap());
static SCORE_SQF_ENTRY_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^(?:xeh_(?:preinit|postinit|prep)|init(?:server|playerlocal|player)?|description\.ext|cfgfunctions|cfgeventhandlers|config\.cpp)").unwrap()
});
static SCORE_TF_ENTRY_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^(?:main|providers?|backend|network|cluster|vpc|database|iam)\.tf$|^terragrunt\.hcl$").unwrap()
});
static SCORE_SH_ENTRY_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^(?:entrypoint|install|setup|deploy|run|start|bootstrap|init|build)\.(?:sh|bash|zsh)$").unwrap()
});
static SCORE_SQL_ENTRY_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^(?:schema|init|main|database|seed|tables|views)\.(?:sql|psql|ddl)$").unwrap()
});
static SCORE_TESTCLIENT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(?:testclient|conftest)\.").unwrap());
static SCORE_JVM_ACT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?:activity|service)\.(?:kt|java)$").unwrap());
static SCORE_IFACE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^I[A-Z].*\.(?:java|kt|cs)$|\.d\.ts$").unwrap());

pub fn is_manifest_path(path: &str) -> bool {
    MANIFEST_RE.is_match(path)
}

pub fn is_architecture_source(path: &str) -> bool {
    !EXCLUDED_RE.is_match(path)
        && !SENSITIVE_RE.is_match(path)
        && (SOURCE_RE.is_match(path) || MANIFEST_RE.is_match(path))
}

fn score_path(path: &str) -> f64 {
    let name = path.rsplit('/').next().unwrap_or(path);
    let depth = path.split('/').count() as f64;
    // Do not penalize deeply nested modules; only a tiny tie-breaker so deep files rank on merit
    let mut value = 20.0 - (depth * 0.25).min(2.0);
    if MANIFEST_RE.is_match(path) {
        value += if path.contains('/') { 5.0 } else { 45.0 };
    }
    if SCORE_MAIN_RE.is_match(name) {
        value += 28.0;
    }
    if SCORE_ROUTE_RE.is_match(name) {
        value += 32.0;
    }
    if SCORE_PAGE_CLIENT_RE.is_match(name) {
        value += 22.0;
    }
    if SCORE_PAGE_RE.is_match(name) {
        value += 16.0;
    }
    if SCORE_HOOK_RE.is_match(name) {
        value += 22.0;
    }
    if SCORE_INDEX_RE.is_match(name) {
        value += if depth <= 3.0 { 22.0 } else { 2.0 };
    }
    if SCORE_MID_RE.is_match(name) {
        value += 10.0;
    }
    if SCORE_HIGH_RE.is_match(name) {
        value += 22.0;
    }
    if SCORE_PIPE_RE.is_match(name) {
        value += 18.0;
    }
    if SCORE_LOW_RE.is_match(name) {
        value -= 6.0;
    }
    if SCORE_TELEM_RE.is_match(name) {
        value -= 25.0;
    }
    if SCORE_HEALTH_RE.is_match(path) {
        value -= 30.0;
    }
    if SCORE_SCRIPTS_RE.is_match(path) && !SCORE_SHELL_OR_SQF_RE.is_match(name) {
        value -= 35.0;
    }
    if SCORE_SQF_ENTRY_RE.is_match(name) {
        value += 26.0;
    } else if name.to_lowercase().starts_with("fnc_") && name.to_lowercase().ends_with(".sqf") {
        value += 14.0;
    }
    if SCORE_TF_ENTRY_RE.is_match(name) {
        value += 26.0;
    } else if name.to_lowercase().ends_with(".tf") {
        value += 12.0;
    }
    if SCORE_SH_ENTRY_RE.is_match(name) {
        value += 24.0;
    } else if matches!(
        name.rsplit('.').next().unwrap_or("").to_lowercase().as_str(),
        "sh" | "bash" | "zsh"
    ) {
        value += 10.0;
    }
    if SCORE_SQL_ENTRY_RE.is_match(name) {
        value += 24.0;
    } else if matches!(
        name.rsplit('.').next().unwrap_or("").to_lowercase().as_str(),
        "sql" | "psql" | "plsql" | "ddl" | "dml"
    ) {
        value += 12.0;
    }
    if SCORE_TESTCLIENT_RE.is_match(name) {
        value -= 35.0;
    }
    if SCORE_JVM_ACT_RE.is_match(name) {
        value += 18.0;
    }
    if SCORE_IFACE_RE.is_match(name) {
        value -= 20.0;
    }
    value
}

struct Candidate {
    path: String,
    directory: String,
    area: String,
    score: f64,
    base: f64,
    manifest: bool,
}

fn rank_source_paths(repo: &LocalRepoData, limit: usize) -> (Vec<String>, usize) {
    let mut candidates = Vec::new();
    let mut discovered = 0usize;

    for (path, kind) in &repo.path_types {
        if *kind != PathKind::Blob || !is_architecture_source(path) {
            continue;
        }
        discovered += 1;
        let size = repo.file_sizes.get(path).copied();
        if size.map_or(false, |s| s > MAX_LOCAL_FILE_BYTES) {
            continue;
        }
        let value = score_path(path);
        let directory = match path.rfind('/') {
            Some(idx) => path[..idx].to_string(),
            None => String::new(),
        };
        let area = directory
            .split('/')
            .take(2)
            .collect::<Vec<_>>()
            .join("/");
        let sz = size.unwrap_or(0) as f64;
        let base = value
            - if size.map_or(false, |s| s < 250) { 15.0 } else { 0.0 }
            - if size.map_or(false, |s| s < 2000) && BARREL_RE.is_match(path) {
                18.0
            } else {
                0.0
            }
            + (1.0 + sz / 1000.0).log2().min(10.0);

        candidates.push(Candidate {
            path: path.clone(),
            directory,
            area,
            score: value,
            base,
            manifest: MANIFEST_RE.is_match(path),
        });
    }

    // Fallback for SQL-only repositories whose .sql files live inside migrations/
    if candidates.is_empty() {
        for (path, kind) in &repo.path_types {
            let low = path.to_lowercase();
            if *kind != PathKind::Blob
                || SENSITIVE_RE.is_match(path)
                || !(low.ends_with(".sql") || low.ends_with(".psql") || low.ends_with(".ddl"))
            {
                continue;
            }
            discovered += 1;
            let size = repo.file_sizes.get(path).copied();
            if size.map_or(false, |s| s > MAX_LOCAL_FILE_BYTES) {
                continue;
            }
            let value = score_path(path);
            let directory = match path.rfind('/') {
                Some(idx) => path[..idx].to_string(),
                None => String::new(),
            };
            let area = directory.split('/').take(2).collect::<Vec<_>>().join("/");
            let sz = size.unwrap_or(0) as f64;
            let base = value + (1.0 + sz / 1000.0).log2().min(10.0);
            candidates.push(Candidate {
                path: path.clone(),
                directory,
                area,
                score: value,
                base,
                manifest: false,
            });
        }
    }

    let mut priorities: Vec<f64> = candidates.iter().map(|c| c.base).collect();
    let mut by_group: HashMap<String, Vec<usize>> = HashMap::new();
    for (idx, c) in candidates.iter().enumerate() {
        by_group
            .entry(format!("d:{}", c.directory))
            .or_default()
            .push(idx);
        by_group
            .entry(format!("a:{}", c.area))
            .or_default()
            .push(idx);
    }

    let mut taken = vec![false; candidates.len()];
    let mut selected = Vec::with_capacity(limit);
    let mut dir_counts: HashMap<String, usize> = HashMap::new();
    let mut area_counts: HashMap<String, usize> = HashMap::new();
    let mut manifests = 0usize;

    while selected.len() < limit {
        let mut best: Option<usize> = None;
        for idx in 0..candidates.len() {
            if taken[idx] || (candidates[idx].manifest && manifests >= 1) {
                continue;
            }
            let better = match best {
                None => true,
                Some(b) => {
                    let pa = priorities[idx];
                    let pb = priorities[b];
                    if (pa - pb).abs() > 1e-9 {
                        pa > pb
                    } else {
                        match candidates[idx].path.cmp(&candidates[b].path) {
                            std::cmp::Ordering::Less => true,
                            std::cmp::Ordering::Greater => false,
                            std::cmp::Ordering::Equal => candidates[idx].score > candidates[b].score,
                        }
                    }
                }
            };
            if better {
                best = Some(idx);
            }
        }
        let Some(best_idx) = best else { break };
        taken[best_idx] = true;
        let picked_dir = candidates[best_idx].directory.clone();
        let picked_area = candidates[best_idx].area.clone();
        let is_man = candidates[best_idx].manifest;
        selected.push(candidates[best_idx].path.clone());

        *dir_counts.entry(picked_dir.clone()).or_insert(0) += 1;
        *area_counts.entry(picked_area.clone()).or_insert(0) += 1;
        if is_man {
            manifests += 1;
        }

        for key in [format!("d:{}", picked_dir), format!("a:{}", picked_area)] {
            if let Some(members) = by_group.get(&key) {
                for &m_idx in members {
                    let c = &candidates[m_idx];
                    let dc = *dir_counts.get(&c.directory).unwrap_or(&0) as f64;
                    let ac = *area_counts.get(&c.area).unwrap_or(&0) as f64;
                    priorities[m_idx] = c.base - 5.0 * dc - 3.0 * ac;
                }
            }
        }
    }

    (selected, discovered)
}

fn is_reexport_barrel(text: &str) -> bool {
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|l| {
            !l.is_empty()
                && !l.starts_with("//")
                && !l.starts_with('#')
                && !l.starts_with('*')
                && !l.starts_with("/*")
        })
        .collect();
    if lines.is_empty() {
        return true;
    }
    let decls = lines.iter().filter(|l| REEXPORT_LINE_RE.is_match(l)).count();
    (decls as f64) / (lines.len() as f64) >= 0.6
}

fn to_valid_id(raw: &str, used: &mut HashSet<String>, prefix: &str) -> String {
    let mut base = String::new();
    let mut prev_us = false;
    for ch in raw.to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            base.push(ch);
            prev_us = false;
        } else if !prev_us && !base.is_empty() {
            base.push('_');
            prev_us = true;
        }
    }
    let mut base = base.trim_matches('_').to_string();
    if base.is_empty() || !base.chars().next().unwrap().is_ascii_lowercase() {
        base = format!("{}_{}", prefix, if base.is_empty() { "item" } else { &base });
    }
    if base.len() > 40 {
        base.truncate(40);
        base = base.trim_end_matches('_').to_string();
    }
    let mut candidate = base.clone();
    let mut counter = 2usize;
    while used.contains(&candidate) {
        candidate = format!("{}_{}", base, counter);
        counter += 1;
    }
    used.insert(candidate.clone());
    candidate
}

static ACRONYM_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^(?:api|ui|cli|db|sql|mcp|sse|og|r2|s3|ai|llm|rag|http|url|svg|png|css|html|json|auth|jwt|oauth|sdk|rpc|ws|kv|sqf|xeh|cba|ace|pbo|hcl|tf|vpc|iam|eks|ecs|rds|sqs|sns|cdn|dns|tls|ssl|sh|dbt|ddl|dml|cte|udf)$").unwrap()
});
static CAMEL_SPLIT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"([a-z0-9])([A-Z])").unwrap());

fn humanize_segment(segment: &str) -> String {
    let without_ext = match segment.rfind('.') {
        Some(dot) if dot > 0 => &segment[..dot],
        _ => segment,
    };
    let unbracketed = without_ext
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(without_ext);
    let spaced = CAMEL_SPLIT_RE.replace_all(unbracketed, "$1 $2");
    let cleaned = spaced.replace(['-', '_'], " ");
    let words: Vec<String> = cleaned
        .split_whitespace()
        .map(|w| {
            if ACRONYM_RE.is_match(w) {
                w.to_uppercase()
            } else {
                let mut chars = w.chars();
                match chars.next() {
                    Some(first) => {
                        format!(
                            "{}{}",
                            first.to_uppercase(),
                            chars.as_str().to_lowercase()
                        )
                    }
                    None => String::new(),
                }
            }
        })
        .collect();
    if words.is_empty() {
        segment.to_string()
    } else {
        words.join(" ")
    }
}

static GENERIC_STEM_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^(?:route|page|index|mod|main|app|server|__init__|lib|types|schema|config|utils|helpers)$").unwrap()
});

fn label_for_path(file_path: &str, insight: Option<&FileInsight>) -> String {
    let parts: Vec<&str> = file_path.split('/').collect();
    let file_name = *parts.last().unwrap_or(&file_path);
    let stem = match file_name.rfind('.') {
        Some(dot) if dot > 0 => &file_name[..dot],
        _ => file_name,
    };
    let ext = match file_name.rfind('.') {
        Some(dot) if dot > 0 => file_name[dot + 1..].to_lowercase(),
        _ => String::new(),
    };
    let parent = if parts.len() >= 2 {
        parts[parts.len() - 2]
    } else {
        ""
    };
    let grand = if parts.len() >= 3 {
        parts[parts.len() - 3]
    } else {
        ""
    };

    let lower_stem = stem.to_lowercase();
    let has_tauri_cmd = insight.map_or(false, |i| i.has_tauri_cmd);
    let has_tauri_client = insight.map_or(false, |i| i.has_tauri_client);

    // Clean, expressive titles for common architectural entry/bridge files
    if lower_stem == "app" && matches!(ext.as_str(), "tsx" | "jsx" | "vue" | "svelte") {
        return "App Shell".to_string();
    }
    if lower_stem == "main" && ext == "rs" {
        return "CLI Entry".to_string();
    }
    if lower_stem == "lib" && ext == "rs" {
        if has_tauri_cmd {
            return "Tauri Commands".to_string();
        }
        return "Library Core".to_string();
    }
    if matches!(lower_stem.as_str(), "backend" | "ipc" | "bridge") && has_tauri_client {
        return "Backend IPC".to_string();
    }
    // SQF / Arma 3 readable labels
    if ext == "sqf" {
        if let Some(stripped) = lower_stem.strip_prefix("fnc_").or_else(|| lower_stem.strip_prefix("fn_")) {
            let orig_suffix = &stem[stem.len() - stripped.len()..];
            return humanize_segment(orig_suffix).chars().take(48).collect();
        }
        if lower_stem.starts_with("xeh_") && !parent.is_empty() && parent != "addons" {
            return format!("{} {}", humanize_segment(parent), humanize_segment(stem))
                .chars()
                .take(48)
                .collect();
        }
    }
    if matches!(lower_stem.as_str(), "xeh_prep" | "cfgfunctions" | "cfgeventhandlers")
        && !parent.is_empty()
        && parent != "addons"
    {
        return format!("{} {}", humanize_segment(parent), humanize_segment(stem))
            .chars()
            .take(48)
            .collect();
    }
    // Terraform readable labels (include module/env folder for main.tf, variables.tf, outputs.tf)
    if matches!(ext.as_str(), "tf" | "hcl")
        && matches!(
            lower_stem.as_str(),
            "main" | "variables" | "outputs" | "providers" | "backend" | "locals" | "terragrunt"
        )
        && !parent.is_empty()
    {
        return format!("{} {}", humanize_segment(parent), humanize_segment(stem))
            .chars()
            .take(48)
            .collect();
    }

    let label = if GENERIC_STEM_RE.is_match(stem) && !parent.is_empty() {
        let clean_parent = if parent == "src" && !grand.is_empty() {
            grand
                .strip_prefix("src-")
                .unwrap_or(grand)
        } else {
            parent
        };
        if (stem.eq_ignore_ascii_case("route") || stem.eq_ignore_ascii_case("page"))
            && !grand.is_empty()
            && !matches!(grand, "app" | "src")
        {
            format!("{} {}", humanize_segment(grand), humanize_segment(parent))
        } else if clean_parent == "src" {
            format!("{} Entry", humanize_segment(stem))
        } else if lower_stem == "types" && ext == "rs" {
            format!("Rust {} Types", humanize_segment(clean_parent))
        } else {
            format!("{} {}", humanize_segment(clean_parent), humanize_segment(stem))
        }
    } else {
        humanize_segment(file_name)
    };
    label.chars().take(48).collect()
}

static IPC_BRIDGE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:backend|ipc|bridge|tauri-?bridge|native-?bridge)\.[cm]?[jt]sx?$").unwrap()
});
static UI_LAYER_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:client|components?|pages?|views?|screens?|ui|frontend|web|hooks?)(/|$)").unwrap()
});
static SHARED_LAYER_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:shared|contracts?|schemas?|types?|common|models?|proto)(/|$)").unwrap()
});
static STORAGE_LAYER_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:storage|store|db|database|persistence|cache|repositories|prisma|drizzle)(/|$)").unwrap()
});
static API_LAYER_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:api|routes?|router|controllers?|handlers?|endpoints?|server|http)(/|$)").unwrap()
});
static WORKER_LAYER_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:workers?|jobs?|queues?|pipelines?|streams?|events?|scheduler)(/|$)").unwrap()
});
static CORE_LAYER_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:core|engine|analyzer|compiler|runtime|domain|kernel)(/|$)").unwrap()
});

fn is_inside_scope(file_path: &str, focus: &str) -> bool {
    file_path == focus
        || file_path
            .strip_prefix(focus)
            .map_or(false, |rest| rest.starts_with('/'))
}

fn infer_group_key(
    file_path: &str,
    has_tauri_client: bool,
    focus_path: Option<&str>,
) -> String {
    if let Some(focus) = focus_path {
        if is_inside_scope(file_path, focus) {
            let rel = file_path
                .strip_prefix(focus)
                .and_then(|r| r.strip_prefix('/'))
                .unwrap_or("");
            if let Some((sub, _)) = rel.split_once('/') {
                return format!("focus_sub_{}", sub.to_lowercase());
            }
            return "focus_root".to_string();
        }
        return "external_boundary".to_string();
    }

    let lower = file_path.to_lowercase();
    let parts: Vec<&str> = file_path.split('/').collect();

    // Arma 3 / SQF modular addons: addons/<component>/...
    for i in 0..parts.len().saturating_sub(1) {
        if matches!(
            parts[i].to_lowercase().as_str(),
            "addons" | "optionals" | "compats"
        ) && i + 1 < parts.len()
        {
            return format!("addon_{}", parts[i + 1].to_lowercase());
        }
    }
    if lower.starts_with("extensions/") {
        return "rust_extensions".to_string();
    }

    // Terraform / HCL grouping
    if lower.ends_with(".tf") || lower.ends_with(".tfvars") || lower.ends_with(".hcl") {
        if lower.contains("/modules/") || lower.starts_with("modules/") {
            return "tf_modules".to_string();
        }
        if lower.contains("/environments/")
            || lower.starts_with("environments/")
            || lower.contains("/envs/")
            || lower.starts_with("envs/")
        {
            return "tf_environments".to_string();
        }
        if parts.len() <= 1 {
            return "tf_root".to_string();
        }
        return format!("tf_{}", parts[0].to_lowercase());
    }

    // SQL / dbt grouping
    if lower.ends_with(".sql")
        || lower.ends_with(".psql")
        || lower.ends_with(".plsql")
        || lower.ends_with(".ddl")
        || lower.ends_with(".dml")
    {
        if lower.contains("/staging/") || lower.contains("stg_") {
            return "sql_staging".to_string();
        }
        if lower.contains("/marts/") || lower.contains("/analytics/") {
            return "sql_marts".to_string();
        }
        if lower.contains("/views/") {
            return "sql_views".to_string();
        }
        if lower.contains("/functions/") || lower.contains("/procedures/") {
            return "sql_routines".to_string();
        }
        return "sql_schema".to_string();
    }

    // Shell / Bash grouping
    if lower.ends_with(".sh")
        || lower.ends_with(".bash")
        || lower.ends_with(".zsh")
        || lower.ends_with(".ksh")
        || lower.ends_with(".fish")
    {
        if lower.contains("/lib/") || lower.contains("/helpers/") || lower.contains("/common/") {
            return "shell_lib".to_string();
        }
        return "shell_scripts".to_string();
    }

    // Tauri / desktop runtime bridge
    if lower.starts_with("src-tauri/src/") {
        let rest = &lower["src-tauri/src/".len()..];
        if !rest.contains('/') {
            return "runtime_bridge".to_string();
        }
        if rest.starts_with("core/") {
            return "rust_core".to_string();
        }
        let seg = rest.split('/').next().unwrap_or("rust_core");
        return format!("rust_{}", seg);
    }

    if IPC_BRIDGE_RE.is_match(&lower) && has_tauri_client {
        return "runtime_bridge".to_string();
    }

    if SHARED_LAYER_RE.is_match(&lower) {
        return "shared_contracts".to_string();
    }
    if STORAGE_LAYER_RE.is_match(&lower) {
        return "storage_state".to_string();
    }
    if WORKER_LAYER_RE.is_match(&lower) {
        return "workers_pipeline".to_string();
    }
    if UI_LAYER_RE.is_match(&lower) {
        return "interactive_ui".to_string();
    }
    if CORE_LAYER_RE.is_match(&lower) {
        return if lower.ends_with(".rs") {
            "rust_core".to_string()
        } else {
            "core_engine".to_string()
        };
    }
    if API_LAYER_RE.is_match(&lower) {
        return "api_server".to_string();
    }

    if parts.len() <= 1 {
        return "root".to_string();
    }
    let start = if matches!(parts[0], "src" | "lib" | "app" | "pkg" | "internal") && parts.len() > 2
    {
        1
    } else {
        0
    };
    parts[start].to_string()
}

fn label_for_group_key(key: &str, focus_path: Option<&str>) -> String {
    if key == "external_boundary" {
        return "External Connections".to_string();
    }
    if key == "focus_root" {
        if let Some(fp) = focus_path {
            let tail = fp.rsplit('/').next().unwrap_or(fp);
            return format!("{} Core", humanize_segment(tail))
                .chars()
                .take(48)
                .collect();
        }
        return "Focused Core".to_string();
    }
    if let Some(sub) = key.strip_prefix("focus_sub_") {
        return humanize_segment(sub).chars().take(48).collect();
    }
    if let Some(comp) = key.strip_prefix("addon_") {
        return format!("Addon · {}", humanize_segment(comp))
            .chars()
            .take(48)
            .collect();
    }
    if let Some(tf_area) = key.strip_prefix("tf_") {
        return match tf_area {
            "root" => "Terraform Root".to_string(),
            "modules" => "Terraform Modules".to_string(),
            "environments" => "Terraform Environments".to_string(),
            other => format!("Infra · {}", humanize_segment(other))
                .chars()
                .take(48)
                .collect(),
        };
    }
    match key {
        "interactive_ui" => "Interactive UI".to_string(),
        "runtime_bridge" => "Runtime Bridge".to_string(),
        "rust_core" => "Rust Analysis Engine".to_string(),
        "rust_extensions" => "Native Extensions".to_string(),
        "core_engine" => "Core Engine".to_string(),
        "shared_contracts" => "Shared Contracts".to_string(),
        "storage_state" => "Storage & State".to_string(),
        "api_server" => "API & Server".to_string(),
        "workers_pipeline" => "Workers & Pipelines".to_string(),
        "sql_schema" => "SQL & Schema".to_string(),
        "sql_staging" => "SQL Staging".to_string(),
        "sql_marts" => "SQL Data Marts".to_string(),
        "sql_views" => "SQL Views".to_string(),
        "sql_routines" => "SQL Routines".to_string(),
        "shell_scripts" => "Shell Automation".to_string(),
        "shell_lib" => "Shell Libraries".to_string(),
        "root" => "Entry & Config".to_string(),
        other => other
            .split('/')
            .map(humanize_segment)
            .collect::<Vec<_>>()
            .join(" · ")
            .chars()
            .take(48)
            .collect(),
    }
}

fn tone_for_group(group_id: &str, group_label: &str, used_index: usize) -> &'static str {
    let lower = format!("{} {}", group_id, group_label).to_lowercase();
    if lower.contains("ui") || lower.contains("client") || lower.contains("frontend") || lower.contains("component") {
        "toneMint"
    } else if lower.contains("bridge") || lower.contains("runtime") || lower.contains("api") || lower.contains("server") || lower.contains("route") {
        "toneBlue"
    } else if lower.contains("engine") || lower.contains("core") || lower.contains("analyz") || lower.contains("rust") {
        "toneAmber"
    } else if lower.contains("shared") || lower.contains("contract") || lower.contains("type") || lower.contains("schema") {
        "toneRose"
    } else if lower.contains("storage") || lower.contains("state") || lower.contains("db") || lower.contains("cache") {
        "toneTeal"
    } else if lower.contains("worker") || lower.contains("queue") || lower.contains("stream") || lower.contains("pipeline") {
        "toneIndigo"
    } else {
        const PALETTE: [&str; 6] = [
            "toneMint",
            "toneBlue",
            "toneAmber",
            "toneRose",
            "toneTeal",
            "toneIndigo",
        ];
        PALETTE[used_index % PALETTE.len()]
    }
}

static SHAPE_DB_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:store|storage|db|database|redis|upstash|postgres|sqlite|r2|s3|cache|prisma|drizzle|mongo|kv)").unwrap()
});
static SHAPE_QUEUE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?:queue|worker|job|cron|scheduler|broker|bus|event)").unwrap());
static SHAPE_HEX_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:router|route|gateway|dispatcher|pipeline|orchestrat|planner|proxy)")
        .unwrap()
});
static SQL_CREATE_OBJ_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?i)\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+|MATERIALIZED\s+)?(?:TABLE|VIEW|FUNCTION|PROCEDURE|TYPE)\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:[A-Za-z_]\w*\.)?["`\[]?([A-Za-z_][A-Za-z0-9_]{1,64})["`\]]?"#).unwrap()
});
static SQL_USE_OBJ_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?i)\b(?:FROM|JOIN|INTO|UPDATE|REFERENCES|CALL|EXEC(?:UTE)?)\s+(?:[A-Za-z_]\w*\.)?["`\[]?([A-Za-z_][A-Za-z0-9_]{1,64})["`\]]?"#).unwrap()
});
static TAURI_CMD_ATTR_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?m)^\s*#\[tauri::command\]").unwrap());
static BUILD_CONFIG_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:(?:vite|next|tailwind|postcss|eslint|prettier|vitest|jest|webpack|rollup|babel|tsconfig)\.config\.[^/]+|build\.rs)$").unwrap()
});
static STYLE_ONLY_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\.(?:css|scss|sass|less)$").unwrap());

fn infer_shape(path: &str) -> DiagramNodeShape {
    if SHAPE_DB_RE.is_match(path) {
        DiagramNodeShape::Database
    } else if SHAPE_QUEUE_RE.is_match(path) {
        DiagramNodeShape::Queue
    } else if SHAPE_HEX_RE.is_match(path) {
        DiagramNodeShape::Hexagon
    } else {
        DiagramNodeShape::Box
    }
}

fn infer_edge_label(from_path: &str, to_path: &str) -> &'static str {
    let to_lower = to_path.to_lowercase();
    let from_lower = from_path.to_lowercase();
    let to_name = to_lower.rsplit('/').next().unwrap_or(&to_lower);
    let from_name = from_lower.rsplit('/').next().unwrap_or(&from_lower);

    if to_name.ends_with(".tf") || to_name.ends_with(".hcl") || to_name.ends_with(".tfvars") {
        if to_name == "variables.tf" {
            "reads variables"
        } else if to_name == "locals.tf" {
            "uses locals"
        } else if from_name.ends_with(".sh") || from_name.ends_with(".bash") {
            "applies Terraform"
        } else {
            "provisions module"
        }
    } else if to_name.ends_with(".sql")
        || to_name.ends_with(".psql")
        || to_name.ends_with(".ddl")
        || to_name.ends_with(".dml")
    {
        if from_name.ends_with(".sh") || from_name.ends_with(".bash") {
            "executes SQL"
        } else if from_name.ends_with(".tf") || from_name.ends_with(".hcl") {
            "loads SQL"
        } else {
            "queries / refs"
        }
    } else if to_name.ends_with(".sh")
        || to_name.ends_with(".bash")
        || to_name.ends_with(".zsh")
    {
        if from_name.ends_with(".tf") || from_name.ends_with(".hcl") {
            "runs provisioner"
        } else {
            "sources / runs"
        }
    } else if to_name.ends_with(".sqf") {
        if from_name == "xeh_prep.hpp" || from_name == "cfgfunctions.hpp" {
            "preps function"
        } else {
            "calls SQF"
        }
    } else if (from_name.ends_with(".sqf") || from_name.ends_with(".hpp") || from_name.ends_with(".cpp"))
        && (to_name.contains("script_component") || to_name.contains("script_macro"))
    {
        "includes macros"
    } else if to_name.starts_with("types.") || to_name.contains("schema") {
        if to_lower.contains("shared") {
            "imports shared types"
        } else if to_lower.contains("core") {
            "imports core types"
        } else {
            "imports types"
        }
    } else if to_name.contains("node-roles") || to_name.contains("node_roles") {
        "classifies node roles"
    } else if to_name.contains("syntax") || to_name.contains("highlight") {
        "highlights syntax"
    } else if to_name.contains("mermaid") {
        "renders Mermaid"
    } else if to_name.contains("export") {
        "exports diagram"
    } else if to_name.contains("inspector") || to_name.contains("drawer") {
        "renders inspector"
    } else if to_name.contains("canvas") {
        "renders canvas"
    } else if to_name.contains("picker") || to_name.contains("modal") {
        "renders picker"
    } else if to_name.contains("readout") {
        "renders readout"
    } else if to_name.contains("scanner") {
        if from_name == "lib.rs" {
            "calls scanner helpers"
        } else {
            "uses scanner data"
        }
    } else if to_name.contains("reference") {
        "resolves references"
    } else if to_name.contains("analyzer") {
        if from_name == "main.rs" {
            "headless analysis"
        } else {
            "runs analysis"
        }
    } else if to_name == "lib.rs" && from_name == "main.rs" {
        "starts GUI bridge"
    } else if to_name.contains("backend") || to_name.contains("ipc") {
        if from_name.contains("inspector") || from_name.contains("drawer") {
            "reads via backend"
        } else if from_name.contains("picker") || from_name.contains("modal") {
            "browses via backend"
        } else {
            "requests via IPC"
        }
    } else if SHAPE_DB_RE.is_match(&to_lower) {
        "reads/writes"
    } else if to_lower.contains("validat")
        || to_lower.contains("check")
        || to_lower.contains("guard")
        || to_lower.contains("auth")
        || to_lower.contains("policy")
        || to_lower.contains("limit")
    {
        "validates via"
    } else if to_lower.contains("compil")
        || to_lower.contains("render")
        || to_lower.contains("draw")
        || to_lower.contains("layout")
        || to_lower.contains("format")
    {
        "renders via"
    } else if to_lower.contains("client") || to_lower.contains("fetch") || to_lower.contains("api")
    {
        "calls"
    } else if to_lower.contains("parse")
        || to_lower.contains("extract")
        || to_lower.contains("scan")
        || to_lower.contains("ingest")
        || to_lower.contains("index")
        || to_lower.contains("context")
    {
        "analyzes with"
    } else if from_lower.contains("route")
        || from_lower.contains("handler")
        || from_lower.contains("controller")
        || from_lower.contains("page")
        || from_lower.contains("workspace")
    {
        "delegates to"
    } else {
        "uses"
    }
}

fn detect_stack(repo: &LocalRepoData, pkg_json_txt: Option<&str>) -> Vec<String> {
    let mut tags = Vec::new();
    let mut seen = HashSet::new();
    let mut add = |t: &str| {
        if seen.insert(t.to_string()) {
            tags.push(t.to_string());
        }
    };
    let mut ext_counts: HashMap<String, usize> = HashMap::new();
    for (p, k) in &repo.path_types {
        if *k != PathKind::Blob {
            continue;
        }
        if let Some(dot) = p.rfind('.') {
            *ext_counts.entry(p[dot..].to_lowercase()).or_insert(0) += 1;
        }
    }
    if ext_counts.get(".ts").copied().unwrap_or(0) + ext_counts.get(".tsx").copied().unwrap_or(0) > 0
    {
        add("TypeScript");
    } else if ext_counts.get(".js").copied().unwrap_or(0)
        + ext_counts.get(".jsx").copied().unwrap_or(0)
        > 0
    {
        add("JavaScript");
    }
    if ext_counts.get(".rs").copied().unwrap_or(0) > 0 {
        add("Rust");
    }
    if ext_counts.get(".py").copied().unwrap_or(0) > 0 {
        add("Python");
    }
    if ext_counts.get(".go").copied().unwrap_or(0) > 0 {
        add("Go");
    }
    if ext_counts.get(".java").copied().unwrap_or(0) + ext_counts.get(".kt").copied().unwrap_or(0)
        > 0
    {
        add("JVM");
    }
    if ext_counts.get(".cs").copied().unwrap_or(0) > 0 {
        add("C#");
    }
    if ext_counts.get(".rb").copied().unwrap_or(0) > 0 {
        add("Ruby");
    }
    if ext_counts.get(".php").copied().unwrap_or(0) > 0 {
        add("PHP");
    }
    if ext_counts.get(".tf").copied().unwrap_or(0) + ext_counts.get(".hcl").copied().unwrap_or(0) > 0
    {
        add("Terraform");
    }
    if ext_counts.get(".sqf").copied().unwrap_or(0) > 0 {
        add("SQF (Arma 3)");
    }
    if ext_counts.get(".sql").copied().unwrap_or(0)
        + ext_counts.get(".psql").copied().unwrap_or(0)
        + ext_counts.get(".ddl").copied().unwrap_or(0)
        > 0
    {
        add("SQL");
    }
    if ext_counts.get(".sh").copied().unwrap_or(0)
        + ext_counts.get(".bash").copied().unwrap_or(0)
        + ext_counts.get(".zsh").copied().unwrap_or(0)
        > 0
    {
        add("Shell");
    }

    if let Some(pkg_txt) = pkg_json_txt {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(pkg_txt) {
            let has_dep = |name: &str| {
                val.get("dependencies").and_then(|d| d.get(name)).is_some()
                    || val
                        .get("devDependencies")
                        .and_then(|d| d.get(name))
                        .is_some()
            };
            if has_dep("next") {
                add("Next.js");
            }
            if has_dep("react") {
                add("React");
            }
            if has_dep("vite") {
                add("Vite");
            }
            if has_dep("vue") {
                add("Vue");
            }
            if has_dep("svelte") {
                add("Svelte");
            }
            if has_dep("mermaid") {
                add("Mermaid");
            }
        }
    }

    tags.truncate(6);
    tags
}

fn escape_mermaid_text(value: &str) -> String {
    let norm = normalize_diagram_text(value);
    let mut out = String::with_capacity(norm.len() + 8);
    for ch in norm.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '#' => out.push_str("&#35;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '`' => out.push_str("&#96;"),
            '\\' => out.push_str("&#92;"),
            '|' => out.push_str("&#124;"),
            '[' => out.push_str("&#91;"),
            ']' => out.push_str("&#93;"),
            '{' => out.push_str("&#123;"),
            '}' => out.push_str("&#125;"),
            '(' => out.push_str("&#40;"),
            ')' => out.push_str("&#41;"),
            _ => out.push(ch),
        }
    }
    let trimmed = out.trim();
    if trimmed.is_empty() {
        "Unnamed".to_string()
    } else {
        trimmed.to_string()
    }
}

fn file_hint_for_node(node: &DiagramGraphNode) -> Option<String> {
    let p = node.path.as_deref()?.trim();
    if p.is_empty() || p.ends_with('/') || !p.contains('.') {
        return None;
    }
    let file_name = p.rsplit('/').next()?.trim();
    if file_name.is_empty() || file_name.len() > MAX_NODE_FILE_HINT_LENGTH {
        return None;
    }
    Some(format!("[{}]", escape_mermaid_text(file_name)))
}

fn encode_uri_segment(seg: &str) -> String {
    let mut out = String::with_capacity(seg.len());
    for byte in seg.as_bytes() {
        let b = *byte;
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn build_local_click_href(file_path: &str) -> String {
    let encoded = file_path
        .split('/')
        .map(encode_uri_segment)
        .collect::<Vec<_>>()
        .join("/");
    format!("#local-file/{}", encoded)
}

pub fn compile_diagram_graph(graph: &DiagramGraph) -> String {
    let mut lines: Vec<String> = vec!["flowchart TD".to_string()];
    let mut grouped_ids: HashSet<&str> = HashSet::new();
    let mut role_assignments: HashMap<&'static str, Vec<String>> = HashMap::new();
    let mut tone_assignments: HashMap<&'static str, Vec<String>> = HashMap::new();

    const TONE_ORDER: [&str; 7] = [
        "toneMint",
        "toneBlue",
        "toneAmber",
        "toneRose",
        "toneTeal",
        "toneIndigo",
        "toneNeutral",
    ];
    let tone_style = |tone: &str| -> (&'static str, &'static str, &'static str) {
        match tone {
            "toneMint" => ("#e8f8f0", "#23a86e", "#0f3d2b"),
            "toneBlue" => ("#eaf1fe", "#4d7ff0", "#172d66"),
            "toneAmber" => ("#fdf4e5", "#e59a24", "#5c3906"),
            "toneRose" => ("#fdebf1", "#e2517c", "#5e152c"),
            "toneTeal" => ("#e6f7f8", "#13a0a6", "#0b4245"),
            "toneIndigo" => ("#f0ecfe", "#7a5cf2", "#2d1a70"),
            _ => ("#f4effb", "#7b6f8a", "#16101e"),
        }
    };

    let render_node = |node: &DiagramGraphNode| -> String {
        let primary = escape_mermaid_text(&node.label);
        let label = match file_hint_for_node(node) {
            Some(hint) => format!("{}<br/>{}", primary, hint),
            None => primary,
        };
        let nid = format!("node_{}", node.id);
        match node.shape.unwrap_or(DiagramNodeShape::Box) {
            DiagramNodeShape::Database => format!("{}[(\"{}\")]", nid, label),
            DiagramNodeShape::Circle => format!("{}((\"{}\"))", nid, label),
            DiagramNodeShape::Hexagon => format!("{}{{\"{}\"}}", nid, label),
            _ => format!("{}[\"{}\"]", nid, label),
        }
    };

    let mut used_tones: HashSet<&'static str> = HashSet::new();
    let mut group_idx = 0usize;

    for group in &graph.groups {
        let members: Vec<&DiagramGraphNode> = graph
            .nodes
            .iter()
            .filter(|n| n.group_id.as_deref() == Some(group.id.as_str()))
            .collect();
        if members.is_empty() {
            continue;
        }
        let mut tone = tone_for_group(&group.id, &group.label, group_idx);
        if used_tones.contains(tone) {
            if let Some(&alt) = TONE_ORDER[..6].iter().find(|&&t| !used_tones.contains(t)) {
                tone = alt;
            }
        }
        used_tones.insert(tone);
        group_idx += 1;

        lines.push(String::new());
        lines.push(format!(
            "subgraph group_{}[\"{}\"]",
            group.id,
            escape_mermaid_text(&group.label)
        ));
        for node in members {
            lines.push(format!("  {}", render_node(node)));
            let role = classify_node_role(
                &node.label,
                &node.node_type,
                node.path.as_deref(),
                node.shape,
            );
            role_assignments
                .entry(role_spec(role).mermaid_class)
                .or_default()
                .push(node.id.clone());
            tone_assignments
                .entry(tone)
                .or_default()
                .push(node.id.clone());
            grouped_ids.insert(&node.id);
        }
        lines.push("end".to_string());
    }

    let ungrouped: Vec<&DiagramGraphNode> = graph
        .nodes
        .iter()
        .filter(|n| !grouped_ids.contains(n.id.as_str()))
        .collect();
    if !ungrouped.is_empty() {
        lines.push(String::new());
        for node in ungrouped {
            lines.push(render_node(node));
            let role = classify_node_role(
                &node.label,
                &node.node_type,
                node.path.as_deref(),
                node.shape,
            );
            role_assignments
                .entry(role_spec(role).mermaid_class)
                .or_default()
                .push(node.id.clone());
            let tone = if node.shape == Some(DiagramNodeShape::Circle) {
                "toneIndigo"
            } else {
                "toneNeutral"
            };
            tone_assignments
                .entry(tone)
                .or_default()
                .push(node.id.clone());
        }
    }

    if !graph.edges.is_empty() {
        lines.push(String::new());
        for edge in &graph.edges {
            let conn = if edge.style == Some(DiagramEdgeStyle::Dashed) {
                "-.->"
            } else {
                "-->"
            };
            let from = format!("node_{}", edge.from);
            let to = format!("node_{}", edge.to);
            match &edge.label {
                Some(lbl) if !lbl.trim().is_empty() => {
                    lines.push(format!("{} {}|\"{}\"| {}", from, conn, escape_mermaid_text(lbl), to));
                }
                _ => lines.push(format!("{} {} {}", from, conn, to)),
            }
        }
    }

    let with_paths: Vec<&DiagramGraphNode> =
        graph.nodes.iter().filter(|n| n.path.is_some()).collect();
    if !with_paths.is_empty() {
        lines.push(String::new());
        for node in with_paths {
            lines.push(format!(
                "click node_{} \"{}\"",
                node.id,
                build_local_click_href(node.path.as_deref().unwrap())
            ));
        }
    }

    lines.push(String::new());
    for role_id in NODE_ROLE_ORDER {
        let spec = role_spec(role_id);
        lines.push(format!(
            "classDef {} fill:{},stroke:{},stroke-width:1.75px,color:{}",
            spec.mermaid_class, spec.fill, spec.stroke, spec.color
        ));
    }
    for tone in TONE_ORDER {
        let (fill, stroke, color) = tone_style(tone);
        lines.push(format!(
            "classDef {} fill:{},stroke:{},stroke-width:1.5px,color:{}",
            tone, fill, stroke, color
        ));
    }

    for role_id in NODE_ROLE_ORDER {
        let class_name = role_spec(role_id).mermaid_class;
        if let Some(ids) = role_assignments.get(class_name) {
            if !ids.is_empty() {
                let joined = ids
                    .iter()
                    .map(|id| format!("node_{}", id))
                    .collect::<Vec<_>>()
                    .join(",");
                lines.push(format!("class {} {}", joined, class_name));
            }
        }
    }
    for tone in TONE_ORDER {
        if let Some(ids) = tone_assignments.get(tone) {
            if !ids.is_empty() {
                let joined = ids
                    .iter()
                    .map(|id| format!("node_{}", id))
                    .collect::<Vec<_>>()
                    .join(",");
                lines.push(format!("class {} {}", joined, tone));
            }
        }
    }

    lines.join("\n").trim().to_string()
}

fn build_readout(graph: &DiagramGraph, explanation: &str) -> DiagramReadout {
    let mut labels: HashMap<&str, String> = HashMap::new();
    for node in &graph.nodes {
        let lbl = normalize_diagram_text(&node.label);
        labels.insert(
            &node.id,
            if lbl.is_empty() {
                node.id.clone()
            } else {
                lbl
            },
        );
    }

    let known_groups: HashSet<&str> = graph.groups.iter().map(|g| g.id.as_str()).collect();
    let mut groups: Vec<ReadoutGroup> = graph
        .groups
        .iter()
        .map(|g| {
            let comps: Vec<ReadoutComponent> = graph
                .nodes
                .iter()
                .filter(|n| n.group_id.as_deref() == Some(g.id.as_str()))
                .map(|n| ReadoutComponent {
                    id: n.id.clone(),
                    label: labels.get(n.id.as_str()).cloned().unwrap_or_else(|| n.id.clone()),
                    comp_type: n.node_type.clone(),
                    description: n.description.clone(),
                    path: n.path.clone(),
                    shape: n.shape.or(Some(DiagramNodeShape::Box)),
                })
                .collect();
            ReadoutGroup {
                id: Some(g.id.clone()),
                label: g.label.clone(),
                description: g.description.clone(),
                components: comps,
            }
        })
        .filter(|g| !g.components.is_empty())
        .collect();

    let ungrouped: Vec<ReadoutComponent> = graph
        .nodes
        .iter()
        .filter(|n| {
            n.group_id
                .as_deref()
                .map_or(true, |gid| !known_groups.contains(gid))
        })
        .map(|n| ReadoutComponent {
            id: n.id.clone(),
            label: labels.get(n.id.as_str()).cloned().unwrap_or_else(|| n.id.clone()),
            comp_type: n.node_type.clone(),
            description: n.description.clone(),
            path: n.path.clone(),
            shape: n.shape.or(Some(DiagramNodeShape::Box)),
        })
        .collect();

    if !ungrouped.is_empty() {
        groups.push(ReadoutGroup {
            id: None,
            label: "Other components".to_string(),
            description: None,
            components: ungrouped,
        });
    }

    let connections: Vec<ReadoutConnection> = graph
        .edges
        .iter()
        .filter_map(|e| {
            let from = labels.get(e.from.as_str())?.clone();
            let to = labels.get(e.to.as_str())?.clone();
            Some(ReadoutConnection {
                from,
                to,
                from_id: e.from.clone(),
                to_id: e.to.clone(),
                label: e.label.clone(),
                description: e.description.clone(),
                dashed: e.style == Some(DiagramEdgeStyle::Dashed),
                evidence_path: e.evidence_path.clone(),
            })
        })
        .collect();

    let mut weight: HashMap<&str, f64> = HashMap::new();
    for e in &graph.edges {
        *weight.entry(e.from.as_str()).or_insert(0.0) += 1.2;
        *weight.entry(e.to.as_str()).or_insert(0.0) += 1.0;
    }

    let mut weighted_nodes: Vec<(&DiagramGraphNode, usize)> =
        graph.nodes.iter().enumerate().map(|(i, n)| (n, i)).collect();
    weighted_nodes.sort_by(|(a, ia), (b, ib)| {
        let wa = *weight.get(a.id.as_str()).unwrap_or(&0.0);
        let wb = *weight.get(b.id.as_str()).unwrap_or(&0.0);
        wb.partial_cmp(&wa)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| ia.cmp(ib))
    });

    let mut seen_paths = HashSet::new();
    let entry_points: Vec<ReadoutEntryPoint> = weighted_nodes
        .into_iter()
        .filter_map(|(n, _)| {
            let path = n.path.as_ref()?;
            if *weight.get(n.id.as_str()).unwrap_or(&0.0) <= 0.0 {
                return None;
            }
            if !seen_paths.insert(path.clone()) {
                return None;
            }
            Some(ReadoutEntryPoint {
                id: n.id.clone(),
                label: labels.get(n.id.as_str()).cloned().unwrap_or_else(|| n.id.clone()),
                path: path.clone(),
            })
        })
        .take(5)
        .collect();

    DiagramReadout {
        explanation: explanation.trim().to_string(),
        entry_points,
        groups,
        connections,
        component_count: labels.len(),
    }
}

fn build_markdown(project_name: &str, mermaid: &str, readout: &DiagramReadout) -> String {
    let day = chrono::Utc::now().format("%Y-%m-%d").to_string();
    let mut lines = vec![
        format!("# {} — Architecture", project_name.trim()),
        String::new(),
        format!(
            "> Generated 100% locally and offline by **a8e** on {} from the local file tree, README, and static import/reference graph.",
            day
        ),
        String::new(),
    ];

    if !readout.explanation.is_empty() {
        lines.push("## Overview".to_string());
        lines.push(String::new());
        lines.push(readout.explanation.clone());
        lines.push(String::new());
    }

    if !readout.entry_points.is_empty() {
        let ep = readout
            .entry_points
            .iter()
            .map(|e| format!("`{}` ({})", e.path, e.label))
            .collect::<Vec<_>>()
            .join(", ");
        lines.push(format!("Main entry points: {}", ep));
        lines.push(String::new());
    }

    lines.push("## Diagram (Mermaid)".to_string());
    lines.push(String::new());
    lines.push("```mermaid".to_string());
    lines.push(mermaid.trim().to_string());
    lines.push("```".to_string());
    lines.push(String::new());

    if !readout.groups.is_empty() {
        lines.push("## Components".to_string());
        lines.push(String::new());
        for group in &readout.groups {
            lines.push(format!("### {}", group.label));
            lines.push(String::new());
            for comp in &group.components {
                let path_str = comp
                    .path
                    .as_deref()
                    .map(|p| format!("`{}`", p))
                    .unwrap_or_else(|| "External".to_string());
                lines.push(format!(
                    "- **{}**: {} · {}",
                    comp.label, comp.comp_type, path_str
                ));
            }
            lines.push(String::new());
        }
    }

    if !readout.connections.is_empty() {
        lines.push("## Connections".to_string());
        lines.push(String::new());
        for conn in &readout.connections {
            let arrow = if conn.dashed { "-.->" } else { "→" };
            let what = conn
                .label
                .as_deref()
                .map(|l| format!(": {}", l))
                .unwrap_or_default();
            let ev = conn
                .evidence_path
                .as_deref()
                .map(|p| format!(" (evidence: `{}`)", p))
                .unwrap_or_default();
            lines.push(format!("- {} {} {}{}{}", conn.from, arrow, conn.to, what, ev));
        }
        lines.push(String::new());
    }

    format!("{}\n", lines.join("\n").trim_end())
}

fn is_sql_path(path: &str) -> bool {
    let low = path.to_lowercase();
    low.ends_with(".sql")
        || low.ends_with(".psql")
        || low.ends_with(".plsql")
        || low.ends_with(".ddl")
        || low.ends_with(".dml")
}

fn analyze_single_file(
    repo: &LocalRepoData,
    resolver: &ReferenceResolver,
    path: &str,
) -> Option<FileInsight> {
    let txt = repo.read_file(path)?;
    let refs = resolver.resolve(path, &txt);
    let lines = txt.lines().count();
    let is_barrel = BARREL_RE.is_match(path) && is_reexport_barrel(&txt);
    let has_tauri_cmd = path.ends_with(".rs") && TAURI_CMD_ATTR_RE.is_match(&txt);
    let has_tauri_client = !path.ends_with(".rs")
        && (txt.contains("__TAURI_INTERNALS__") || txt.contains("@tauri-apps"));

    let mut sql_defs = Vec::new();
    let mut sql_uses = Vec::new();
    if is_sql_path(path) {
        let mut seen_defs = HashSet::new();
        for caps in SQL_CREATE_OBJ_RE.captures_iter(&txt) {
            let name = caps[1].to_lowercase();
            if seen_defs.insert(name.clone()) {
                sql_defs.push(name);
            }
        }
        let mut seen_uses = HashSet::new();
        for caps in SQL_USE_OBJ_RE.captures_iter(&txt) {
            let name = caps[1].to_lowercase();
            if seen_uses.insert(name.clone()) {
                sql_uses.push(name);
            }
        }
    }

    Some(FileInsight {
        path: path.to_string(),
        refs,
        lines,
        is_barrel,
        has_tauri_cmd,
        has_tauri_client,
        sql_defs,
        sql_uses,
    })
}

fn build_available_scopes(source_paths: &[String]) -> Vec<ScopeOption> {
    let total = source_paths.len();
    if total < 4 {
        return vec![];
    }
    let mut dir_counts: HashMap<String, usize> = HashMap::new();
    for p in source_paths {
        let parts: Vec<&str> = p.split('/').collect();
        if parts.len() < 2 {
            continue;
        }
        // Track depth 1 and depth 2 directories (plus depth 3 for nested mono-containers like src/client/carved or addons/medical/functions)
        let max_depth = (parts.len() - 1).min(3);
        for d in 1..=max_depth {
            let dir = parts[..d].join("/");
            *dir_counts.entry(dir).or_insert(0) += 1;
        }
    }

    let mut scopes: Vec<ScopeOption> = dir_counts
        .into_iter()
        .filter(|(dir, count)| {
            *count >= 2 && !(*count == total && !dir.contains('/'))
        })
        .map(|(path, file_count)| {
            let label = path
                .split('/')
                .map(humanize_segment)
                .collect::<Vec<_>>()
                .join(" / ");
            ScopeOption {
                path,
                label,
                file_count,
            }
        })
        .collect();

    scopes.sort_by(|a, b| {
        b.file_count
            .cmp(&a.file_count)
            .then_with(|| a.path.cmp(&b.path))
    });
    scopes.truncate(MAX_AVAILABLE_SCOPES);
    scopes
}

pub fn generate_local_diagram(payload: &GenerateRequestPayload) -> Result<DiagramResult, String> {
    let started = Instant::now();
    let detail_level = payload.detail_level.unwrap_or_default();
    let budget = budget_for_detail(detail_level);
    let focus_path: Option<String> = payload
        .focus_path
        .as_deref()
        .map(normalize_rel_path)
        .filter(|s| !s.is_empty());

    let repo = if let Some(ref files) = payload.files {
        if !files.is_empty() {
            build_from_uploaded_files(
                payload.project_name.as_deref().unwrap_or("local-project"),
                files,
            )
        } else if let Some(ref rp) = payload.root_path {
            scan_local_directory(rp.trim())?
        } else {
            return Err("Provide either rootPath or uploaded files.".to_string());
        }
    } else if let Some(ref rp) = payload.root_path {
        if rp.trim().is_empty() {
            return Err("Provide a non-empty local directory path.".to_string());
        }
        scan_local_directory(rp.trim())?
    } else {
        return Err("Provide either rootPath or uploaded files.".to_string());
    };

    // Deep discovery: collect ALL architecture source files across the entire repository
    let (all_ranked, discovered) = rank_source_paths(&repo, MAX_DEEP_READ_FILES);
    let resolver = ReferenceResolver::new(&repo.path_types);
    let pkg_json_txt = repo.read_file("package.json");

    // Deep file-by-file analysis across all discovered source files (parallelized for large repos)
    let analyzed_insights: Vec<FileInsight> = if all_ranked.len() > 64 {
        let worker_count = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .clamp(2, 8);
        let chunk_size = all_ranked.len().div_ceil(worker_count);
        let mut results: Vec<Vec<FileInsight>> = vec![];
        std::thread::scope(|s| {
            let handles: Vec<_> = all_ranked
                .chunks(chunk_size)
                .map(|chunk| {
                    let repo_ref = &repo;
                    let resolver_ref = &resolver;
                    s.spawn(move || {
                        chunk
                            .iter()
                            .filter_map(|p| analyze_single_file(repo_ref, resolver_ref, p))
                            .collect::<Vec<_>>()
                    })
                })
                .collect();
            for handle in handles {
                if let Ok(part) = handle.join() {
                    results.push(part);
                }
            }
        });
        results.into_iter().flatten().collect()
    } else {
        all_ranked
            .iter()
            .filter_map(|p| analyze_single_file(&repo, &resolver, p))
            .collect()
    };

    let mut insights: HashMap<String, FileInsight> =
        HashMap::with_capacity(analyzed_insights.len());
    let mut read_paths: Vec<String> = Vec::with_capacity(analyzed_insights.len());
    for insight in analyzed_insights {
        read_paths.push(insight.path.clone());
        insights.insert(insight.path.clone(), insight);
    }

    // Build complete whole-repo reference graph (including whole-repo cross-file SQL object lineage)
    let mut sql_global_defs: HashMap<String, String> = HashMap::new();
    for p in &read_paths {
        if let Some(ins) = insights.get(p) {
            for def in &ins.sql_defs {
                sql_global_defs.entry(def.clone()).or_insert_with(|| p.clone());
            }
        }
    }

    let mut references: HashMap<String, Vec<String>> = HashMap::with_capacity(read_paths.len());
    for p in &read_paths {
        let mut combined = insights
            .get(p)
            .map(|i| i.refs.clone())
            .unwrap_or_default();
        if !sql_global_defs.is_empty() {
            if let Some(ins) = insights.get(p) {
                if !ins.sql_uses.is_empty() {
                    let mut existing: HashSet<String> = combined.iter().cloned().collect();
                    for used in &ins.sql_uses {
                        if let Some(def_path) = sql_global_defs.get(used) {
                            if def_path != p && existing.insert(def_path.clone()) {
                                combined.push(def_path.clone());
                            }
                        }
                    }
                }
            }
        }
        references.insert(p.clone(), combined);
    }

    let read_set: HashSet<&str> = read_paths.iter().map(String::as_str).collect();
    let position: HashMap<&str, usize> = all_ranked
        .iter()
        .enumerate()
        .map(|(i, p)| (p.as_str(), i))
        .collect();

    let mut in_degree: HashMap<String, usize> = HashMap::new();
    let mut out_degree: HashMap<String, usize> = HashMap::new();
    let mut used_by: HashMap<&str, usize> = HashMap::new();
    let mut used_unread: HashMap<&str, usize> = HashMap::new();
    let mut reverse_refs: HashMap<String, Vec<String>> = HashMap::new();
    let mut total_edges_traced = 0usize;

    for p in &read_paths {
        let refs = references.get(p).map(Vec::as_slice).unwrap_or(&[]);
        out_degree.insert(p.clone(), refs.len());
        for target in refs {
            if target != p {
                total_edges_traced += 1;
                *in_degree.entry(target.clone()).or_insert(0) += 1;
                reverse_refs
                    .entry(target.clone())
                    .or_default()
                    .push(p.clone());
                if read_set.contains(target.as_str()) {
                    *used_by.entry(target.as_str()).or_insert(0) += 1;
                } else if repo.path_types.get(target) == Some(&PathKind::Blob)
                    && is_architecture_source(target)
                {
                    *used_unread.entry(target.as_str()).or_insert(0) += 1;
                }
            }
        }
    }

    let degree = |p: &str| -> usize {
        (*used_by.get(p).unwrap_or(&0)).min(16) * 4
            + references.get(p).map_or(0, Vec::len).min(16)
    };
    let connected = read_paths.iter().any(|p| degree(p) > 0);

    // Core modules across the entire repository
    let mut core_candidates: Vec<(String, f64)> = read_paths
        .iter()
        .map(String::as_str)
        .chain(used_unread.keys().copied())
        .filter(|p| {
            !is_manifest_path(p)
                && !SUPPORTING_RE.is_match(p)
                && !insights.get(*p).map_or(false, |i| i.is_barrel)
                && !(connected && read_set.contains(*p) && degree(p) == 0)
        })
        .map(|p| {
            let used = if read_set.contains(p) {
                *used_by.get(p).unwrap_or(&0)
            } else {
                *used_unread.get(p).unwrap_or(&0)
            };
            let out_c = references.get(p).map_or(0, Vec::len);
            let sz = repo.file_sizes.get(p).copied().unwrap_or(0) as f64;
            let s = 3.0 * (used.min(10) as f64)
                + 1.0 * (out_c.min(8) as f64)
                + (1.0 + sz / 1000.0).log2().min(6.0);
            (p.to_string(), s)
        })
        .filter(|(_, s)| *s >= 2.5)
        .collect();
    core_candidates.sort_by(|(a, sa), (b, sb)| {
        sb.partial_cmp(sa)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.cmp(b))
    });
    let mut core_modules: Vec<String> = core_candidates
        .into_iter()
        .take(budget.max_core_modules)
        .map(|(p, _)| p)
        .collect();
    core_modules.sort();

    // Synthesize deep static architecture graph
    let core_set: HashSet<&str> = core_modules.iter().map(String::as_str).collect();
    let mut cand_scores: HashMap<String, f64> = HashMap::new();

    let has_app_shell = repo
        .path_types
        .keys()
        .any(|p| p.ends_with("/App.tsx") || p.ends_with("/App.jsx") || p == "App.tsx");

    let mut consider = |p: &str| {
        if is_manifest_path(p) || cand_scores.contains_key(p) {
            return;
        }
        // Skip build configs, pure CSS stylesheets, and pure re-export barrels (e.g. mod.rs)
        if BUILD_CONFIG_RE.is_match(p) || STYLE_ONLY_RE.is_match(p) {
            return;
        }
        if insights.get(p).map_or(false, |i| i.is_barrel) {
            return;
        }
        // Skip tiny mount wrappers (e.g. 10-line main.tsx) when App.tsx is present
        let file_name_lower = p.rsplit('/').next().unwrap_or(p).to_lowercase();
        if has_app_shell
            && matches!(file_name_lower.as_str(), "main.tsx" | "main.jsx" | "index.tsx" | "index.jsx")
            && repo.file_sizes.get(p).copied().unwrap_or(0) < 500
        {
            return;
        }
        let in_d = *in_degree.get(p).unwrap_or(&0) as f64;
        let out_d = *out_degree.get(p).unwrap_or(&0) as f64;
        let sz = repo.file_sizes.get(p).copied().unwrap_or(0) as f64;
        let mut s = in_d.min(24.0) * 5.0
            + out_d.min(20.0) * 3.0
            + (1.0 + sz / 1000.0).log2().min(6.0);
        if core_set.contains(p) {
            s += 14.0;
        }
        if SCORE_MAIN_RE.is_match(p.rsplit('/').next().unwrap_or(p)) {
            s += 10.0;
        }
        if let Some(&pos) = position.get(p) {
            if pos < 16 {
                s += 3.0;
            }
        }
        cand_scores.insert(p.to_string(), s);
    };

    for p in &core_modules {
        consider(p);
    }
    for p in &read_paths {
        consider(p);
    }
    for refs in references.values() {
        for target in refs {
            if repo.path_types.get(target) == Some(&PathKind::Blob) {
                consider(target);
            }
        }
    }
    if cand_scores.is_empty() {
        for (p, k) in &repo.path_types {
            if *k == PathKind::Blob && !is_manifest_path(p) {
                cand_scores.insert(p.clone(), repo.file_sizes.get(p).copied().unwrap_or(1) as f64);
                if cand_scores.len() >= 12 {
                    break;
                }
            }
        }
    }

    // Choose nodes according to focus_path + detail_level with balanced subsystem coverage
    let chosen_paths: Vec<String> = if let Some(ref focus) = focus_path {
        let mut inside: Vec<(String, f64)> = cand_scores
            .iter()
            .filter(|(p, _)| is_inside_scope(p, focus))
            .map(|(p, s)| (p.clone(), *s))
            .collect();
        inside.sort_by(|(a, sa), (b, sb)| {
            sb.partial_cmp(sa)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.cmp(b))
        });

        let inside_set: HashSet<&str> = inside.iter().map(|(p, _)| p.as_str()).collect();
        // Direct external callers & callees touching the focused subtree
        let mut boundary_score: HashMap<String, f64> = HashMap::new();
        for (p, _) in &inside {
            if let Some(refs) = references.get(p) {
                for target in refs {
                    if !inside_set.contains(target.as_str()) && cand_scores.contains_key(target) {
                        *boundary_score.entry(target.clone()).or_insert(0.0) += 4.0;
                    }
                }
            }
            if let Some(callers) = reverse_refs.get(p) {
                for caller in callers {
                    if !inside_set.contains(caller.as_str()) && cand_scores.contains_key(caller) {
                        *boundary_score.entry(caller.clone()).or_insert(0.0) += 5.0;
                    }
                }
            }
        }
        let mut boundary: Vec<(String, f64)> = boundary_score
            .into_iter()
            .map(|(p, bs)| (p.clone(), bs + cand_scores.get(&p).copied().unwrap_or(0.0) * 0.25))
            .collect();
        boundary.sort_by(|(a, sa), (b, sb)| {
            sb.partial_cmp(sa)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.cmp(b))
        });

        let max_boundary = if inside.len() + boundary.len() <= budget.max_nodes {
            boundary.len()
        } else {
            boundary.len().min((budget.max_nodes / 5).min(12))
        };
        let inside_limit = budget.max_nodes.saturating_sub(max_boundary);

        let mut picked: Vec<String> = inside
            .into_iter()
            .take(inside_limit)
            .map(|(p, _)| p)
            .collect();
        for (p, _) in boundary.into_iter().take(max_boundary) {
            if picked.len() >= budget.max_nodes {
                break;
            }
            picked.push(p);
        }
        picked
    } else if cand_scores.len() <= budget.max_nodes {
        // Entire repository fits in the detail budget — include EVERY eligible file!
        let mut all_cands: Vec<(String, f64)> = cand_scores.into_iter().collect();
        all_cands.sort_by(|(a, sa), (b, sb)| {
            sb.partial_cmp(sa)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.cmp(b))
        });
        all_cands.into_iter().map(|(p, _)| p).collect()
    } else {
        // Diversity-aware selection across whole-repo dependency graph so deep subsystems all surface
        struct ScoredNode {
            path: String,
            group: String,
            dir: String,
            base: f64,
        }
        let mut pool: Vec<ScoredNode> = cand_scores
            .into_iter()
            .map(|(path, base)| {
                let has_tc = insights.get(&path).map_or(false, |i| i.has_tauri_client);
                let group = infer_group_key(&path, has_tc, None);
                let dir = match path.rfind('/') {
                    Some(idx) => path[..idx].to_string(),
                    None => String::new(),
                };
                ScoredNode {
                    path,
                    group,
                    dir,
                    base,
                }
            })
            .collect();
        pool.sort_by(|a, b| a.path.cmp(&b.path));

        let mut taken = vec![false; pool.len()];
        let mut group_counts: HashMap<String, usize> = HashMap::new();
        let mut dir_counts: HashMap<String, usize> = HashMap::new();
        let mut picked = Vec::with_capacity(budget.max_nodes);

        while picked.len() < budget.max_nodes {
            let mut best: Option<(usize, f64)> = None;
            for (idx, item) in pool.iter().enumerate() {
                if taken[idx] {
                    continue;
                }
                let gc = *group_counts.get(&item.group).unwrap_or(&0) as f64;
                let dc = *dir_counts.get(&item.dir).unwrap_or(&0) as f64;
                let eff = item.base - gc * budget.group_penalty - dc * (budget.group_penalty * 0.6);
                let better = match best {
                    None => true,
                    Some((b_idx, b_eff)) => {
                        if (eff - b_eff).abs() > 1e-9 {
                            eff > b_eff
                        } else {
                            item.path < pool[b_idx].path
                        }
                    }
                };
                if better {
                    best = Some((idx, eff));
                }
            }
            let Some((best_idx, _)) = best else { break };
            taken[best_idx] = true;
            *group_counts.entry(pool[best_idx].group.clone()).or_insert(0) += 1;
            *dir_counts.entry(pool[best_idx].dir.clone()).or_insert(0) += 1;
            picked.push(pool[best_idx].path.clone());
        }
        picked
    };

    let chosen_set: HashSet<&str> = chosen_paths.iter().map(String::as_str).collect();
    let available_scopes = build_available_scopes(&read_paths);

    // Build complete file-by-file dependency index for the explorer & audit panel
    let mut file_index: Vec<FileIndexEntry> = read_paths
        .iter()
        .map(|p| {
            let ins = insights.get(p);
            let has_tc = ins.map_or(false, |i| i.has_tauri_client);
            let gkey = infer_group_key(p, has_tc, focus_path.as_deref());
            let group = label_for_group_key(&gkey, focus_path.as_deref());
            let label = label_for_path(p, ins);
            let shape = infer_shape(p);
            let role = role_spec(classify_node_role(&label, "component", Some(p), Some(shape)))
                .label
                .to_string();
            FileIndexEntry {
                path: p.clone(),
                label,
                group,
                role,
                in_degree: *in_degree.get(p).unwrap_or(&0),
                out_degree: *out_degree.get(p).unwrap_or(&0),
                lines: ins.map_or(0, |i| i.lines),
                size: repo.file_sizes.get(p).copied().unwrap_or(0),
                in_diagram: chosen_set.contains(p.as_str()),
            }
        })
        .collect();
    file_index.sort_by(|a, b| {
        b.in_diagram
            .cmp(&a.in_diagram)
            .then_with(|| (b.in_degree + b.out_degree).cmp(&(a.in_degree + a.out_degree)))
            .then_with(|| b.in_degree.cmp(&a.in_degree))
            .then_with(|| a.path.cmp(&b.path))
    });
    file_index.truncate(MAX_FILE_INDEX_ENTRIES);

    let (explanation, graph) = if chosen_paths.is_empty() {
        (
            format!(
                "No source files were detected in **{}**. Verify the folder contains readable source code.",
                repo.project_name
            ),
            DiagramGraph {
                groups: vec![],
                nodes: vec![DiagramGraphNode {
                    id: "project_root".to_string(),
                    label: repo.project_name.chars().take(48).collect(),
                    node_type: "Entry / UI".to_string(),
                    description: Some("No architecture source files detected.".to_string()),
                    group_id: None,
                    path: None,
                    shape: Some(DiagramNodeShape::Box),
                }],
                edges: vec![],
            },
        )
    } else {
        // Groups
        let mut raw_buckets: HashMap<String, Vec<String>> = HashMap::new();
        for p in &chosen_paths {
            let has_tc = insights.get(p).map_or(false, |i| i.has_tauri_client);
            raw_buckets
                .entry(infer_group_key(p, has_tc, focus_path.as_deref()))
                .or_default()
                .push(p.clone());
        }
        let mut group_entries: Vec<(String, usize)> = raw_buckets
            .iter()
            .filter(|(_, m)| m.len() >= 2)
            .map(|(k, m)| (k.clone(), m.len()))
            .collect();
        // Order architectural layers cleanly top-to-bottom: UI -> Bridge/API -> Core -> Storage -> Shared
        let layer_rank = |k: &str| -> usize {
            match k {
                "focus_root" => 0,
                "interactive_ui" => 0,
                "runtime_bridge" | "api_server" => 1,
                "workers_pipeline" => 2,
                "rust_core" | "core_engine" => 3,
                "storage_state" => 4,
                "shared_contracts" => 5,
                "external_boundary" => 9,
                _ => 6,
            }
        };
        group_entries.sort_by(|(a, ac), (b, bc)| {
            layer_rank(a)
                .cmp(&layer_rank(b))
                .then_with(|| bc.cmp(ac))
                .then_with(|| a.cmp(b))
        });
        group_entries.truncate(budget.max_groups);

        let mut used_group_ids = HashSet::new();
        let mut group_key_to_id = HashMap::new();
        let groups: Vec<DiagramGraphGroup> = group_entries
            .into_iter()
            .map(|(key, _)| {
                let id = to_valid_id(&key, &mut used_group_ids, "grp");
                group_key_to_id.insert(key.clone(), id.clone());
                DiagramGraphGroup {
                    id,
                    label: label_for_group_key(&key, focus_path.as_deref()),
                    description: Some(format!(
                        "Subsystem grouping files under {}.",
                        if key == "root" {
                            "the project root"
                        } else {
                            &key
                        }
                    )),
                }
            })
            .collect();

        // Nodes
        let mut used_node_ids = HashSet::new();
        let mut path_to_node_id = HashMap::new();
        let mut nodes: Vec<DiagramGraphNode> = chosen_paths
            .iter()
            .map(|p| {
                let tail: Vec<&str> = p.split('/').collect();
                let stem_raw = if tail.len() >= 2 {
                    format!("{}_{}", tail[tail.len() - 2], tail[tail.len() - 1])
                } else {
                    tail[0].to_string()
                };
                let stem_no_ext = match stem_raw.rfind('.') {
                    Some(dot) if dot > 0 => &stem_raw[..dot],
                    _ => &stem_raw,
                };
                let id = to_valid_id(stem_no_ext, &mut used_node_ids, "mod");
                path_to_node_id.insert(p.clone(), id.clone());

                let ins = insights.get(p);
                let has_tc = ins.map_or(false, |i| i.has_tauri_client);
                let gkey = infer_group_key(p, has_tc, focus_path.as_deref());
                let group_id = group_key_to_id.get(&gkey).cloned();
                let shape = infer_shape(p);
                let label = label_for_path(p, ins);
                let role = classify_node_role(&label, "component", Some(p), Some(shape));

                DiagramGraphNode {
                    id,
                    label,
                    node_type: role_spec(role).label.to_string(),
                    description: None,
                    group_id,
                    path: Some(p.clone()),
                    shape: Some(shape),
                }
            })
            .collect();

        // Edges (Pass 1: direct verified edges; Pass 2: 1-hop barrel/transitive dashed edges)
        let mut edge_keys = HashSet::new();
        let mut edges = Vec::new();
        let mut add_edge_with_label =
            |from_id: &str, to_id: &str, label: &str, ev_p: Option<&str>, dashed: bool| {
                if edges.len() >= budget.max_edges {
                    return;
                }
                if from_id == to_id {
                    return;
                }
                let key = format!("{}->{}", from_id, to_id);
                if !edge_keys.insert(key) {
                    return;
                }
                edges.push(DiagramGraphEdge {
                    from: from_id.to_string(),
                    to: to_id.to_string(),
                    label: Some(label.to_string()),
                    description: None,
                    style: Some(if dashed {
                        DiagramEdgeStyle::Dashed
                    } else {
                        DiagramEdgeStyle::Solid
                    }),
                    evidence_path: ev_p.map(ToString::to_string),
                });
            };

        // Static Tauri IPC bridge detection (connects frontend invoke() wrapper to #[tauri::command] host)
        let tauri_host = chosen_paths.iter().find(|p| {
            p.ends_with(".rs") && insights.get(*p).map_or(false, |i| i.has_tauri_cmd)
        });
        if let Some(host_p) = tauri_host {
            for client_p in &chosen_paths {
                if !client_p.ends_with(".rs")
                    && insights.get(client_p).map_or(false, |i| i.has_tauri_client)
                {
                    if let (Some(fid), Some(tid)) =
                        (path_to_node_id.get(client_p), path_to_node_id.get(host_p))
                    {
                        add_edge_with_label(fid, tid, "invokes IPC", Some(client_p), false);
                    }
                }
            }
        }

        let mut add_edge = |from_p: &str, to_p: &str, ev_p: &str, dashed: bool| {
            let Some(from_id) = path_to_node_id.get(from_p).cloned() else {
                return;
            };
            let Some(to_id) = path_to_node_id.get(to_p).cloned() else {
                return;
            };
            let label = infer_edge_label(from_p, to_p);
            // Style secondary headless CLI paths as dashed for visual hierarchy
            let effective_dashed = dashed
                || (from_p.ends_with("main.rs") && to_p.contains("analyzer"));
            add_edge_with_label(&from_id, &to_id, label, Some(ev_p), effective_dashed);
        };

        // Pass 1: direct references & directory targets
        for from_p in &chosen_paths {
            let direct_refs = references.get(from_p).map(Vec::as_slice).unwrap_or(&[]);
            for target in direct_refs {
                if path_to_node_id.contains_key(target) {
                    add_edge(from_p, target, from_p, false);
                    continue;
                }
                if repo.path_types.get(target) == Some(&PathKind::Tree) {
                    let prefix = format!("{}/", target);
                    if let Some(matched) = chosen_paths.iter().find(|p| p.starts_with(&prefix)) {
                        add_edge(from_p, matched, from_p, false);
                    }
                }
            }
        }

        // Pass 2: 1-hop transitive edges bridged through barrels or intermediate files
        for from_p in &chosen_paths {
            let direct_refs = references.get(from_p).map(Vec::as_slice).unwrap_or(&[]);
            for target in direct_refs {
                if path_to_node_id.contains_key(target) {
                    continue;
                }
                if let Some(trans) = references.get(target) {
                    for hop in trans {
                        if path_to_node_id.contains_key(hop) && hop != from_p {
                            add_edge(from_p, hop, from_p, true);
                        }
                    }
                }
            }
        }

        // External circular entry actor for real multi-module whole-repo diagrams
        if focus_path.is_none() && chosen_paths.len() >= 4 {
            let mut node_in_deg: HashMap<&str, usize> = HashMap::new();
            for e in &edges {
                *node_in_deg.entry(e.to.as_str()).or_insert(0) += 1;
            }
            let cli_entry = chosen_paths.iter().find(|p| {
                let name = p.rsplit('/').next().unwrap_or(p).to_lowercase();
                name == "main.rs" || name.starts_with("cli.")
            });
            let ui_entry = chosen_paths.iter().find(|p| {
                let name = p.rsplit('/').next().unwrap_or(p).to_lowercase();
                name == "app.tsx" || name == "app.jsx" || name == "page.tsx"
            });
            let fallback_entry = chosen_paths.iter().find(|p| {
                path_to_node_id
                    .get(*p)
                    .map_or(false, |id| *node_in_deg.get(id.as_str()).unwrap_or(&0) == 0)
            });

            let target_entry = cli_entry.or(ui_entry).or(fallback_entry);
            if let Some(entry_path) = target_entry {
                if let Some(entry_id) = path_to_node_id.get(entry_path).cloned() {
                    let is_cli = cli_entry.is_some();
                    let actor_label = if is_cli {
                        "Local Developer"
                    } else {
                        "User / Client"
                    };
                    let actor_edge = if is_cli {
                        format!(
                            "launches {}",
                            repo.project_name.chars().take(18).collect::<String>()
                        )
                    } else {
                        "interacts with".to_string()
                    };
                    let actor_id = to_valid_id("actor", &mut used_node_ids, "actor");
                    nodes.insert(
                        0,
                        DiagramGraphNode {
                            id: actor_id.clone(),
                            label: actor_label.to_string(),
                            node_type: "Entry / UI".to_string(),
                            description: Some(format!(
                                "External entry actor starting {}.",
                                repo.project_name
                            )),
                            group_id: None,
                            path: None,
                            shape: Some(DiagramNodeShape::Circle),
                        },
                    );
                    edges.insert(
                        0,
                        DiagramGraphEdge {
                            from: actor_id,
                            to: entry_id,
                            label: Some(actor_edge),
                            description: None,
                            style: Some(DiagramEdgeStyle::Solid),
                            evidence_path: None,
                        },
                    );
                }
            }
        }

        let stack = detect_stack(&repo, pkg_json_txt.as_deref());
        let stack_suffix = if stack.is_empty() {
            String::new()
        } else {
            format!(" ({})", stack.join(", "))
        };
        let first_readme = repo
            .readme
            .split("\n\n")
            .map(str::trim)
            .find(|b| {
                b.len() > 40
                    && !b.starts_with('#')
                    && !b.starts_with('<')
                    && !b.starts_with("[!")
                    && !b.starts_with("```")
            })
            .map(|b| {
                let flat = normalize_diagram_text(b);
                if flat.len() > 260 {
                    format!("{}…", flat.chars().take(260).collect::<String>())
                } else {
                    flat
                }
            });

        let scope_note = match focus_path.as_deref() {
            Some(fp) => format!(" (focused on `{}`)", fp),
            None => String::new(),
        };
        let mut parts = vec![format!(
            "**{}**{} was analyzed offline file-by-file across **{} source files** using deep multi-language import & symbol resolution{}.",
            repo.project_name,
            scope_note,
            read_paths.len(),
            stack_suffix
        )];
        if let Some(r) = first_readme {
            parts.push(r);
        }
        let sub_count = groups.len().max(1);
        parts.push(format!(
            "The diagram renders **{} components** across **{} subsystem{}** and **{} visible connections** (from **{} total dependencies** traced across {} inspected source files / {} total files scanned).",
            nodes.len(),
            sub_count,
            if sub_count == 1 { "" } else { "s" },
            edges.len(),
            total_edges_traced,
            read_paths.len(),
            repo.total_files
        ));
        parts.push(
            "Every solid arrow is backed by a verified static import or symbol reference in the local codebase; dashed arrows denote indirect dependencies bridged through a re-export or helper module."
                .to_string(),
        );

        (
            parts.join("\n\n"),
            DiagramGraph {
                groups,
                nodes,
                edges,
            },
        )
    };

    let mermaid = compile_diagram_graph(&graph);
    let readout = build_readout(&graph, &explanation);
    let markdown = build_markdown(&repo.project_name, &mermaid, &readout);

    Ok(DiagramResult {
        project_name: repo.project_name,
        root_path: repo.root_path,
        source_kind: repo.source_kind,
        explanation,
        graph,
        mermaid,
        readout,
        markdown,
        stats: GenerationStats {
            total_files: repo.total_files,
            source_files_discovered: discovered,
            read_files: read_paths.len(),
            total_edges_traced,
            detail_level,
            focus_path,
            core_modules,
            read_paths,
            file_index,
            available_scopes,
            elapsed_ms: started.elapsed().as_millis() as u64,
            stripped_path_count: 0,
            stripped_evidence_count: 0,
            filled_evidence_count: 0,
        },
        generated_at: chrono::Utc::now().to_rfc3339(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::scanner::resolve_safe_local_path;
    use crate::core::types::UploadedLocalFile;

    #[test]
    fn rejects_traversal_paths() {
        assert!(resolve_safe_local_path("/tmp", "../etc/passwd").is_none());
        assert!(resolve_safe_local_path("/tmp", "a/../../etc/passwd").is_none());
        assert!(resolve_safe_local_path("/tmp", "src/main.rs").is_some());
    }

    #[test]
    fn generates_diagram_from_uploaded_files() {
        let res = generate_local_diagram(&GenerateRequestPayload {
            root_path: None,
            project_name: Some("demo-rust".to_string()),
            detail_level: None,
            focus_path: None,
            files: Some(vec![
                UploadedLocalFile {
                    path: "demo/README.md".to_string(),
                    content: "# Demo\nA small offline demo application.".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "demo/src/main.ts".to_string(),
                    content: "import { handle } from './router';\nhandle();".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "demo/src/router.ts".to_string(),
                    content: "import { save } from './storage/store';\nexport function handle(){ save(); }".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "demo/src/storage/store.ts".to_string(),
                    content: "export function save(){ return true; }".to_string(),
                    size: None,
                },
            ]),
        })
        .expect("should generate diagram");

        assert_eq!(res.project_name, "demo-rust");
        assert_eq!(res.graph.nodes.len(), 3);
        assert!(res.graph.edges.len() >= 2);
        assert!(res.mermaid.contains("flowchart TD"));
        assert!(res.mermaid.contains("roleStorage"));
        assert!(res.mermaid.contains("#local-file/"));
    }

    #[test]
    fn analyzes_sqf_ace3_style_addons() {
        let res = generate_local_diagram(&GenerateRequestPayload {
            root_path: None,
            project_name: Some("ACE3".to_string()),
            detail_level: None,
            focus_path: None,
            files: Some(vec![
                UploadedLocalFile {
                    path: "ACE3/addons/medical/XEH_PREP.hpp".to_string(),
                    content: "PREP(addDamage);\nPREP(healUnit);\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "ACE3/addons/medical/XEH_postInit.sqf".to_string(),
                    content: "#include \"script_component.hpp\"\ncall FUNC(addDamage);\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "ACE3/addons/medical/functions/fnc_addDamage.sqf".to_string(),
                    content: "params [\"_unit\"];\n[_unit] call EFUNC(common,displayText);\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "ACE3/addons/medical/functions/fnc_healUnit.sqf".to_string(),
                    content: "params [\"_unit\"];\n[_unit] call FUNC(addDamage);\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "ACE3/addons/common/XEH_PREP.hpp".to_string(),
                    content: "PREP(displayText);\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "ACE3/addons/common/functions/fnc_displayText.sqf".to_string(),
                    content: "params [\"_text\"];\nhint _text;\n".to_string(),
                    size: None,
                },
            ]),
        })
        .expect("should analyze SQF ACE3-style repo");

        assert!(res.explanation.contains("SQF (Arma 3)"));
        assert!(res.graph.nodes.iter().any(|n| n.path.as_deref() == Some("addons/medical/functions/fnc_addDamage.sqf")));
        assert!(res.graph.nodes.iter().any(|n| n.path.as_deref() == Some("addons/common/functions/fnc_displayText.sqf")));
        assert!(res.graph.groups.iter().any(|g| g.label.contains("Medical")));
        assert!(res.graph.edges.len() >= 4, "expected SQF macro edges, got {}", res.graph.edges.len());
    }

    #[test]
    fn analyzes_terraform_shell_and_sql_repo() {
        let res = generate_local_diagram(&GenerateRequestPayload {
            root_path: None,
            project_name: Some("infra-platform".to_string()),
            detail_level: None,
            focus_path: None,
            files: Some(vec![
                UploadedLocalFile {
                    path: "infra/main.tf".to_string(),
                    content: "module \"vpc\" {\n  source = \"./modules/vpc\"\n  cidr = var.vpc_cidr\n}\nresource \"null_resource\" \"init\" {\n  triggers = { script = file(\"${path.module}/scripts/deploy.sh\") }\n}\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "infra/variables.tf".to_string(),
                    content: "variable \"vpc_cidr\" { type = string }\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "infra/modules/vpc/main.tf".to_string(),
                    content: "resource \"aws_vpc\" \"this\" { cidr_block = var.cidr }\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "infra/scripts/deploy.sh".to_string(),
                    content: "#!/usr/bin/env bash\nsource ./lib/common.sh\npsql -f sql/report.sql\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "infra/scripts/lib/common.sh".to_string(),
                    content: "log() { echo \"$1\"; }\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "infra/sql/schema.sql".to_string(),
                    content: "CREATE TABLE accounts (id INT PRIMARY KEY);\n".to_string(),
                    size: None,
                },
                UploadedLocalFile {
                    path: "infra/sql/report.sql".to_string(),
                    content: "SELECT * FROM accounts;\n".to_string(),
                    size: None,
                },
            ]),
        })
        .expect("should analyze Terraform + Shell + SQL repo");

        assert!(res.explanation.contains("Terraform"));
        assert!(res.explanation.contains("Shell"));
        assert!(res.explanation.contains("SQL"));
        assert!(res.graph.nodes.iter().any(|n| n.path.as_deref() == Some("modules/vpc/main.tf")));
        assert!(res.graph.nodes.iter().any(|n| n.path.as_deref() == Some("scripts/deploy.sh")));
        assert!(res.graph.nodes.iter().any(|n| n.path.as_deref() == Some("sql/report.sql")));
        assert!(res.graph.edges.len() >= 5, "expected tf/sh/sql edges, got {}", res.graph.edges.len());
    }

    #[test]
    fn reads_deep_file_by_file_beyond_old_50_file_cap_and_focuses_subtree() {
        let mut files = Vec::new();
        // Create 85 deeply nested source files across 4 domains to verify zero shallow cutoff
        for domain in ["auth", "billing", "catalog", "shipping"] {
            for i in 0..20 {
                let next = if i + 1 < 20 {
                    format!("import {{ step{} }} from './step_{}';\n", i + 1, i + 1)
                } else {
                    String::new()
                };
                files.push(UploadedLocalFile {
                    path: format!("mega/src/domains/{}/internal/step_{}.ts", domain, i),
                    content: format!("{}export function step{}() {{ return {}; }}\n", next, i, i),
                    size: None,
                });
            }
        }
        files.push(UploadedLocalFile {
            path: "mega/src/index.ts".to_string(),
            content: "import { step0 as a } from './domains/auth/internal/step_0';\nimport { step0 as b } from './domains/billing/internal/step_0';\nexport const run = () => [a(), b()];\n".to_string(),
            size: None,
        });

        let deep = generate_local_diagram(&GenerateRequestPayload {
            root_path: None,
            project_name: Some("mega".to_string()),
            detail_level: Some(DetailLevel::Deep),
            focus_path: None,
            files: Some(files.clone()),
        })
        .expect("deep analysis should succeed");

        assert_eq!(deep.stats.read_files, 81, "should read ALL 81 files file-by-file");
        assert!(deep.stats.total_edges_traced >= 78, "should trace all deep edges");
        assert!(deep.graph.nodes.len() >= 80, "deep mode should render all 81 files");
        assert!(!deep.stats.available_scopes.is_empty(), "should expose drill-down scopes");

        let focused = generate_local_diagram(&GenerateRequestPayload {
            root_path: None,
            project_name: Some("mega".to_string()),
            detail_level: Some(DetailLevel::Detailed),
            focus_path: Some("src/domains/billing".to_string()),
            files: Some(files),
        })
        .expect("focused analysis should succeed");

        assert_eq!(focused.stats.focus_path.as_deref(), Some("src/domains/billing"));
        let billing_nodes = focused
            .graph
            .nodes
            .iter()
            .filter(|n| {
                n.path
                    .as_deref()
                    .map_or(false, |p| p.starts_with("src/domains/billing/"))
            })
            .count();
        assert_eq!(billing_nodes, 20, "all 20 files inside focused subtree should appear");
        assert!(
            focused
                .graph
                .nodes
                .iter()
                .any(|n| n.path.as_deref() == Some("src/index.ts")),
            "direct external caller should appear as boundary node"
        );
    }
}
