// Usage: GH_TOKEN=... node scripts/stats.mjs [repos] [languages]
//   repos      refreshes "Currently working on" in README.md (public data only)
//   languages  redraws assets/languages-*.svg; needs a token that can read your private repos
// Never prints or writes private repo names: Action logs and this repo are public.
import { readFileSync, writeFileSync } from "node:fs";

const USER = "AJMC2002";
const DAYS = 90;
const TOP = 6;
const FEATURED = ["claude-desktop-nix", "chatgpt-nix", "hydra", "doom-engine"];
const token = process.env.GH_TOKEN;
if (!token) throw new Error("GH_TOKEN is not set");

const root = new URL("../", import.meta.url);
const file = (p) => new URL(p, root);

async function api(path, body) {
  const res = await fetch(`https://api.github.com/${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`GitHub API returned ${res.status}`);
  return res.json();
}

async function pool(items, size, fn) {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

async function updateRepos() {
  const all = await api(`users/${USER}/repos?type=owner&sort=pushed&per_page=100`);
  const latest = all
    .filter((r) => !r.fork && !r.archived && !r.private && r.name !== USER && !FEATURED.slice(2).includes(r.name))
    .filter((r) => r.description && Date.now() - Date.parse(r.pushed_at) < 180 * 864e5)
    .slice(0, 3);
  const lines = latest.map((r) => `- [**${r.name}**](${r.html_url})${r.description ? `: ${r.description}` : ""}`);
  const readme = readFileSync(file("README.md"), "utf8");
  const block = /(<!-- repos:start -->)[\s\S]*?(<!-- repos:end -->)/;
  if (!block.test(readme)) throw new Error("repos markers are missing from README.md");
  writeFileSync(file("README.md"), readme.replace(block, (_, a, b) => `${a}\n${lines.join("\n")}\n${b}`));
  console.log(`repos: listed ${latest.length}`);
}

const LANGS = {
  Rust: ["#dea584", "rs"], TypeScript: ["#3178c6", "ts", "tsx"], JavaScript: ["#f1e05a", "js", "mjs", "cjs", "jsx"],
  Elixir: ["#9b6bb0", "ex", "exs", "heex"], Nix: ["#7e7eff", "nix"], Python: ["#3572a5", "py"],
  "C++": ["#f34b7d", "cpp", "cc", "hpp", "cxx"], C: ["#888888", "c", "h"], Go: ["#00add8", "go"],
  SQL: ["#e38c00", "sql"], CSS: ["#663399", "css", "scss", "sass"], HTML: ["#e34c26", "html"], Shell: ["#89e051", "sh", "bash", "zsh", "fish"],
  Haskell: ["#5e5086", "hs"], Typst: ["#239dad", "typ"], Slint: ["#2379f4", "slint"], Lua: ["#5555cc", "lua"],
  Vue: ["#41b883", "vue"], GLSL: ["#5686a5", "glsl", "vert", "frag"],
  Dart: ["#00a5a0", "dart"], Ruby: ["#c0392b", "rb"], MATLAB: ["#e16737", "m"], TeX: ["#5f9a3a", "tex", "sty", "bib"],
  Java: ["#b07219", "java"], Kotlin: ["#a97bff", "kt", "kts"], Swift: ["#f05138", "swift"], "C#": ["#2f9e44", "cs"],
  PHP: ["#6f7cc0", "php"], Zig: ["#ec915c", "zig"], Svelte: ["#ff3e00", "svelte"], Astro: ["#ff5a03", "astro"],
  Scala: ["#c22d40", "scala"], R: ["#198ce7", "r"], Julia: ["#a270ba", "jl"], OCaml: ["#ef7a08", "ml", "mli"],
  "F#": ["#b845fc", "fs", "fsx"], Clojure: ["#db5855", "clj", "cljs"], Erlang: ["#b83998", "erl", "hrl"],
  Gleam: ["#d977c8", "gleam"], Terraform: ["#844fba", "tf"],
};
const byExt = Object.fromEntries(Object.entries(LANGS).flatMap(([l, [, ...e]]) => e.map((x) => [x, l])));
const IGNORE = /(^|\/)(node_modules|vendor|dist|build|generated)\/|\.min\.|\.generated\./;

async function countLanguages() {
  const since = new Date(Date.now() - DAYS * 864e5).toISOString();
  const { data, errors } = await api("graphql", {
    query: `{ user(login: "${USER}") {
      repositoriesContributedTo(first: 100, contributionTypes: [COMMIT, PULL_REQUEST]) { nodes { nameWithOwner isFork pushedAt } }
      repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: {field: PUSHED_AT, direction: DESC}) { nodes { nameWithOwner isFork pushedAt } }
    } }`,
  });
  if (errors) throw new Error("GraphQL query failed");
  const repos = [...new Set([...data.user.repositoriesContributedTo.nodes, ...data.user.repositories.nodes]
    .filter((r) => r && r.pushedAt >= since && r.nameWithOwner !== `${USER}/${USER}`).map((r) => r.nameWithOwner))];
  const commits = (await pool(repos, 6, async (repo) => {
    const found = [];
    for (let page = 1; page <= 5; page++) {
      const batch = await api(`repos/${repo}/commits?author=${USER}&since=${since}&per_page=100&page=${page}`);
      found.push(...batch.filter((c) => c.parents.length < 2).map((c) => `repos/${repo}/commits/${c.sha}`));
      if (batch.length < 100) break;
    }
    return found;
  })).flat();
  const totals = {};
  await pool(commits, 8, async (path) => {
    for (const f of (await api(path)).files ?? []) {
      const lang = byExt[f.filename.split(".").pop().toLowerCase()];
      if (lang && !IGNORE.test(f.filename)) totals[lang] = (totals[lang] ?? 0) + f.changes;
    }
  });
  console.log(`languages: read ${commits.length} commits`);
  return totals;
}

function draw(rows, dark) {
  const c = dark ? { text: "#e6edf3", dim: "#9198a1", track: "#2a313c" } : { text: "#1f2328", dim: "#59636e", track: "#e6eaef" };
  const h = 52 + rows.length * 28;
  const bars = rows.map(([lang, pct], i) => {
    const y = 48 + i * 28;
    return `<text x="0" y="${y + 11}" fill="${c.text}">${lang}</text>` +
      `<rect x="100" y="${y + 2}" width="300" height="10" rx="5" fill="${c.track}"/>` +
      `<rect x="100" y="${y + 2}" width="${Math.max(10, pct * 3).toFixed(1)}" height="10" rx="5" fill="${LANGS[lang][0]}"/>` +
      `<text x="460" y="${y + 11}" text-anchor="end" fill="${c.dim}">${pct < 1 ? "&lt;1" : Math.round(pct)}%</text>`;
  }).join("\n");
  const label = rows.map(([l, p]) => `${l} ${p < 1 ? "under 1" : Math.round(p)}%`).join(", ");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="${h}" viewBox="0 0 460 ${h}" role="img" aria-label="Languages, last ${DAYS} days: ${label}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif" font-size="14">
<text x="0" y="16" font-size="16" font-weight="600" fill="${c.text}">Languages, last ${DAYS} days</text>
<text x="0" y="34" font-size="12" fill="${c.dim}">Share of lines changed, public and private work</text>
${bars}
</svg>
`;
}

async function updateLanguages() {
  const totals = await countLanguages();
  const sum = Object.values(totals).reduce((a, b) => a + b, 0);
  if (!sum) return console.log("languages: nothing recent, keeping the old chart");
  const rows = Object.entries(totals).sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([l, n]) => [l, (n / sum) * 100]).filter(([, p]) => p >= 1);
  writeFileSync(file("assets/languages-light.svg"), draw(rows, false));
  writeFileSync(file("assets/languages-dark.svg"), draw(rows, true));
}

const jobs = { repos: updateRepos, languages: updateLanguages };
const wanted = process.argv.slice(2);
if (!wanted.length || wanted.some((w) => !jobs[w])) throw new Error("say what to update: repos, languages or both");
for (const w of wanted) await jobs[w]();
