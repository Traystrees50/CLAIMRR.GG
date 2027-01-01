import assert from "node:assert/strict";
import { PLATFORM_ADAPTERS } from "../lib/platform-adapters.js";

const expected = [
  "Stake.com", "Shuffle.com", "Rainbet.com", "Winna.com", "Thrill.com",
  "Qzino", "Gamba.com", "Razed.com", "Stake.us", "Shuffle.us",
  "Rainbet.us", "Degen", "Goated",
];

assert.equal(PLATFORM_ADAPTERS.length, 13);
assert.deepEqual(PLATFORM_ADAPTERS.map((adapter) => adapter.name), expected);
assert.equal(new Set(PLATFORM_ADAPTERS.map((adapter) => adapter.id)).size, 13);
for (const adapter of PLATFORM_ADAPTERS) {
  assert.match(adapter.url, /^https:\/\//);
  assert.ok(adapter.hours >= 1);
  assert.equal(adapter.type, "daily");
}

console.log("platform adapter checks passed: 13 unique adapters");
