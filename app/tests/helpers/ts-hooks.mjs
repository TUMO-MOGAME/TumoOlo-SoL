// Node module hooks so tests can import the app's TypeScript (Node 24 strips types) with the `@/` alias and
// extensionless imports the bundler normally resolves. Register with: register("./helpers/ts-hooks.mjs", import.meta.url)
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src");
const EXTS = [".ts", ".tsx", "/index.ts"];

function withExt(path) {
  if (existsSync(path) && !path.endsWith("/")) {
    if (/\.[cm]?[jt]sx?$|\.json$/.test(path)) return path;
  }
  for (const e of EXTS) if (existsSync(path + e)) return path + e;
  return null;
}

export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@/")) {
    const hit = withExt(join(src, specifier.slice(2)));
    if (hit) return { url: pathToFileURL(hit).href, shortCircuit: true };
  }
  if (specifier.startsWith(".") && context.parentURL?.match(/\.tsx?$/)) {
    const hit = withExt(fileURLToPath(new URL(specifier, context.parentURL)));
    if (hit) return { url: pathToFileURL(hit).href, shortCircuit: true };
  }
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (url.startsWith("file:") && url.endsWith(".ts")) return next(url, { ...context, format: "module-typescript" });
  return next(url, context);
}
