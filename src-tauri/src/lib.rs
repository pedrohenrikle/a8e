pub mod core;

use tauri::{Manager, State};

use crate::core::analyzer::generate_local_diagram;
use crate::core::scanner::{browse_local_dirs, read_local_inspector_path};
use crate::core::types::{
    BrowseDirsResponse, DetailLevel, DiagramResult, GenerateRequestPayload, LocalFileResponse,
    ServerConfigInfo,
};

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

pub struct LaunchState {
    pub cwd: String,
    pub initial_target_path: Option<String>,
    pub initial_detail_level: Option<DetailLevel>,
    pub initial_focus_path: Option<String>,
}

#[tauri::command]
fn get_config(state: State<'_, LaunchState>) -> ServerConfigInfo {
    ServerConfigInfo {
        cwd: state.cwd.clone(),
        initial_target_path: state.initial_target_path.clone(),
        initial_detail_level: state.initial_detail_level,
        initial_focus_path: state.initial_focus_path.clone(),
        auto_generate: state.initial_target_path.is_some(),
        version: APP_VERSION.to_string(),
    }
}

#[tauri::command]
async fn generate_diagram(payload: GenerateRequestPayload) -> Result<DiagramResult, String> {
    tauri::async_runtime::spawn_blocking(move || generate_local_diagram(&payload))
        .await
        .map_err(|e| format!("Analysis worker failed: {}", e))?
}

#[tauri::command]
async fn read_local_file(
    root_path: String,
    relative_path: String,
) -> Result<LocalFileResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        read_local_inspector_path(&root_path, &relative_path)
    })
    .await
    .map_err(|e| format!("File read failed: {}", e))?
}

#[tauri::command]
async fn browse_dirs(path: Option<String>) -> Result<BrowseDirsResponse, String> {
    tauri::async_runtime::spawn_blocking(move || browse_local_dirs(path.as_deref()))
        .await
        .map_err(|e| format!("Directory browse failed: {}", e))?
}

pub fn run_gui(
    initial_target_path: Option<String>,
    initial_detail_level: Option<DetailLevel>,
    initial_focus_path: Option<String>,
) {
    let cwd = std::env::current_dir()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| ".".to_string());

    tauri::Builder::default()
        .manage(LaunchState {
            cwd,
            initial_target_path,
            initial_detail_level,
            initial_focus_path,
        })
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            generate_diagram,
            read_local_file,
            browse_dirs
        ])
        .run(tauri::generate_context!())
        .expect("error while running a8e desktop application");
}
