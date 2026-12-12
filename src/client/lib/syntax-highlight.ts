export type TokenKind =
  | "plain"
  | "comment"
  | "string"
  | "keyword"
  | "type"
  | "function"
  | "number"
  | "property"
  | "tag"
  | "decorator"
  | "operator";

export interface SyntaxToken {
  kind: TokenKind;
  text: string;
}

export interface LanguageInfo {
  id:
    | "ts"
    | "python"
    | "rust"
    | "go"
    | "c_like"
    | "hcl"
    | "sqf"
    | "json"
    | "css"
    | "html"
    | "markdown"
    | "shell"
    | "yaml"
    | "sql"
    | "plain";
  label: string;
}

export function detectLanguage(filePath: string): LanguageInfo {
  const lower = filePath.toLowerCase();
  const base = lower.split("/").at(-1) ?? lower;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot) : "";

  switch (ext) {
    case ".ts":
    case ".mts":
    case ".cts":
      return { id: "ts", label: "TypeScript" };
    case ".tsx":
      return { id: "ts", label: "TSX" };
    case ".js":
    case ".mjs":
    case ".cjs":
      return { id: "ts", label: "JavaScript" };
    case ".jsx":
      return { id: "ts", label: "JSX" };
    case ".py":
      return { id: "python", label: "Python" };
    case ".rs":
      return { id: "rust", label: "Rust" };
    case ".go":
      return { id: "go", label: "Go" };
    case ".java":
      return { id: "c_like", label: "Java" };
    case ".kt":
    case ".kts":
      return { id: "c_like", label: "Kotlin" };
    case ".cs":
      return { id: "c_like", label: "C#" };
    case ".cpp":
    case ".cc":
    case ".hpp":
      return { id: "c_like", label: "C++" };
    case ".c":
    case ".h":
      return { id: "c_like", label: "C" };
    case ".swift":
      return { id: "c_like", label: "Swift" };
    case ".php":
      return { id: "c_like", label: "PHP" };
    case ".rb":
      return { id: "python", label: "Ruby" };
    case ".json":
    case ".jsonc":
      return { id: "json", label: "JSON" };
    case ".css":
    case ".scss":
    case ".less":
      return { id: "css", label: "CSS" };
    case ".html":
    case ".htm":
    case ".xml":
    case ".svg":
    case ".vue":
    case ".svelte":
      return { id: "html", label: ext.slice(1).toUpperCase() };
    case ".md":
    case ".mdx":
      return { id: "markdown", label: "Markdown" };
    case ".sh":
    case ".bash":
    case ".zsh":
    case ".ksh":
    case ".fish":
      return { id: "shell", label: "Shell" };
    case ".yml":
    case ".yaml":
    case ".toml":
      return { id: "yaml", label: ext === ".toml" ? "TOML" : "YAML" };
    case ".sql":
    case ".psql":
    case ".plsql":
    case ".ddl":
    case ".dml":
      return { id: "sql", label: "SQL" };
    case ".tf":
    case ".tfvars":
    case ".hcl":
      return { id: "hcl", label: ext === ".hcl" ? "HCL" : "Terraform" };
    case ".sqf":
    case ".fsm":
    case ".ext":
      return { id: "sqf", label: "SQF" };
    default:
      if (base === "dockerfile") return { id: "shell", label: "Dockerfile" };
      if (base === "makefile") return { id: "shell", label: "Makefile" };
      return { id: "plain", label: "Text" };
  }
}

const KEYWORDS: Record<string, Set<string>> = {
  ts: new Set([
    "import", "export", "from", "default", "as", "type", "interface", "enum",
    "const", "let", "var", "function", "async", "await", "return", "if", "else",
    "for", "while", "do", "switch", "case", "break", "continue", "try", "catch",
    "finally", "throw", "new", "class", "extends", "implements", "public",
    "private", "protected", "readonly", "static", "abstract", "override",
    "typeof", "keyof", "in", "of", "instanceof", "void", "null", "undefined",
    "true", "false", "this", "super", "satisfies", "declare", "namespace",
    "yield", "delete", "get", "set",
  ]),
  python: new Set([
    "import", "from", "as", "def", "class", "return", "yield", "async", "await",
    "if", "elif", "else", "for", "while", "break", "continue", "pass", "try",
    "except", "finally", "raise", "with", "lambda", "and", "or", "not", "in",
    "is", "None", "True", "False", "global", "nonlocal", "del", "assert",
    "match", "case", "self", "cls", "end", "module", "require", "do",
  ]),
  rust: new Set([
    "use", "mod", "pub", "fn", "let", "mut", "const", "static", "struct",
    "enum", "trait", "impl", "for", "in", "while", "loop", "if", "else",
    "match", "return", "break", "continue", "async", "await", "move", "ref",
    "type", "where", "as", "crate", "self", "Self", "super", "unsafe", "extern",
    "true", "false", "dyn", "box",
  ]),
  go: new Set([
    "package", "import", "func", "var", "const", "type", "struct", "interface",
    "map", "chan", "return", "if", "else", "for", "range", "switch", "case",
    "default", "break", "continue", "go", "defer", "select", "fallthrough",
    "goto", "nil", "true", "false", "iota",
  ]),
  c_like: new Set([
    "import", "package", "namespace", "using", "include", "define", "public",
    "private", "protected", "internal", "static", "final", "readonly", "const",
    "virtual", "override", "abstract", "sealed", "class", "struct", "interface",
    "enum", "record", "extends", "implements", "new", "return", "void", "if",
    "else", "for", "foreach", "while", "do", "switch", "case", "default",
    "break", "continue", "try", "catch", "finally", "throw", "throws", "async",
    "await", "this", "super", "null", "nullptr", "true", "false", "var", "val",
    "fun", "fn", "auto", "sizeof", "typedef", "template", "typename",
  ]),
  shell: new Set([
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while",
    "until", "select", "case", "esac", "function", "return", "export", "local",
    "readonly", "declare", "typeset", "set", "unset", "source", "exec", "eval",
    "trap", "shift", "break", "continue", "echo", "printf", "read", "exit",
    "FROM", "RUN", "COPY", "ADD", "WORKDIR", "ENV", "ARG", "EXPOSE", "CMD",
    "ENTRYPOINT", "USER", "AS",
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "FULL",
    "CROSS", "ON", "USING", "AS", "AND", "OR", "NOT", "IN", "IS", "NULL",
    "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "REPLACE",
    "TABLE", "VIEW", "MATERIALIZED", "INDEX", "FUNCTION", "PROCEDURE", "TRIGGER",
    "SCHEMA", "TEMP", "TEMPORARY", "ALTER", "DROP", "ORDER", "BY", "GROUP",
    "HAVING", "LIMIT", "OFFSET", "PRIMARY", "KEY", "FOREIGN", "REFERENCES",
    "CONSTRAINT", "UNIQUE", "CHECK", "DEFAULT", "CASCADE", "DISTINCT", "UNION",
    "ALL", "WITH", "RECURSIVE", "EXISTS", "CASE", "WHEN", "THEN", "ELSE", "END",
    "BEGIN", "COMMIT", "ROLLBACK", "RETURN", "RETURNS", "CALL", "EXEC", "EXECUTE",
    "OVER", "PARTITION", "TRUE", "FALSE",
  ]),
  hcl: new Set([
    "resource", "data", "module", "variable", "output", "locals", "provider",
    "terraform", "backend", "required_providers", "required_version", "dynamic",
    "content", "lifecycle", "provisioner", "connection", "moved", "import",
    "check", "assert", "precondition", "postcondition", "for_each", "count",
    "depends_on", "source", "version", "for", "in", "if", "true", "false", "null",
    "include", "dependency", "inputs", "generate", "remote_state",
  ]),
  sqf: new Set([
    "params", "private", "if", "then", "else", "exitWith", "for", "from", "to",
    "step", "do", "forEach", "while", "switch", "case", "default", "call",
    "spawn", "execVM", "waitUntil", "try", "catch", "throw", "select", "count",
    "true", "false", "nil", "isNil", "isNull", "objNull", "grpNull", "player",
    "and", "or", "not", "in", "class", "compile", "compileFinal",
    "preprocessFile", "preprocessFileLineNumbers", "publicVariable",
    "missionNamespace", "getVariable", "setVariable", "_this", "_x", "_forEachIndex",
  ]),
};

const BUILTIN_TYPES = new Set([
  "string", "number", "boolean", "unknown", "never", "any", "object", "symbol",
  "bigint", "int", "int8", "int16", "int32", "int64", "uint", "u8", "u16",
  "u32", "u64", "usize", "i8", "i16", "i32", "i64", "isize", "f32", "f64",
  "float", "double", "char", "bool", "byte", "str", "Vec", "Option", "Result",
  "Promise", "Record", "Map", "Set", "Array", "ReadonlyMap", "ReadonlySet",
  "Partial", "Pick", "Omit", "Buffer", "Error", "Response", "Request", "URL",
]);

function pushToken(out: SyntaxToken[], kind: TokenKind, text: string) {
  if (!text) return;
  const last = out.at(-1);
  if (last && last.kind === kind) {
    last.text += text;
  } else {
    out.push({ kind, text });
  }
}

function tokenizeJsonLine(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === "/" && line[i + 1] === "/") {
      pushToken(tokens, "comment", line.slice(i));
      break;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\") j += 2;
        else if (line[j] === '"') {
          j += 1;
          break;
        } else j += 1;
      }
      const literal = line.slice(i, j);
      const rest = line.slice(j);
      const isKey = /^\s*:/.test(rest);
      pushToken(tokens, isKey ? "property" : "string", literal);
      i = j;
      continue;
    }
    const numMatch = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(line.slice(i));
    if (numMatch && (i === 0 || !/[A-Za-z0-9_]/.test(line[i - 1]!))) {
      pushToken(tokens, "number", numMatch[0]);
      i += numMatch[0].length;
      continue;
    }
    const litMatch = /^(?:true|false|null)\b/.exec(line.slice(i));
    if (litMatch) {
      pushToken(tokens, "keyword", litMatch[0]);
      i += litMatch[0].length;
      continue;
    }
    pushToken(tokens, "plain", ch);
    i += 1;
  }
  return tokens;
}

function tokenizeCssLine(
  line: string,
  state: { inBlockComment: boolean },
): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;
  while (i < line.length) {
    if (state.inBlockComment) {
      const end = line.indexOf("*/", i);
      if (end === -1) {
        pushToken(tokens, "comment", line.slice(i));
        return tokens;
      }
      pushToken(tokens, "comment", line.slice(i, end + 2));
      state.inBlockComment = false;
      i = end + 2;
      continue;
    }
    if (line[i] === "/" && line[i + 1] === "*") {
      state.inBlockComment = true;
      const end = line.indexOf("*/", i + 2);
      if (end === -1) {
        pushToken(tokens, "comment", line.slice(i));
        return tokens;
      }
      pushToken(tokens, "comment", line.slice(i, end + 2));
      state.inBlockComment = false;
      i = end + 2;
      continue;
    }
    const ch = line[i]!;
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\") j += 2;
        else if (line[j] === ch) {
          j += 1;
          break;
        } else j += 1;
      }
      pushToken(tokens, "string", line.slice(i, j));
      i = j;
      continue;
    }
    if (ch === "@") {
      const m = /^@[a-zA-Z-]+/.exec(line.slice(i));
      if (m) {
        pushToken(tokens, "keyword", m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (ch === "#" && /^#[0-9a-fA-F]{3,8}\b/.test(line.slice(i))) {
      const m = /^#[0-9a-fA-F]{3,8}/.exec(line.slice(i))!;
      pushToken(tokens, "number", m[0]);
      i += m[0].length;
      continue;
    }
    const varMatch = /^--[a-zA-Z0-9_-]+/.exec(line.slice(i));
    if (varMatch) {
      pushToken(tokens, "property", varMatch[0]);
      i += varMatch[0].length;
      continue;
    }
    const propMatch = /^([a-zA-Z-]+)(?=\s*:)/.exec(line.slice(i));
    if (propMatch && (i === 0 || /[\s{;]/.test(line[i - 1]!))) {
      pushToken(tokens, "property", propMatch[1]!);
      i += propMatch[1]!.length;
      continue;
    }
    const selectorMatch = /^[.#][a-zA-Z_-][a-zA-Z0-9_-]*/.exec(line.slice(i));
    if (selectorMatch) {
      pushToken(tokens, "tag", selectorMatch[0]);
      i += selectorMatch[0].length;
      continue;
    }
    const numMatch = /^-?\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|ms|s|deg|fr)?/.exec(
      line.slice(i),
    );
    if (numMatch && (i === 0 || !/[a-zA-Z0-9_-]/.test(line[i - 1]!))) {
      pushToken(tokens, "number", numMatch[0]);
      i += numMatch[0].length;
      continue;
    }
    const fnMatch = /^([a-zA-Z_-]+)(?=\()/.exec(line.slice(i));
    if (fnMatch) {
      pushToken(tokens, "function", fnMatch[1]!);
      i += fnMatch[1]!.length;
      continue;
    }
    pushToken(tokens, "plain", ch);
    i += 1;
  }
  return tokens;
}

function tokenizeMarkdownLine(line: string): SyntaxToken[] {
  if (/^\s*#{1,6}\s/.test(line)) {
    return [{ kind: "keyword", text: line }];
  }
  if (/^\s*```/.test(line)) {
    return [{ kind: "comment", text: line }];
  }
  if (/^\s*>/.test(line)) {
    return [{ kind: "comment", text: line }];
  }
  const tokens: SyntaxToken[] = [];
  const parts = line.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith("`") && part.endsWith("`")) {
      pushToken(tokens, "string", part);
    } else if (part.startsWith("**") && part.endsWith("**")) {
      pushToken(tokens, "type", part);
    } else if (part.startsWith("[") && part.includes("](")) {
      pushToken(tokens, "function", part);
    } else {
      pushToken(tokens, "plain", part);
    }
  }
  return tokens;
}

function tokenizeYamlLine(line: string): SyntaxToken[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith("#")) return [{ kind: "comment", text: line }];
  if (/^\[[^\]]+\]\s*$/.test(trimmed)) return [{ kind: "tag", text: line }];
  const m = /^(\s*-?\s*)([A-Za-z0-9_.-]+)(\s*[:=])(.*)$/.exec(line);
  if (!m) return [{ kind: "plain", text: line }];
  const tokens: SyntaxToken[] = [];
  pushToken(tokens, "plain", m[1]!);
  pushToken(tokens, "property", m[2]!);
  pushToken(tokens, "operator", m[3]!);
  const val = m[4]!;
  if (/^\s*(?:true|false|null|yes|no)\s*$/i.test(val)) {
    pushToken(tokens, "keyword", val);
  } else if (/^\s*-?\d+(?:\.\d+)?\s*$/.test(val)) {
    pushToken(tokens, "number", val);
  } else {
    pushToken(tokens, "string", val);
  }
  return tokens;
}

function tokenizeCodeLine(
  line: string,
  lang: LanguageInfo["id"],
  state: { inBlockComment: boolean; inTemplate: boolean },
): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const keywords = KEYWORDS[lang] ?? KEYWORDS.ts!;
  const hashComment = lang === "python" || lang === "shell" || lang === "hcl";
  const slashComment = lang !== "python" && lang !== "shell";
  const dashComment = lang === "sql";

  let i = 0;
  while (i < line.length) {
    if (state.inBlockComment) {
      const end = line.indexOf("*/", i);
      if (end === -1) {
        pushToken(tokens, "comment", line.slice(i));
        return tokens;
      }
      pushToken(tokens, "comment", line.slice(i, end + 2));
      state.inBlockComment = false;
      i = end + 2;
      continue;
    }

    if (state.inTemplate) {
      let j = i;
      while (j < line.length) {
        if (line[j] === "\\") j += 2;
        else if (line[j] === "`") {
          j += 1;
          state.inTemplate = false;
          break;
        } else j += 1;
      }
      pushToken(tokens, "string", line.slice(i, j));
      i = j;
      continue;
    }

    const ch = line[i]!;
    const next = line[i + 1];

    // Line comments
    if (
      (slashComment && ch === "/" && next === "/") ||
      (hashComment && ch === "#") ||
      (dashComment && ch === "-" && next === "-")
    ) {
      pushToken(tokens, "comment", line.slice(i));
      return tokens;
    }

    // Block comments
    if (slashComment && ch === "/" && next === "*") {
      const end = line.indexOf("*/", i + 2);
      if (end === -1) {
        state.inBlockComment = true;
        pushToken(tokens, "comment", line.slice(i));
        return tokens;
      }
      pushToken(tokens, "comment", line.slice(i, end + 2));
      i = end + 2;
      continue;
    }

    // Strings & template literals
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      let closed = false;
      while (j < line.length) {
        if (line[j] === "\\") j += 2;
        else if (line[j] === ch) {
          j += 1;
          closed = true;
          break;
        } else j += 1;
      }
      if (ch === "`" && !closed) {
        state.inTemplate = true;
      }
      pushToken(tokens, "string", line.slice(i, j));
      i = j;
      continue;
    }

    // Preprocessor directives in SQF / C-like (#include, #define, #ifdef, #endif)
    if ((lang === "sqf" || lang === "c_like") && ch === "#") {
      const m = /^#[A-Za-z_]\w*/.exec(line.slice(i));
      if (m) {
        pushToken(tokens, "decorator", m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Decorators / attributes (@decorator, #[...])
    if (ch === "@") {
      const m = /^@[A-Za-z_][\w.]*/.exec(line.slice(i));
      if (m) {
        pushToken(tokens, "decorator", m[0]);
        i += m[0].length;
        continue;
      }
    }

    // JSX / HTML tags (<Component, </div)
    if ((lang === "ts" || lang === "html") && ch === "<") {
      const tagMatch = /^<\/?([A-Za-z][\w.-]*)/.exec(line.slice(i));
      if (tagMatch) {
        pushToken(tokens, "operator", line.slice(i, i + (line[i + 1] === "/" ? 2 : 1)));
        const tagName = tagMatch[1]!;
        pushToken(
          tokens,
          /^[A-Z]/.test(tagName) ? "type" : "tag",
          tagName,
        );
        i += tagMatch[0].length;
        continue;
      }
    }

    // Numbers (hex, binary, float, int)
    if (/\d/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]!))) {
      const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?n?)/.exec(
        line.slice(i),
      );
      if (m) {
        pushToken(tokens, "number", m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Identifiers, keywords, types, functions
    if (/[A-Za-z_$]/.test(ch)) {
      const m = /^[A-Za-z_$][\w$]*/.exec(line.slice(i))!;
      const word = m[0];
      const after = line.slice(i + word.length);
      const lookup = lang === "sql" ? word.toUpperCase() : word;

      if (keywords.has(lookup)) {
        pushToken(tokens, "keyword", word);
      } else if (
        lang === "sqf" &&
        /^[A-Z][A-Z0-9_]{2,}$/.test(word) &&
        /^\s*\(/.test(after)
      ) {
        pushToken(tokens, "decorator", word);
      } else if (BUILTIN_TYPES.has(word)) {
        pushToken(tokens, "type", word);
      } else if (/^\s*\(/.test(after)) {
        pushToken(tokens, "function", word);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && /[a-z]/.test(word)) {
        pushToken(tokens, "type", word);
      } else if (i > 0 && line[i - 1] === ".") {
        pushToken(tokens, "property", word);
      } else {
        pushToken(tokens, "plain", word);
      }
      i += word.length;
      continue;
    }

    // Punctuation / operators
    if (/[=<>!+\-*/%&|^~?:]/.test(ch)) {
      pushToken(tokens, "operator", ch);
      i += 1;
      continue;
    }

    pushToken(tokens, "plain", ch);
    i += 1;
  }

  return tokens;
}

export function highlightSourceLines(
  content: string,
  filePath: string,
): { language: LanguageInfo; lines: SyntaxToken[][] } {
  const language = detectLanguage(filePath);
  const rawLines = content.split("\n");

  if (language.id === "plain") {
    return {
      language,
      lines: rawLines.map((line) => [{ kind: "plain", text: line || " " }]),
    };
  }

  const state = { inBlockComment: false, inTemplate: false };
  const lines = rawLines.map((line) => {
    if (!line) return [{ kind: "plain" as const, text: " " }];
    switch (language.id) {
      case "json":
        return tokenizeJsonLine(line);
      case "css":
        return tokenizeCssLine(line, state);
      case "markdown":
        return tokenizeMarkdownLine(line);
      case "yaml":
        return tokenizeYamlLine(line);
      default:
        return tokenizeCodeLine(line, language.id, state);
    }
  });

  return { language, lines };
}
