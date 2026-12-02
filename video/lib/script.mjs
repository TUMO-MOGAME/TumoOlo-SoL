// Reads video/script.md, the single source for scene ids, captions, narration and durations.
// build.py has a Python twin of this parser (parse_script); keep the two in step.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const VIDEO_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

/** @returns {{id:string,title:string,duration:number,action:string,caption:string,narration:string}[]} */
export function parseScript(path = join(VIDEO_DIR, "script.md")) {
  const md = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  const scenes = [];
  const blocks = md.split(/^### /m).slice(1);
  for (const block of blocks) {
    const head = block.split("\n", 1)[0];
    const m = head.match(/^(\S+)\s+·\s+(.+?)\s+\((\d+(?:\.\d+)?)\s*s\)\s*$/);
    if (!m) continue;
    const field = (name) => {
      const f = block.match(new RegExp(`^- \\*\\*${name}:\\*\\*\\s*([\\s\\S]*?)(?=^- \\*\\*|^#|(?![\\s\\S]))`, "m"));
      return f ? f[1].replace(/\s+/g, " ").trim() : "";
    };
    scenes.push({ id: m[1], title: m[2], duration: Number(m[3]), action: field("Action"), caption: field("Caption"), narration: field("Narration") });
  }
  if (!scenes.length) throw new Error(`No scenes found in ${path}`);
  return scenes;
}

export function wordCount(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

// `node lib/script.mjs` prints a summary: scene lengths and narration word counts.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const scenes = parseScript();
  let secs = 0;
  let words = 0;
  for (const s of scenes) {
    const w = wordCount(s.narration);
    secs += s.duration;
    words += w;
    console.log(`${s.id.padEnd(4)} ${String(s.duration).padStart(3)} s  ${String(w).padStart(3)} words (~${Math.round((w / 150) * 60)} s spoken)  ${s.title}`);
  }
  console.log(`total ${secs} s, ${words} words (~${Math.round((words / 150) * 60)} s spoken at 150 wpm)`);
}
