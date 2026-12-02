#!/usr/bin/env node
// Creates or updates the Nearcast voice agent from scripts/elevenlabs/agent.json.
//
//   ELEVENLABS_API_KEY=... node scripts/elevenlabs/create-agent.mjs            # create; prints the new agent id
//   ELEVENLABS_API_KEY=... ELEVENLABS_AGENT_ID=agent_... node scripts/elevenlabs/create-agent.mjs   # update in place
//   node scripts/elevenlabs/create-agent.mjs --dry-run                         # print the request bodies, call nothing
//
// Steps (API checked 2 Dec 2026, see docs/voice-agent.md):
//   1. each client tool: GET /v1/convai/tools?search=<name>, then PATCH /v1/convai/tools/{id} or POST /v1/convai/tools
//   2. the agent, with those tool ids in conversation_config.agent.prompt.tool_ids:
//      PATCH /v1/convai/agents/{agent_id} or POST /v1/convai/agents/create
//
// The key is read from the environment only. It is never printed, logged or written anywhere. Only the agent id goes
// to stdout; errors go to stderr with the API's status and validation detail (which never contains the key).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const API = (process.env.ELEVENLABS_API_BASE || "https://api.elevenlabs.io").replace(/\/$/, "");
const dryRun = process.argv.includes("--dry-run");

/** The definition split into tool configs and the agent body (tool ids filled in later). */
function loadDefinition(path = join(here, "agent.json")) {
  const def = JSON.parse(readFileSync(path, "utf8"));
  const { tools, ...agent } = def;
  delete agent.$comment;
  return { tools, agent };
}

function agentBody(agent, toolIds) {
  const body = structuredClone(agent);
  body.conversation_config.agent.prompt.tool_ids = toolIds;
  return body;
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text.slice(0, 500) };
  }
  if (!res.ok) {
    const detail = JSON.stringify(data.detail ?? data, null, 2).slice(0, 4000);
    fail(`${method} ${path} failed: HTTP ${res.status}\n${detail}`);
  }
  return data;
}

async function upsertTool(toolConfig) {
  const found = await call("GET", `/v1/convai/tools?search=${encodeURIComponent(toolConfig.name)}&page_size=100`);
  const existing = (found.tools ?? []).find((t) => t.tool_config?.name === toolConfig.name && t.tool_config?.type === "client");
  if (existing) {
    await call("PATCH", `/v1/convai/tools/${encodeURIComponent(existing.id)}`, { tool_config: toolConfig });
    return existing.id;
  }
  const created = await call("POST", "/v1/convai/tools", { tool_config: toolConfig });
  if (!created.id) fail(`POST /v1/convai/tools returned no id for ${toolConfig.name}`);
  return created.id;
}

async function main() {
  const { tools, agent } = loadDefinition();
  const agentId = process.env.ELEVENLABS_AGENT_ID?.trim();

  if (dryRun) {
    process.stdout.write(
      JSON.stringify(
        {
          tools: tools.map((t) => ({ tool_config: t })),
          agent: { method: agentId ? "PATCH /v1/convai/agents/{agent_id}" : "POST /v1/convai/agents/create", body: agentBody(agent, ["<tool ids>"]) },
        },
        null,
        2,
      ) + "\n",
    );
    return;
  }

  if (!process.env.ELEVENLABS_API_KEY?.trim()) fail("Set ELEVENLABS_API_KEY in the environment (it is never printed).");

  const toolIds = [];
  for (const tool of tools) toolIds.push(await upsertTool(tool));
  const body = agentBody(agent, toolIds);

  if (agentId) {
    await call("PATCH", `/v1/convai/agents/${encodeURIComponent(agentId)}`, body);
    process.stdout.write(`${agentId}\n`);
  } else {
    const created = await call("POST", "/v1/convai/agents/create", body);
    if (!created.agent_id) fail("POST /v1/convai/agents/create returned no agent_id");
    process.stdout.write(`${created.agent_id}\n`);
  }
}

main().catch((e) => fail(`create-agent failed: ${e instanceof Error ? e.message : "unknown error"}`));
