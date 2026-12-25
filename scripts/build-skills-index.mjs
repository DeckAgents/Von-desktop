#!/usr/bin/env node
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const __dirname = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const OUT_FILE = NodePath.resolve(__dirname, "../apps/server/src/skills/skills-index.json");

const REPOS = [
  { owner: "anthropics", repo: "skills", author: "Anthropic", featured: true },
  { owner: "vercel-labs", repo: "agent-skills", author: "Vercel", featured: true },
  { owner: "obra", repo: "superpowers", author: "Obra", featured: true },
  { owner: "openai", repo: "skills", author: "OpenAI", featured: true },
  { owner: "ComposioHQ", repo: "awesome-claude-skills", author: "Composio", featured: true },
  { owner: "sickn33", repo: "antigravity-awesome-skills", author: "Community", featured: false },
  { owner: "huggingface", repo: "skills", author: "Hugging Face", featured: true },
  { owner: "supabase", repo: "agent-skills", author: "Supabase", featured: true },
  { owner: "expo", repo: "skills", author: "Expo", featured: false },
  { owner: "remotion-dev", repo: "skills", author: "Remotion", featured: false },
  { owner: "better-auth", repo: "skills", author: "Better Auth", featured: false },
  { owner: "trailofbits", repo: "skills", author: "Trail of Bits", featured: true },
  { owner: "getsentry", repo: "skills", author: "Sentry", featured: false },
  { owner: "cloudflare", repo: "skills", author: "Cloudflare", featured: false },
  { owner: "callstackincubator", repo: "agent-skills", author: "Callstack", featured: false },
];

const CATEGORY_RULES = [
  [
    "token_saving",
    [
      "token-saving",
      "token saving",
      "token efficiency",
      "context window",
      "context compression",
      "compaction",
      "memory management",
      "cost optimization",
      "prompt caching",
      "subagent-driven",
      "parallel-agents",
      "vercel-optimize",
    ],
  ],
  [
    "security",
    [
      "security",
      "vulnerability",
      "pentest",
      "cve",
      "semgrep",
      "fuzz",
      "threat model",
      "oauth",
      "better-auth",
      "trailofbits",
      "exploit",
      "hardening",
      "burpsuite",
      "taint",
      "auditor",
    ],
  ],
  [
    "law",
    [
      "legal",
      "law",
      "contract",
      "gdpr",
      "hipaa",
      "soc2",
      "privacy",
      "invoice",
      "tax",
      "accounting",
      "billing",
      "patent",
      "compliance",
    ],
  ],
  [
    "design",
    [
      "design",
      "ui",
      "ux",
      "css",
      "tailwind",
      "figma",
      "canvas",
      "algorithmic-art",
      "brand",
      "theme",
      "animation",
      "remotion",
      "video",
      "svg",
      "frontend-design",
      "typography",
      "web-design",
    ],
  ],
  [
    "docs_writing",
    [
      "docx",
      "pdf",
      "pptx",
      "xlsx",
      "markdown",
      "readme",
      "changelog",
      "writing",
      "copywriting",
      "coauthoring",
      "internal-comms",
      "documentation",
      "agents-md",
      "prose",
      "spreadsheet",
      "presentation",
    ],
  ],
  [
    "data_ai",
    [
      "sql",
      "postgres",
      "supabase",
      "llm",
      "trl",
      "eval",
      "rag",
      "embedding",
      "pytorch",
      "huggingface",
      "dataset",
      "analytics",
      "scraping",
      "apify",
      "machine learning",
      "trackio",
    ],
  ],
  [
    "software",
    [
      "code",
      "git",
      "commit",
      "test-driven",
      "tdd",
      "debug",
      "react",
      "nextjs",
      "next.js",
      "python",
      "rust",
      "typescript",
      "api",
      "docker",
      "deploy",
      "mcp",
      "cli",
      "refactor",
      "expo",
      "cloudflare",
      "sentry",
      "linear",
      "vercel",
      "workers",
      "wrangler",
      "devcontainer",
    ],
  ],
].map(([category, keywords]) => ({
  category,
  patterns: keywords.map(
    (kw) =>
      new RegExp(`(^|[^a-z0-9])${kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i"),
  ),
}));

function classifySkill(name, description, subPath) {
  const haystack = `${name} ${description} ${subPath}`.toLowerCase();
  return (
    CATEGORY_RULES.find((rule) => rule.patterns.some((re) => re.test(haystack)))?.category ??
    "other"
  );
}

function parseFrontmatter(raw, fallbackName) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!match) return { name: fallbackName, description: "" };
  const fm = match[1];
  const name = /^name:\s*["']?(.+?)["']?\s*$/m.exec(fm)?.[1].trim() || fallbackName;
  let description = /^description:\s*["']?(.+?)["']?\s*$/m.exec(fm)?.[1].trim() ?? "";
  if (description === "|" || description === ">") {
    const blockMatch = /^description:\s*[|>]\s*\r?\n((?:\s+.+\r?\n?)+)/m.exec(fm);
    description = blockMatch ? blockMatch[1].replace(/\s+/g, " ").trim() : "";
  }
  return { name, description };
}

async function fetchUrl(url, includeAuth = false) {
  const headers = { "User-Agent": "deck-code-skills-indexer" };
  if (includeAuth && process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}

async function crawlRepo({ owner, repo, author, featured }) {
  const repoFull = `${owner}/${repo}`;
  let branch = "main";
  let treeData;
  try {
    const repoInfo = await (
      await fetchUrl(`https://api.github.com/repos/${repoFull}`, true)
    ).json();
    branch = repoInfo.default_branch || "main";
    treeData = await (
      await fetchUrl(
        `https://api.github.com/repos/${repoFull}/git/trees/${branch}?recursive=1`,
        true,
      )
    ).json();
  } catch (err) {
    console.warn(`[skip] ${repoFull}: ${err.message}`);
    return [];
  }

  const tree = treeData.tree || [];
  const scriptRoots = new Set();
  for (const item of tree) {
    const marker = item.path.indexOf("/scripts/");
    if (item.path.startsWith("scripts/")) scriptRoots.add("scripts/");
    else if (marker !== -1) scriptRoots.add(item.path.slice(0, marker + "/scripts/".length));
  }
  const skillFiles = tree.filter(
    (item) => item.type === "blob" && /(^|\/)SKILL\.md$/i.test(item.path),
  );
  console.log(`[found] ${repoFull} (${branch}): ${skillFiles.length} skills`);

  const results = [];
  const BATCH_SIZE = 60;
  for (let i = 0; i < skillFiles.length; i += BATCH_SIZE) {
    if (i > 0 && i % 1200 === 0) {
      console.log(`  ... ${repoFull}: ${i}/${skillFiles.length}`);
    }
    const batchResults = await Promise.all(
      skillFiles.slice(i, i + BATCH_SIZE).map(async (file) => {
        const subPath = file.path.replace(/(^|\/)SKILL\.md$/i, "");
        const fallbackName = subPath.split("/").filter(Boolean).pop() || repo;
        const rawSkillUrl = `https://raw.githubusercontent.com/${repoFull}/${branch}/${file.path}`;
        const sourceUrl = subPath
          ? `https://github.com/${repoFull}/tree/${branch}/${subPath}`
          : `https://github.com/${repoFull}/blob/${branch}/${file.path}`;
        try {
          const raw = await (await fetchUrl(rawSkillUrl)).text();
          const { name, description } = parseFrontmatter(raw, fallbackName);
          const category = classifySkill(name, description, subPath);
          return {
            id: `${repoFull}:${subPath || "root"}`.toLowerCase(),
            name,
            description: description.slice(0, 260),
            category,
            author,
            repo: repoFull,
            subPath,
            sourceUrl,
            rawSkillUrl,
            tags: [category, author.toLowerCase()],
            featured,
            hasScripts: scriptRoots.has(subPath ? `${subPath}/scripts/` : "scripts/"),
          };
        } catch {
          return null;
        }
      }),
    );
    results.push(...batchResults.filter(Boolean));
  }
  return results;
}

async function main() {
  const seenIds = new Set();
  const allSkills = [];
  for (const repoSpec of REPOS) {
    for (const item of await crawlRepo(repoSpec)) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      allSkills.push(item);
    }
  }
  await NodeFSP.mkdir(NodePath.dirname(OUT_FILE), { recursive: true });
  await NodeFSP.writeFile(OUT_FILE, `${JSON.stringify(allSkills, null, 2)}\n`, "utf8");
  console.log(`Wrote ${allSkills.length} skills to ${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
