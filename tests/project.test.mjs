import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

async function collect(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collect(path));
    else files.push(path);
  }
  return files;
}

const root = new URL("..", import.meta.url).pathname;
const files = await collect(root);
const jsFiles = files.filter(file => /\.(?:js|mjs|cjs)$/.test(file));

assert.ok(jsFiles.length >= 10, "expected application JavaScript files");
assert.ok(files.some(file => file.endsWith("docs.json")), "Mintlify docs config is missing");
assert.ok(files.some(file => file.endsWith("README.md")), "README is missing");
assert.ok(files.some(file => file.endsWith("bot/platforms.js")), "13-platform registry is missing");
assert.ok(files.some(file => file.endsWith("bot/embeds.js")), "Discord embed graphics module is missing");
assert.ok(files.some(file => file.endsWith("bot/commands/test-monitor.js")), "isolated monitor test command is missing");
assert.ok(files.some(file => file.endsWith("lib/platform-adapters.js")), "platform adapter registry is missing");

for (const file of jsFiles) {
  const source = await readFile(file, "utf8");
  assert.doesNotMatch(source, /(?:sk-[A-Za-z0-9_-]{20,}|discord[a-z]*\/\/[A-Za-z0-9_-]{20,})/i,
    `possible secret-like value found in ${file}`);
}

console.log(`project checks passed: ${jsFiles.length} JavaScript files`);
