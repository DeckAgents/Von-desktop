#!/usr/bin/env node
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const __dirname = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const INDEX_FILE = NodePath.resolve(__dirname, "../apps/server/src/skills/skills-index.json");

const TIER1_REPOS = new Set([
  "anthropics/skills",
  "vercel-labs/agent-skills",
  "obra/superpowers",
  "openai/skills",
]);

const TIER2_REPOS = new Set([
  "huggingface/skills",
  "supabase/agent-skills",
  "trailofbits/skills",
  "cloudflare/skills",
  "getsentry/skills",
  "expo/skills",
  "remotion-dev/skills",
  "better-auth/skills",
  "callstackincubator/agent-skills",
]);

const CATEGORY_QUOTAS = {
  software: 22,
  design: 14,
  token_saving: 12,
  security: 12,
  data_ai: 12,
  docs_writing: 10,
  law: 10,
  other: 8,
};

const EXCLUDED_NAMES = new Set([
  "templateskill",
  "academyguide",
  "diagnosingsuperpowers",
  "hatchpet",
  "a2acardlint",
]);

const normalizeName = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");

function scoreSkill(skill) {
  if (EXCLUDED_NAMES.has(normalizeName(skill.name))) return -1000;
  let score = TIER1_REPOS.has(skill.repo)
    ? 100
    : TIER2_REPOS.has(skill.repo)
      ? 70
      : skill.repo === "ComposioHQ/awesome-claude-skills"
        ? 40
        : 10;

  if (skill.featured) score += 15;
  const desc = skill.description ?? "";
  if (desc.length >= 50) score += 20;
  else if (desc.length < 20) score -= 50;
  if (skill.name.length <= 30) score += 5;
  if (skill.subPath && skill.subPath.split("/").length <= 3) score += 5;
  const descLower = desc.toLowerCase();
  if (descLower.includes("todo") || descLower.includes("placeholder")) score -= 40;
  return score;
}

async function main() {
  const all = JSON.parse(await NodeFSP.readFile(INDEX_FILE, "utf8"));
  const bestByName = new Map();
  for (const skill of all) {
    const key = normalizeName(skill.name);
    if (!key) continue;
    const score = scoreSkill(skill);
    const existing = bestByName.get(key);
    if (!existing || score > existing.score) bestByName.set(key, { skill, score });
  }

  const byCategory = new Map(Object.keys(CATEGORY_QUOTAS).map((cat) => [cat, []]));
  for (const entry of bestByName.values()) {
    byCategory.get(entry.skill.category)?.push(entry);
  }

  const selected = [];
  for (const [cat, quota] of Object.entries(CATEGORY_QUOTAS)) {
    const pool = (byCategory.get(cat) ?? []).sort(
      (a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name),
    );
    const repoCount = new Map();
    const picked = [];
    const overflow = [];
    for (const entry of pool) {
      if (picked.length >= quota) break;
      const maxPerRepo = TIER1_REPOS.has(entry.skill.repo) ? 8 : 4;
      const count = repoCount.get(entry.skill.repo) ?? 0;
      if (count >= maxPerRepo) {
        overflow.push(entry.skill);
        continue;
      }
      repoCount.set(entry.skill.repo, count + 1);
      picked.push(entry.skill);
    }
    if (picked.length < quota) {
      picked.push(...overflow.slice(0, quota - picked.length));
    }
    selected.push(...picked);
  }

  await NodeFSP.writeFile(INDEX_FILE, `${JSON.stringify(selected, null, 2)}\n`, "utf8");
  console.log(`Curated ${selected.length} skills into ${INDEX_FILE}`);
  for (const cat of Object.keys(CATEGORY_QUOTAS)) {
    const items = selected.filter((s) => s.category === cat);
    console.log(`\n${cat} (${items.length}):`);
    items.forEach((s, i) => {
      console.log(`  ${i + 1}. ${s.name} (${s.repo}) — ${s.description.slice(0, 85)}`);
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
