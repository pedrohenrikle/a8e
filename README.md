# a8e

**100% offline, stateless local codebase architecture visualizer** compiled into a single standalone binary.

Zero LLM calls, zero external network requests, zero databases, zero API keys — your code never leaves your machine.

## Features

- **Single standalone binary (`a8e`)**: frontend + Mermaid/ELK layout engine + local HTTP server + static analyzer all embedded in one executable.
- **Instant offline architecture diagrams**:
  - Respects `.gitignore`, ignores build/vendor/binary/sensitive files (`.env*`, keys, certificates).
  - Heuristic architectural ranking + 2-round multi-language static import & reference resolver (TypeScript/JavaScript/JSX/TSX, Python, Rust, Go, Java/Kotlin/Scala, C/C++, PHP, Ruby, C#, Swift).
  - Semantic **color-by-type** node classification (`Entry / UI`, `API / Pipeline`, `Core Logic`, `Storage / State`, `Worker / Stream`, `Shared / Config`) with an interactive filterable legend.
  - **100% file-traced edges**: every connection points to the exact source file (`evidencePath`) that establishes it.
- **IDE-style Local File Inspector**: click any box in the diagram, entry point, component, or evidence file to inspect the actual local file with multi-language syntax highlighting and line numbers.
- **Interactive Canvas**: wide, vertically resizable canvas with pan, `Ctrl/⌘ + scroll` zoom, `Fit`, `1:1`, ELK edge-merging (`Bus`), fullscreen, hover edge/neighbor highlight, and Light/Dark themes.
- **Exports**: high-resolution **PNG**, **SVG**, **Mermaid (`.mmd`)**, **Markdown architecture report (`.md`)**, and **Graph AST (`.json`)**.
- **Headless CLI output**: pipe Mermaid, Markdown, or JSON straight to stdout without starting a server.

## Install

### Download prebuilt binary (Linux x64)

```bash
curl -fsSL https://github.com/pedrohenrikle/a8e/releases/latest/download/a8e-linux-x64 -o ~/.local/bin/a8e
chmod +x ~/.local/bin/a8e
```

### Build from source (requires [Bun](https://bun.sh))

```bash
git clone https://github.com/pedrohenrikle/a8e.git
cd a8e
bun install
bun run build
ln -sf "$(pwd)/bin/a8e" ~/.local/bin/a8e
```

## Usage

```bash
# Analyze the current directory immediately and open the interactive diagram
a8e .

# Analyze any local repository
a8e /path/to/my-repo

# Open the interactive UI to browse or load any local folder in-memory
a8e

# Headless CLI output (zero HTTP server started)
a8e . --mermaid
a8e . --markdown
a8e . --json

# Custom port or without auto-launching the browser
a8e . --port 4000 --no-open
```

## Development

```bash
bun install
bun run dev        # Vite frontend + Bun API server
bun run typecheck  # TypeScript check
bun test           # Unit & end-to-end static pipeline tests
bun run build      # Compile standalone binary to bin/a8e
```

## Credits

Core static analysis, ranking heuristics, and deterministic Mermaid compilation concepts were inspired by [GitDiagram](https://github.com/ahmedkhaleel2004/gitdiagram), rebuilt from scratch as a 100% offline, stateless local binary.

## License

[MIT](LICENSE)
