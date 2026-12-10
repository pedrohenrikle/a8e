# a8e

**100% offline, stateless local codebase architecture visualizer** — native **Rust + Tauri v2** desktop app & CLI in a single **~5 MB** binary for **Linux, macOS, and Windows**.

Zero LLM calls, zero external network requests, zero databases, zero API keys — your code never leaves your machine.

## Features

- **Tiny native binary (~5 MB)**: Rust static analyzer + Tauri v2 desktop window + embedded React/Mermaid/ELK UI compiled with LTO & strip.
- **Instant offline architecture diagrams (~50 ms)**:
  - Respects `.gitignore`, ignores build/vendor/binary/sensitive files (`.env*`, keys, certificates).
  - Heuristic architectural ranking + 2-round multi-language static import & reference resolver (TypeScript/JavaScript/JSX/TSX, Python, Rust, Go, Java/Kotlin/Scala, C/C++, PHP, Ruby, C#, Swift).
  - Semantic **color-by-type** node classification (`Entry / UI`, `API / Pipeline`, `Core Logic`, `Storage / State`, `Worker / Stream`, `Shared / Config`) with an interactive filterable legend.
  - **100% file-traced edges**: every connection points to the exact source file (`evidencePath`) that establishes it.
- **IDE-style Local File Inspector**: click any box in the diagram, entry point, component, or evidence file to inspect the actual local file with multi-language syntax highlighting and line numbers.
- **Interactive Canvas**: wide, vertically resizable canvas with pan, `Ctrl/⌘ + scroll` zoom, `Fit`, `1:1`, ELK edge-merging (`Bus`), fullscreen, hover edge/neighbor highlight, and Light/Dark themes.
- **Exports**: high-resolution **PNG**, **SVG**, **Mermaid (`.mmd`)**, **Markdown architecture report (`.md`)**, and **Graph AST (`.json`)**.
- **Headless CLI output**: pipe Mermaid, Markdown, or JSON straight to stdout without opening a GUI window.

## Install

### Homebrew (macOS Apple Silicon, macOS Intel & Linux)

```bash
brew install pedrohenrikle/tap/a8e
```

Or download directly from [GitHub Releases](https://github.com/pedrohenrikle/a8e/releases/latest):

### Linux (x64)

Requires standard desktop libraries (`gtk3`, `webkit2gtk-4.1`).

```bash
curl -fsSL https://github.com/pedrohenrikle/a8e/releases/latest/download/a8e-linux-x64 -o ~/.local/bin/a8e
chmod +x ~/.local/bin/a8e
```

### macOS (Apple Silicon — M1/M2/M3/M4)

```bash
curl -fsSL https://github.com/pedrohenrikle/a8e/releases/latest/download/a8e-macos-arm64 -o /usr/local/bin/a8e
chmod +x /usr/local/bin/a8e
xattr -d com.apple.quarantine /usr/local/bin/a8e 2>/dev/null || true
```

### macOS (Intel x64)

```bash
curl -fsSL https://github.com/pedrohenrikle/a8e/releases/latest/download/a8e-macos-x64 -o /usr/local/bin/a8e
chmod +x /usr/local/bin/a8e
xattr -d com.apple.quarantine /usr/local/bin/a8e 2>/dev/null || true
```

### Windows (x64 — PowerShell)

```powershell
New-Item -ItemType Directory -Force -Path "$env:LOCALAPPDATA\a8e" | Out-Null
Invoke-WebRequest -Uri "https://github.com/pedrohenrikle/a8e/releases/latest/download/a8e-windows-x64.exe" -OutFile "$env:LOCALAPPDATA\a8e\a8e.exe"
[Environment]::SetEnvironmentVariable("Path", $env:Path + ";$env:LOCALAPPDATA\a8e", "User")
```

*(Restart your terminal after updating `Path`, then run `a8e .` from any folder.)*

### Build from source (requires [Rust](https://rustup.rs) + [Bun](https://bun.sh))

```bash
git clone https://github.com/pedrohenrikle/a8e.git
cd a8e
bun install
bun run build
ln -sf "$(pwd)/bin/a8e" ~/.local/bin/a8e
```

## Usage

```bash
# Analyze the current directory immediately in the native desktop window
a8e .

# Analyze any local repository
a8e /path/to/my-repo

# Open the desktop app to browse or load any local folder in-memory
a8e

# Headless CLI output (runs natively in Rust, no window opened)
a8e . --mermaid
a8e . --markdown
a8e . --json
```

## Development (Tauri v2)

```bash
bun install
bun run dev        # Launches Tauri v2 desktop window with Vite HMR + Rust rebuild
bun run typecheck  # TypeScript check
bun test           # Frontend tests (roles, IDE syntax highlighter, Mermaid sanitizer)
bun run test:rust  # Rust static analyzer & compiler unit tests
bun run build      # Build frontend + Tauri v2 release binary to bin/a8e
```

## Credits

Core static analysis, ranking heuristics, and deterministic Mermaid compilation concepts were inspired by [GitDiagram](https://github.com/ahmedkhaleel2004/gitdiagram), rebuilt from scratch in Rust + Tauri v2 as a 100% offline, stateless native desktop app.

## License

[MIT](LICENSE)
