import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const pkgPath = resolve(import.meta.dir, "..", "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string };
const parts = pkg.version.split(".").map((n) => Number.parseInt(n, 10));
const major = parts[0] ?? 0;
const minor = parts[1] ?? 1;
const patch = (parts[2] ?? 0) + 1;

pkg.version = `${major}.${minor}.${patch}`;
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
console.log(pkg.version);
