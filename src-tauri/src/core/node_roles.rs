use once_cell::sync::Lazy;
use regex::Regex;

use super::types::DiagramNodeShape;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum NodeRoleId {
    EntryUi,
    ApiPipeline,
    CoreLogic,
    Storage,
    WorkerAsync,
    SharedUtil,
}

pub struct NodeRoleSpec {
    pub label: &'static str,
    pub mermaid_class: &'static str,
    pub fill: &'static str,
    pub stroke: &'static str,
    pub color: &'static str,
}

pub const NODE_ROLE_ORDER: [NodeRoleId; 6] = [
    NodeRoleId::EntryUi,
    NodeRoleId::ApiPipeline,
    NodeRoleId::CoreLogic,
    NodeRoleId::Storage,
    NodeRoleId::WorkerAsync,
    NodeRoleId::SharedUtil,
];

pub fn role_spec(role: NodeRoleId) -> NodeRoleSpec {
    match role {
        NodeRoleId::EntryUi => NodeRoleSpec {
            label: "Entry / UI",
            mermaid_class: "roleEntryUi",
            fill: "#dbeafe",
            stroke: "#2563eb",
            color: "#1e3a8a",
        },
        NodeRoleId::ApiPipeline => NodeRoleSpec {
            label: "API / Pipeline",
            mermaid_class: "roleApiPipeline",
            fill: "#ede9fe",
            stroke: "#7c3aed",
            color: "#3b0764",
        },
        NodeRoleId::CoreLogic => NodeRoleSpec {
            label: "Core Logic",
            mermaid_class: "roleCoreLogic",
            fill: "#ccfbf1",
            stroke: "#0f766e",
            color: "#134e4a",
        },
        NodeRoleId::Storage => NodeRoleSpec {
            label: "Storage / State",
            mermaid_class: "roleStorage",
            fill: "#fef3c7",
            stroke: "#d97706",
            color: "#78350f",
        },
        NodeRoleId::WorkerAsync => NodeRoleSpec {
            label: "Worker / Stream",
            mermaid_class: "roleWorkerAsync",
            fill: "#ffe4e6",
            stroke: "#e11d48",
            color: "#881337",
        },
        NodeRoleId::SharedUtil => NodeRoleSpec {
            label: "Shared / Config",
            mermaid_class: "roleSharedUtil",
            fill: "#dcfce7",
            stroke: "#16a34a",
            color: "#14532d",
        },
    }
}

static STORAGE_PATH_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[/._-])(?:store|storage|db|database|redis|upstash|postgres|sqlite|r2|s3|cache|prisma|drizzle|mongo|kv|state|index-?store|catalog)(?:$|[/._-])|\.(?:sql|psql|plsql|ddl|dml)$").unwrap()
});
static STORAGE_TEXT_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(?:database|storage|cache|redis|sqlite|postgres|store|sql|schema)\b").unwrap()
});
static WORKER_PATH_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[/._-])(?:worker|workers|queue|job|jobs|cron|scheduler|broker|bus|sse|stream|realtime|presence|webhook)(?:$|[/._-])|\.(?:sh|bash|zsh|ksh|fish)$").unwrap()
});
static WORKER_TEXT_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(?:worker|queue|scheduler|stream|sse|webhook|background|shell)\b").unwrap()
});
static API_DIR_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:api|routes?|router|controllers?|handlers?|middleware|proxy|gateway|infra|terraform|modules)/").unwrap()
});
static API_NAME_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[/._-])(?:route|router|server|app-server|orchestrator|pipeline|planner|gateway|proxy|controller|handler|dispatcher|endpoint|mcp)(?:$|[/._-])|\.(?:tf|tfvars|hcl)$").unwrap()
});
static SHARED_DIR_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:shared|types?|utils?|lib|helpers?|config|constants?|schemas?|styles?)/").unwrap()
});
static SHARED_NAME_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[/._-])(?:types?|schema|config|constants?|utils?|helpers?|format|styles?|css|readout|export|markdown|security|guard|policy|limits?|flags?)(?:$|[/._-])").unwrap()
});
static SHARED_EXT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\.(?:css|scss|less|json|toml|ya?ml)$").unwrap());
static UI_DIR_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|/)(?:client|components?|pages?|views?|screens?|ui|hooks?|frontend)/").unwrap()
});
static UI_EXT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\.(?:tsx|jsx|vue|svelte)$").unwrap());
static UI_NAME_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[/._-])(?:main|cli|index|app|page|client|canvas|drawer|modal|dialog|toolbar|header|footer)(?:$|[/._-])").unwrap()
});

pub fn classify_node_role(
    label: &str,
    node_type: &str,
    path: Option<&str>,
    shape: Option<DiagramNodeShape>,
) -> NodeRoleId {
    let path_lower = path.unwrap_or("").to_lowercase();
    let text_lower = format!("{} {} {}", label, node_type, path_lower).to_lowercase();

    if shape == Some(DiagramNodeShape::Database)
        || STORAGE_PATH_RE.is_match(&path_lower)
        || STORAGE_TEXT_RE.is_match(&text_lower)
    {
        return NodeRoleId::Storage;
    }

    if shape == Some(DiagramNodeShape::Queue)
        || WORKER_PATH_RE.is_match(&path_lower)
        || WORKER_TEXT_RE.is_match(&text_lower)
    {
        return NodeRoleId::WorkerAsync;
    }

    if shape == Some(DiagramNodeShape::Hexagon)
        || API_DIR_RE.is_match(&path_lower)
        || API_NAME_RE.is_match(&path_lower)
    {
        return NodeRoleId::ApiPipeline;
    }

    if SHARED_DIR_RE.is_match(&path_lower)
        || SHARED_NAME_RE.is_match(&path_lower)
        || SHARED_EXT_RE.is_match(&path_lower)
    {
        return NodeRoleId::SharedUtil;
    }

    if shape == Some(DiagramNodeShape::Circle)
        || UI_DIR_RE.is_match(&path_lower)
        || UI_EXT_RE.is_match(&path_lower)
        || UI_NAME_RE.is_match(&path_lower)
    {
        return NodeRoleId::EntryUi;
    }

    NodeRoleId::CoreLogic
}
