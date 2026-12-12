use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiagramNodeShape {
    Box,
    Database,
    Queue,
    Document,
    Circle,
    Hexagon,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiagramEdgeStyle {
    Solid,
    Dashed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramGraphGroup {
    pub id: String,
    pub label: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramGraphNode {
    pub id: String,
    pub label: String,
    #[serde(rename = "type")]
    pub node_type: String,
    pub description: Option<String>,
    pub group_id: Option<String>,
    pub path: Option<String>,
    pub shape: Option<DiagramNodeShape>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramGraphEdge {
    pub from: String,
    pub to: String,
    pub label: Option<String>,
    pub description: Option<String>,
    pub style: Option<DiagramEdgeStyle>,
    pub evidence_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramGraph {
    pub groups: Vec<DiagramGraphGroup>,
    pub nodes: Vec<DiagramGraphNode>,
    pub edges: Vec<DiagramGraphEdge>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathKind {
    Blob,
    Tree,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadedLocalFile {
    pub path: String,
    pub content: String,
    pub size: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DetailLevel {
    Overview,
    Detailed,
    Deep,
}

impl Default for DetailLevel {
    fn default() -> Self {
        Self::Detailed
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateRequestPayload {
    pub root_path: Option<String>,
    pub project_name: Option<String>,
    pub files: Option<Vec<UploadedLocalFile>>,
    #[serde(default)]
    pub detail_level: Option<DetailLevel>,
    #[serde(default)]
    pub focus_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadoutComponent {
    pub id: String,
    pub label: String,
    #[serde(rename = "type")]
    pub comp_type: String,
    pub description: Option<String>,
    pub path: Option<String>,
    pub shape: Option<DiagramNodeShape>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadoutGroup {
    pub id: Option<String>,
    pub label: String,
    pub description: Option<String>,
    pub components: Vec<ReadoutComponent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadoutConnection {
    pub from: String,
    pub to: String,
    pub from_id: String,
    pub to_id: String,
    pub label: Option<String>,
    pub description: Option<String>,
    pub dashed: bool,
    pub evidence_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadoutEntryPoint {
    pub id: String,
    pub label: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramReadout {
    pub explanation: String,
    pub entry_points: Vec<ReadoutEntryPoint>,
    pub groups: Vec<ReadoutGroup>,
    pub connections: Vec<ReadoutConnection>,
    pub component_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileIndexEntry {
    pub path: String,
    pub label: String,
    pub group: String,
    pub role: String,
    pub in_degree: usize,
    pub out_degree: usize,
    pub lines: usize,
    pub size: usize,
    pub in_diagram: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeOption {
    pub path: String,
    pub label: String,
    pub file_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationStats {
    pub total_files: usize,
    pub source_files_discovered: usize,
    pub read_files: usize,
    pub total_edges_traced: usize,
    pub detail_level: DetailLevel,
    pub focus_path: Option<String>,
    pub core_modules: Vec<String>,
    pub read_paths: Vec<String>,
    pub file_index: Vec<FileIndexEntry>,
    pub available_scopes: Vec<ScopeOption>,
    pub elapsed_ms: u64,
    pub stripped_path_count: usize,
    pub stripped_evidence_count: usize,
    pub filled_evidence_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramResult {
    pub project_name: String,
    pub root_path: Option<String>,
    pub source_kind: String,
    pub explanation: String,
    pub graph: DiagramGraph,
    pub mermaid: String,
    pub readout: DiagramReadout,
    pub markdown: String,
    pub stats: GenerationStats,
    pub generated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfigInfo {
    pub cwd: String,
    pub initial_target_path: Option<String>,
    pub initial_detail_level: Option<DetailLevel>,
    pub initial_focus_path: Option<String>,
    pub auto_generate: bool,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntryItem {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseDirsResponse {
    pub current: String,
    pub parent: Option<String>,
    pub directories: Vec<DirEntryItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeChildItem {
    pub name: String,
    pub kind: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum LocalFileResponse {
    Blob {
        path: String,
        size: usize,
        content: String,
    },
    Tree {
        path: String,
        children: Vec<TreeChildItem>,
    },
}

pub fn normalize_diagram_text(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut prev_space = true;
    for ch in value.chars() {
        if ch.is_control() || ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    out.trim().to_string()
}
