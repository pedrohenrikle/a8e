use std::fs;
use std::path::PathBuf;

use a8e_lib::core::analyzer::generate_local_diagram;
use a8e_lib::core::types::{DetailLevel, GenerateRequestPayload};
use a8e_lib::{run_gui, APP_VERSION};

enum OutputFormat {
    Gui,
    Mermaid,
    Markdown,
    Json,
}

fn print_help() {
    println!(
        "a8e v{} — 100% offline, stateless local codebase architecture visualizer (Tauri + Rust)

Usage:
  a8e [directory] [options]

Examples:
  a8e .                          Analyze the current directory and open the desktop window
  a8e ../my-project              Analyze ../my-project in the desktop window
  a8e                            Open the desktop app to browse or pick any local folder
  a8e . --mermaid                Print the compiled Mermaid diagram to stdout (headless)
  a8e . --depth deep --mermaid   Render maximum file-by-file depth (up to 150 nodes)
  a8e . --focus src/core --json  Focus diagram on a specific subfolder with external boundaries
  a8e . --markdown               Print the full Markdown architecture report to stdout
  a8e . --json                   Print the full analysis result JSON to stdout

Options:
      --depth <level>  Detail level: overview | detailed (default) | deep
      --focus <path>   Focus diagram on a relative subfolder (e.g. addons/medical)
      --mermaid        Output compiled Mermaid source to stdout and exit
      --markdown       Output Markdown architecture report to stdout and exit
      --json           Output JSON graph and metadata to stdout and exit
  -v, --version        Print version
  -h, --help           Show this help message",
        APP_VERSION
    );
}

fn resolve_dir(input: &str) -> Result<String, String> {
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    let joined = PathBuf::from(input);
    let candidate = if joined.is_absolute() {
        joined
    } else {
        cwd.join(joined)
    };
    let canonical = fs::canonicalize(&candidate)
        .map_err(|_| format!("Directory not found: {}", candidate.display()))?;
    if !canonical.is_dir() {
        return Err(format!("Not a directory: {}", canonical.display()));
    }
    let s = canonical.to_string_lossy().into_owned();
    Ok(s.strip_prefix(r"\\?\").unwrap_or(&s).to_string())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut target_dir: Option<String> = None;
    let mut format = OutputFormat::Gui;
    let mut detail_level: Option<DetailLevel> = None;
    let mut focus_path: Option<String> = None;

    let mut idx = 0usize;
    while idx < args.len() {
        let arg = &args[idx];
        match arg.as_str() {
            "-h" | "--help" => {
                print_help();
                return;
            }
            "-v" | "--version" => {
                println!("a8e v{}", APP_VERSION);
                return;
            }
            "--mermaid" => format = OutputFormat::Mermaid,
            "--markdown" => format = OutputFormat::Markdown,
            "--json" => format = OutputFormat::Json,
            "--depth" => {
                idx += 1;
                let Some(val) = args.get(idx) else {
                    eprintln!("--depth requires a value: overview, detailed, or deep");
                    std::process::exit(1);
                };
                detail_level = match val.to_lowercase().as_str() {
                    "overview" => Some(DetailLevel::Overview),
                    "detailed" => Some(DetailLevel::Detailed),
                    "deep" | "all" => Some(DetailLevel::Deep),
                    other => {
                        eprintln!(
                            "Invalid --depth '{}'. Expected: overview, detailed, or deep.",
                            other
                        );
                        std::process::exit(1);
                    }
                };
            }
            "--focus" => {
                idx += 1;
                let Some(val) = args.get(idx) else {
                    eprintln!("--focus requires a relative subfolder path (e.g. src/core)");
                    std::process::exit(1);
                };
                focus_path = Some(val.clone());
            }
            s if s.starts_with('-') => {
                eprintln!("Unknown option: {}\nRun \"a8e --help\" for usage.", s);
                std::process::exit(1);
            }
            path_arg => {
                if target_dir.is_none() {
                    target_dir = Some(path_arg.to_string());
                } else {
                    eprintln!(
                        "Unexpected argument: {}\nRun \"a8e --help\" for usage.",
                        path_arg
                    );
                    std::process::exit(1);
                }
            }
        }
        idx += 1;
    }

    let resolved_target = match target_dir {
        Some(ref dir) => match resolve_dir(dir) {
            Ok(p) => Some(p),
            Err(err) => {
                eprintln!("{}", err);
                std::process::exit(1);
            }
        },
        None => None,
    };

    match format {
        OutputFormat::Gui => {
            run_gui(resolved_target, detail_level, focus_path);
        }
        OutputFormat::Mermaid | OutputFormat::Markdown | OutputFormat::Json => {
            let dir = resolved_target.unwrap_or_else(|| {
                std::env::current_dir()
                    .map(|p| p.to_string_lossy().into_owned())
                    .unwrap_or_else(|_| ".".to_string())
            });
            let result = match generate_local_diagram(&GenerateRequestPayload {
                root_path: Some(dir),
                project_name: None,
                files: None,
                detail_level,
                focus_path,
            }) {
                Ok(r) => r,
                Err(err) => {
                    eprintln!("Error: {}", err);
                    std::process::exit(1);
                }
            };
            match format {
                OutputFormat::Mermaid => println!("{}", result.mermaid),
                OutputFormat::Markdown => println!("{}", result.markdown),
                OutputFormat::Json => {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&result).unwrap_or_default()
                    );
                }
                OutputFormat::Gui => unreachable!(),
            }
        }
    }
}
