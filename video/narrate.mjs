// Generates the narration for each scene in script.md with ElevenLabs text-to-speech → narration/<scene>.mp3.
// build.py picks these files up automatically (one per scene) and stretches each scene to fit its audio.
//
//   ELEVENLABS_API_KEY must be set in the environment (it is never printed or written anywhere).
//   node narrate.mjs <voice_id>                 every scene
//   node narrate.mjs <voice_id> --scenes s4,s6  only these scenes
//   node narrate.mjs <voice_id> --model eleven_multilingual_v2 --dry-run
//
// API checked on 2 Dec 2026 against https://elevenlabs.io/docs/api-reference/text-to-speech/convert :
//   POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128
//   header xi-api-key; JSON body { text, model_id (default eleven_multilingual_v2), voice_settings
//   { stability, similarity_boost, style, use_speaker_boost, speed }, previous_text, next_text, seed };
//   200 returns the audio bytes. previous_text/next_text keep the delivery even across scenes.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VIDEO_DIR, parseScript, wordCount } from "./lib/script.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const voiceId = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
const model = opt("--model", "eleven_multilingual_v2");
const only = opt("--scenes", "").split(",").filter(Boolean);
const dryRun = argv.includes("--dry-run");

if (!voiceId) {
  console.error("Usage: node narrate.mjs <voice_id> [--scenes s1,s2] [--model eleven_multilingual_v2] [--dry-run]");
  console.error("Find voice ids at https://elevenlabs.io/app/voice-library or GET /v1/voices.");
  process.exit(2);
}
if (!/^[A-Za-z0-9]{10,40}$/.test(voiceId)) {
  console.error("That doesn't look like an ElevenLabs voice id.");
  process.exit(2);
}
const key = process.env.ELEVENLABS_API_KEY;
if (!key && !dryRun) {
  console.error("Set ELEVENLABS_API_KEY in the environment first (it is read, never printed).");
  process.exit(2);
}

const scenes = parseScript();
const outDir = join(VIDEO_DIR, "narration");
mkdirSync(outDir, { recursive: true });

let words = 0;
for (let i = 0; i < scenes.length; i++) {
  const s = scenes[i];
  if (only.length && !only.includes(s.id)) continue;
  if (!s.narration) continue;
  words += wordCount(s.narration);
  const body = {
    text: s.narration,
    model_id: model,
    voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 1 },
    previous_text: scenes[i - 1]?.narration || undefined,
    next_text: scenes[i + 1]?.narration || undefined,
    seed: 42,
  };
  if (dryRun) {
    console.log(`${s.id}: ${wordCount(s.narration)} words, would POST /v1/text-to-speech/${voiceId}`);
    continue;
  }
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    console.error(`${s.id}: HTTP ${res.status} ${detail}`);
    process.exit(1);
  }
  const file = join(outDir, `${s.id}.mp3`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  console.log(`${s.id}: ${wordCount(s.narration)} words → narration/${s.id}.mp3`);
}
console.log(`${words} words${dryRun ? " (dry run, nothing sent)" : ""}. Now run: python build.py`);
