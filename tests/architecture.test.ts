import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, normalize, relative, resolve } from "node:path";

const PROJECT_ROOT = resolve(import.meta.dir, "..");
const SRC_ROOT = join(PROJECT_ROOT, "src");
const MODULES_ROOT = join(SRC_ROOT, "modules");
const PLUGINS_ROOT = join(SRC_ROOT, "plugins");

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

function getSubDirs(root: string): string[] {
  try {
    return readdirSync(root).filter((name) => statSync(join(root, name)).isDirectory());
  } catch {
    return [];
  }
}

function extractRelativeImports(source: string): string[] {
  const imports: string[] = [];
  const pattern = new RegExp(`(?:from|import)\\s+["'](\\.[^"']+)["']`, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    if (match[1]) {
      imports.push(match[1]);
    }
  }
  return imports;
}

function resolveImportPath(fromFile: string, specifier: string): string {
  const dir = resolve(fromFile, "..");
  const base = normalize(resolve(dir, specifier));
  return relative(SRC_ROOT, base).replaceAll("\\", "/");
}

function hasComments(source: string): boolean {
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (inSingle) {
      if (ch === "\\") escaped = true;
      else if (ch === "'") inSingle = false;
      continue;
    }

    if (inDouble) {
      if (ch === "\\") escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }

    if (inTemplate) {
      if (ch === "\\") escaped = true;
      else if (ch === "`") inTemplate = false;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }

    if (ch === "/" && (next === "/" || next === "*")) {
      return true;
    }
  }

  return false;
}

function extractOwnedTables(dirPath: string): string[] {
  const files = collectTsFiles(dirPath);
  const tables: string[] = [];
  const pattern = new RegExp(`OWNED_TABLES\\s*=\\s*\\[([^\\]]*)\\]`, "g");
  const itemPattern = new RegExp(`["']([a-z0-9_]+)["']`, "g");

  for (const file of files) {
    const content = readFileSync(file, "utf8");
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content)) !== null) {
      const inner = match[1] ?? "";
      let item: RegExpExecArray | null;
      while ((item = itemPattern.exec(inner)) !== null) {
        if (item[1]) {
          tables.push(item[1]);
        }
      }
    }
  }
  return tables;
}

function extractSqlTables(source: string): string[] {
  const tables = new Set<string>();
  const literals = new RegExp("([`\"'])([\\s\\S]*?)\\1", "g");
  const sqlTablePattern = new RegExp(
    `\\b(?:FROM|INTO|UPDATE|JOIN|CREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?|DROP\\s+TABLE(?:\\s+IF\\s+EXISTS)?|ALTER\\s+TABLE|CREATE\\s+(?:UNIQUE\\s+)?INDEX(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+[a-z0-9_]+\\s+ON)\\s+([a-z][a-z0-9_]*)\\b`,
    "gi"
  );
  const ctePattern = new RegExp(`\\b(?:WITH|,)\\s+([a-z][a-z0-9_]*)\\s+AS\\s*\\(`, "gi");
  const ignored = new Set(["sqlite_master", "select", "values", "set", "where", "null", "true", "false", "conflict"]);

  let litMatch: RegExpExecArray | null;
  while ((litMatch = literals.exec(source)) !== null) {
    const text = litMatch[2] ?? "";
    if (!/\b(SELECT|INSERT|UPDATE|DELETE|CREATE\s+TABLE|CREATE\s+(?:UNIQUE\s+)?INDEX|DROP\s+TABLE|ALTER\s+TABLE)\b/i.test(text)) {
      continue;
    }
    const localCtes = new Set<string>();
    ctePattern.lastIndex = 0;
    let cteMatch: RegExpExecArray | null;
    while ((cteMatch = ctePattern.exec(text)) !== null) {
      if (cteMatch[1]) {
        localCtes.add(cteMatch[1].toLowerCase());
      }
    }
    sqlTablePattern.lastIndex = 0;
    let tblMatch: RegExpExecArray | null;
    while ((tblMatch = sqlTablePattern.exec(text)) !== null) {
      const name = (tblMatch[1] ?? "").toLowerCase();
      if (name && !ignored.has(name) && !localCtes.has(name)) {
        tables.add(name);
      }
    }
  }
  return [...tables];
}

describe("architecture boundaries", () => {
  test("every core module and plugin folder has a single index.ts entry point", () => {
    for (const mod of getSubDirs(MODULES_ROOT)) {
      expect(() => statSync(join(MODULES_ROOT, mod, "index.ts"))).not.toThrow();
    }
    for (const plugin of getSubDirs(PLUGINS_ROOT)) {
      expect(() => statSync(join(PLUGINS_ROOT, plugin, "index.ts"))).not.toThrow();
    }
  });

  test("source files contain zero comments", () => {
    const violations: string[] = [];
    for (const file of collectTsFiles(SRC_ROOT)) {
      const content = readFileSync(file, "utf8");
      if (hasComments(content)) {
        violations.push(relative(PROJECT_ROOT, file));
      }
    }
    expect(violations).toEqual([]);
  });

  test("source files contain zero silent bare catch blocks", () => {
    const violations: string[] = [];
    const bareCatch = /\bcatch\s*\{/g;
    for (const file of collectTsFiles(SRC_ROOT)) {
      const content = readFileSync(file, "utf8");
      if (bareCatch.test(content)) {
        violations.push(relative(PROJECT_ROOT, file));
      }
      bareCatch.lastIndex = 0;
    }
    expect(violations).toEqual([]);
  });

  test("plugins and orchestrator contain zero hardcoded colors or surface styles", () => {
    const violations: string[] = [];
    const hardcodedColor = /\$[0-9a-fA-F]{3}|(?:bgcolor|textcolor|colorize|focusareacolor[12])="[0-9a-fA-F]{6}/;
    const hardcodedSurface = /style="BgsPlayerCard"|substyle="BgCardSystem"|textfont="RajdhaniMono"/;
    for (const root of [PLUGINS_ROOT, join(SRC_ROOT, "orchestrator")]) {
      for (const file of collectTsFiles(root)) {
        const content = readFileSync(file, "utf8");
        if (hardcodedColor.test(content)) {
          violations.push(`hardcoded-color: ${relative(PROJECT_ROOT, file)}`);
        }
        if (hardcodedSurface.test(content)) {
          violations.push(`hardcoded-surface: ${relative(PROJECT_ROOT, file)}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("contracts and sdk never import from modules, plugins, orchestrator, or testing", () => {
    const violations: string[] = [];
    for (const folder of ["contracts", "sdk"]) {
      for (const file of collectTsFiles(join(SRC_ROOT, folder))) {
        const content = readFileSync(file, "utf8");
        for (const spec of extractRelativeImports(content)) {
          const resolved = resolveImportPath(file, spec);
          if (
            resolved.startsWith("modules/") ||
            resolved.startsWith("plugins/") ||
            resolved.startsWith("orchestrator/") ||
            resolved.startsWith("testing/")
          ) {
            violations.push(`${relative(SRC_ROOT, file)} -> ${resolved}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("core modules never import other modules, plugins, orchestrator, or testing", () => {
    const violations: string[] = [];
    for (const mod of getSubDirs(MODULES_ROOT)) {
      for (const file of collectTsFiles(join(MODULES_ROOT, mod))) {
        const content = readFileSync(file, "utf8");
        for (const spec of extractRelativeImports(content)) {
          const resolved = resolveImportPath(file, spec);
          if (
            resolved.startsWith("plugins/") ||
            resolved.startsWith("orchestrator/") ||
            resolved.startsWith("testing/")
          ) {
            violations.push(`${relative(SRC_ROOT, file)} -> ${resolved}`);
          }
          if (resolved.startsWith("modules/")) {
            const targetMod = resolved.split("/")[1];
            if (targetMod !== mod) {
              violations.push(`${relative(SRC_ROOT, file)} -> ${resolved}`);
            }
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("plugins never import other plugin folders or orchestrator internals directly", () => {
    const violations: string[] = [];
    for (const plugin of getSubDirs(PLUGINS_ROOT)) {
      for (const file of collectTsFiles(join(PLUGINS_ROOT, plugin))) {
        const relFile = relative(SRC_ROOT, file).replaceAll("\\", "/");
        const content = readFileSync(file, "utf8");
        for (const spec of extractRelativeImports(content)) {
          const resolved = resolveImportPath(file, spec);
          if (resolved.startsWith("orchestrator/")) {
            violations.push(`${relFile} -> ${resolved}`);
          }
          if (resolved.startsWith("plugins/")) {
            const targetPlugin = resolved.split("/")[1];
            if (targetPlugin !== plugin) {
              violations.push(`${relFile} -> ${resolved}`);
            }
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("external callers only import module and plugin index.ts entry points", () => {
    const violations: string[] = [];
    for (const file of collectTsFiles(SRC_ROOT)) {
      const relFile = relative(SRC_ROOT, file).replaceAll("\\", "/");
      const currentKind = relFile.startsWith("modules/") ? "modules" : relFile.startsWith("plugins/") ? "plugins" : null;
      const currentOwner = currentKind ? relFile.split("/")[1] : null;
      const content = readFileSync(file, "utf8");
      for (const spec of extractRelativeImports(content)) {
        const resolved = resolveImportPath(file, spec);
        const targetKind = resolved.startsWith("modules/") ? "modules" : resolved.startsWith("plugins/") ? "plugins" : null;
        if (!targetKind) {
          continue;
        }
        const parts = resolved.split("/");
        const targetOwner = parts[1];
        if (!targetOwner || targetOwner === "index.ts" || targetOwner === "index") {
          continue;
        }
        if (targetKind === currentKind && targetOwner === currentOwner) {
          continue;
        }
        const remainder = parts.slice(2).join("/");
        const isEntryPoint = remainder === "" || remainder === "index" || remainder === "index.ts";
        if (!isEntryPoint) {
          violations.push(`${relFile} -> ${resolved}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("each core module and plugin only accesses its own declared SQLite tables and ownership is unique", () => {
    const ownerByTable = new Map<string, string>();
    const violations: string[] = [];

    const scopes = [
      ...getSubDirs(MODULES_ROOT).map((name) => ({ id: `modules/${name}`, dir: join(MODULES_ROOT, name) })),
      ...getSubDirs(PLUGINS_ROOT).map((name) => ({ id: `plugins/${name}`, dir: join(PLUGINS_ROOT, name) })),
    ];

    for (const scope of scopes) {
      const owned = new Set(extractOwnedTables(scope.dir));
      for (const table of owned) {
        const existingOwner = ownerByTable.get(table);
        if (existingOwner && existingOwner !== scope.id) {
          violations.push(`table ${table} owned by both ${existingOwner} and ${scope.id}`);
        }
        ownerByTable.set(table, scope.id);
      }

      for (const file of collectTsFiles(scope.dir)) {
        const content = readFileSync(file, "utf8");
        const referenced = extractSqlTables(content);
        for (const table of referenced) {
          if (!owned.has(table)) {
            violations.push(`${relative(SRC_ROOT, file)} references unowned table ${table}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
