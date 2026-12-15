#!/usr/bin/env bun

// packages/generator/src/cli.ts
import { spawn } from "node:child_process";
import { existsSync as existsSync2, mkdtempSync, statSync, writeFileSync as writeFileSync2 } from "node:fs";
import { tmpdir } from "node:os";
import { join as join2 } from "node:path";
import { parseArgs } from "node:util";

// packages/generator/src/generate.ts
import { execFileSync } from "node:child_process";
import { basename, resolve } from "node:path";

// packages/core/src/classify.ts
var IGNORED_DIRS = /* @__PURE__ */ new Set(["vendor", "node_modules", "dist", "build", ".git"]);
var LOCKFILES = /* @__PURE__ */ new Set([
  "go.sum",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "cargo.lock",
  "composer.lock",
  "gemfile.lock",
  "poetry.lock",
  "bun.lockb"
]);
var TEST_DIRS = /* @__PURE__ */ new Set(["test", "tests", "__tests__"]);
var INFRA_DIRS = /* @__PURE__ */ new Set(["k8s", "helm", "deploy"]);
var DOC_EXT = /* @__PURE__ */ new Set(["md", "mdx", "rst", "txt"]);
var CONFIG_EXT = /* @__PURE__ */ new Set(["yaml", "yml", "json", "toml", "ini"]);
var GENERATED_DIRS = /* @__PURE__ */ new Set(["generated", "__generated__", "__snapshots__"]);
var GENERATED = [
  /\.pb(\.gw)?\.(go|cc|h|ts|js)$/,
  /_pb2(_grpc)?\.pyi?$/,
  /_grpc\.pb\.go$/,
  /_gen\.go$/,
  /\.gen\.(go|ts|tsx|js)$/,
  /_generated\.(go|ts|js)$/,
  /^zz_generated/,
  /^wire_gen\.go$/,
  /\.generated\.[^.]+$/,
  /\.g\.(dart|cs)$/,
  /\.freezed\.dart$/,
  /\.designer\.cs$/,
  /^mock_.*\.go$/,
  /_mock\.go$/,
  /\.sql\.go$/,
  /\.snap$/
];
var LANGUAGES = {
  go: "Go",
  ts: "TypeScript",
  tsx: "TypeScript",
  js: "JavaScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  py: "Python",
  rs: "Rust",
  java: "Java",
  kt: "Kotlin",
  rb: "Ruby",
  php: "PHP",
  c: "C",
  h: "C",
  cpp: "C++",
  cc: "C++",
  hpp: "C++",
  cs: "C#",
  swift: "Swift",
  scala: "Scala",
  dart: "Dart",
  lua: "Lua",
  sh: "Shell",
  vue: "Vue",
  svelte: "Svelte",
  ex: "Elixir",
  exs: "Elixir",
  html: "HTML",
  css: "CSS",
  scss: "CSS"
};
function ext(base) {
  const i = base.lastIndexOf(".");
  return i <= 0 ? "" : base.slice(i + 1).toLowerCase();
}
var globCache = /* @__PURE__ */ new Map();
function globToRegExp(glob) {
  let re = globCache.get(glob);
  if (!re) {
    const src = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/?/g, "\0").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
    re = new RegExp(`^${src}$`);
    globCache.set(glob, re);
  }
  return re;
}
function classify(path, overrides = []) {
  for (const o of overrides) if (globToRegExp(o.pattern).test(path)) return o.group;
  const segs = path.split("/");
  const base = segs[segs.length - 1];
  const lower = base.toLowerCase();
  const dirs = segs.slice(0, -1).map((s) => s.toLowerCase());
  const e = ext(base);
  if (dirs.some((d) => IGNORED_DIRS.has(d))) return "ignore";
  if (LOCKFILES.has(lower)) return "ignore";
  if (/\.min\.(js|css)$/.test(lower)) return "ignore";
  if (GENERATED.some((re) => re.test(lower)) || dirs.some((d) => GENERATED_DIRS.has(d))) return "generated";
  if (/_test\.go$/.test(lower) || /\.(test|spec)\.[^.]+$/.test(lower)) return "test";
  if (/^test_.*\.py$|_test\.py$/.test(lower)) return "test";
  if (dirs.some((d) => TEST_DIRS.has(d))) return "test";
  if (lower.startsWith("dockerfile") || lower.endsWith(".dockerfile") || lower.startsWith("docker-compose")) return "infra";
  if (base === "Makefile" || base === "Jenkinsfile" || e === "tf") return "infra";
  if (path.startsWith(".github/workflows/")) return "infra";
  if (dirs.some((d) => INFRA_DIRS.has(d))) return "infra";
  if (e === "proto" || e === "graphql" || e === "gql") return "interface";
  if (/^openapi.*\.(ya?ml|json)$/.test(lower)) return "interface";
  if (e === "sql" || dirs.includes("migrations")) return "data";
  if (DOC_EXT.has(e) || dirs.includes("docs") || lower.startsWith("license")) return "docs";
  if (CONFIG_EXT.has(e) || base.startsWith(".")) return "config";
  if (LANGUAGES[e]) return "code";
  return "other";
}
function testedSourceCandidates(path) {
  const slash = path.lastIndexOf("/");
  const dir = path.slice(0, slash + 1);
  const base = path.slice(slash + 1);
  let stem;
  let exts;
  let m;
  if (m = base.match(/^(.*)_test\.(go|py)$/)) [stem, exts] = [m[1], [m[2]]];
  else if (m = base.match(/^test_(.*)\.py$/)) [stem, exts] = [m[1], ["py"]];
  else if (m = base.match(/^(.*)\.(?:test|spec)\.([^.]+)$/)) [stem, exts] = [m[1], [.../* @__PURE__ */ new Set([m[2], "ts", "tsx", "js", "jsx", "vue", "svelte"])]];
  else return [];
  const out = [];
  for (let depth = 0; stem && depth < 5; depth++) {
    for (const x of exts) out.push(`${dir}${stem}.${x}`);
    const cut = Math.max(stem.lastIndexOf("_"), stem.lastIndexOf("-"), stem.lastIndexOf("."));
    stem = cut > 0 ? stem.slice(0, cut) : "";
  }
  return out;
}

// packages/core/src/flavor.ts
function isTownHall(path) {
  return /^readme(\.[a-z]+)?$/i.test(path);
}

// packages/core/src/rules.default.ts
var defaultRules = {
  tierThresholds: [30, 150, 400, 1e3, 3e3],
  hysteresis: 0.8,
  constructionCommits: 3,
  constructionWindowDays: 30,
  abandonedDays: 730,
  giantCommitFiles: 500,
  maxTripsPerCommit: 3,
  // 6x6 blocks with 3-lot segments left gin using 16% of its land; 4x4 with 2 is the measured fix.
  blockLots: 4,
  segmentLots: 2,
  civicLots: true,
  townSquare: true,
  // 0.8 is 12 of the 15 lots of a block; 40 buildings is three blocks nearly full
  publicSpaceShare: 0.8,
  squareBuildings: 40,
  // the share of urban land UN-Habitat recommends for open public space
  openSpaceShare: 0.15,
  pairByName: true,
  publicFiles: 100,
  snapshotEvery: 500,
  overrides: []
};

// packages/core/src/tiers.ts
function rawTier(lines, thresholds = defaultRules.tierThresholds) {
  let t = 1;
  for (const bound of thresholds) {
    if (lines >= bound) t++;
    else break;
  }
  return t;
}
function tierFor(lines, prevTier, rules = defaultRules) {
  const raw = rawTier(lines, rules.tierThresholds);
  if (raw >= prevTier) return raw;
  let t = prevTier;
  while (t > 1 && lines < rules.hysteresis * rules.tierThresholds[t - 2]) t--;
  return t;
}
var CODE_FLOORS = [
  [1, 1, Infinity],
  [2, 2, Infinity],
  [3, 4, 125],
  [3, 5, 200],
  [6, 11, 335],
  [12, 20, 1e3]
];
function floorsFor(group, tier, lines, thresholds = defaultRules.tierThresholds) {
  if (group !== "code") return 1;
  const [min, max, per] = CODE_FLOORS[tier - 1];
  const lower = tier === 1 ? 0 : thresholds[tier - 2];
  const extra = Number.isFinite(per) ? Math.floor(Math.max(0, lines - lower) / per) : 0;
  return Math.min(max, min + extra);
}

// packages/core/src/layout.ts
var spiralCache = [[0, 0]];
var sx = 0;
var sz = 0;
var sdx = 1;
var sdz = 0;
var sSeg = 1;
var sPassed = 0;
var sTurns = 0;
function spiral(i) {
  while (spiralCache.length <= i) {
    sx += sdx;
    sz += sdz;
    sPassed++;
    spiralCache.push([sx, sz]);
    if (sPassed === sSeg) {
      sPassed = 0;
      [sdx, sdz] = [-sdz, sdx];
      sTurns++;
      if (sTurns % 2 === 0) sSeg++;
    }
  }
  return spiralCache[i];
}
var lotKey = (l) => `${l.bx},${l.bz},${l.x},${l.z}`;
var SLOTS = { test: [1, 2, 3], docs: [4, 5] };
var SLOT_COUNT = 6;
var emptyLot = (main2) => {
  const slots = new Array(SLOT_COUNT).fill(-1);
  slots[0] = main2;
  return slots;
};
function createLayout() {
  const state = { districts: [], byName: {}, usedBlocks: {}, lots: {}, maxRing: 0 };
  ensureDistrict(state, "");
  return state;
}
function placeOf(path) {
  const segs = path.split("/");
  if (segs.length === 1) return { district: "", run: "" };
  return { district: segs[0], run: segs.length >= 3 ? segs[1] : "" };
}
function claimBlock(state, d, bx, bz) {
  state.usedBlocks[`${bx},${bz}`] = d;
  state.districts[d].blocks.push([bx, bz]);
  state.maxRing = Math.max(state.maxRing, Math.abs(bx), Math.abs(bz));
}
function ensureDistrict(state, name) {
  const existing = state.byName[name];
  if (existing !== void 0) return existing;
  const d = state.districts.length;
  state.districts.push({ name, blocks: [], runs: {}, nextSeg: 0 });
  state.byName[name] = d;
  for (let i = 0; ; i++) {
    const [bx, bz] = spiral(i);
    if (state.usedBlocks[`${bx},${bz}`] === void 0) {
      claimBlock(state, d, bx, bz);
      break;
    }
  }
  return d;
}
function growDistrict(state, d) {
  const blocks = state.districts[d].blocks;
  const cx = blocks.reduce((s, b) => s + b[0], 0) / blocks.length;
  const cz = blocks.reduce((s, b) => s + b[1], 0) / blocks.length;
  const side = 2 * (state.maxRing + 1) + 1;
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < side * side; i++) {
    const [bx2, bz2] = spiral(i);
    if (state.usedBlocks[`${bx2},${bz2}`] !== void 0) continue;
    const dist = (bx2 - cx) ** 2 + (bz2 - cz) ** 2;
    if (dist < bestDist - 1e-9) {
      bestDist = dist;
      best = i;
    }
  }
  const [bx, bz] = spiral(best);
  claimBlock(state, d, bx, bz);
}
function segmentLot(state, rules, d, seg, k) {
  const perRow = rules.blockLots / rules.segmentLots;
  const perBlock = perRow * rules.blockLots;
  const [bx, bz] = state.districts[d].blocks[Math.floor(seg / perBlock)];
  const inBlock = seg % perBlock;
  return { district: d, bx, bz, x: inBlock % perRow * rules.segmentLots + k, z: Math.floor(inBlock / perRow) };
}
function allocLot(state, rules, path, file) {
  const place = placeOf(path);
  const d = ensureDistrict(state, place.district);
  const district = state.districts[d];
  const run = district.runs[place.run] ??= [];
  const perBlock = rules.blockLots / rules.segmentLots * rules.blockLots;
  const take = (seg) => {
    for (let k = 0; k < rules.segmentLots; k++) {
      const lot = segmentLot(state, rules, d, seg, k);
      if (isCivic(rules, lot) || isSquare(rules, lot)) continue;
      if (publicSquare(rules, Math.floor(seg / perBlock)) > 0 && isMiddle(rules, lot)) continue;
      const key = lotKey(lot);
      if (!state.lots[key]) {
        state.lots[key] = emptyLot(file);
        return lot;
      }
    }
    return null;
  };
  const full = district.full ??= {};
  for (let i = full[place.run] ?? 0; i < run.length; i++) {
    const lot = take(run[i]);
    if (lot) {
      full[place.run] = i;
      return lot;
    }
  }
  full[place.run] = run.length;
  for (; ; ) {
    const seg = district.nextSeg++;
    if (Math.floor(seg / perBlock) >= district.blocks.length) growDistrict(state, d);
    run.push(seg);
    const lot = take(seg);
    if (lot) return lot;
  }
}
function isMiddle(rules, lot) {
  const lo = rules.blockLots / 2 - 1;
  return lot.x >= lo && lot.x <= lo + 1 && lot.z >= lo && lot.z <= lo + 1;
}
function isSquare(rules, lot) {
  return rules.townSquare && lot.bx === 0 && lot.bz === 0 && isMiddle(rules, lot);
}
function publicSquare(rules, blockIndex) {
  if (rules.publicFiles <= 0) return 0;
  const lots = rules.blockLots * rules.blockLots;
  const k = Math.ceil(blockIndex * lots / rules.publicFiles);
  return k > 0 && Math.floor(k * rules.publicFiles / lots) === blockIndex ? k : 0;
}
function allocTownHall(state, rules, file) {
  if (!rules.townSquare) return null;
  const lo = rules.blockLots / 2 - 1;
  const lot = { district: 0, bx: 0, bz: 0, x: lo, z: lo };
  const key = lotKey(lot);
  if (state.lots[key]) return null;
  state.lots[key] = emptyLot(file);
  return lot;
}
function isCivic(rules, lot) {
  return rules.civicLots && lot.x === rules.blockLots - 1 && lot.z === rules.blockLots - 1;
}
function allocCivicLot(state, rules, file) {
  const corner = rules.blockLots - 1;
  for (let i = 0; ; i++) {
    const [bx, bz] = spiral(i);
    const lot = { district: 0, bx, bz, x: corner, z: corner };
    const key = lotKey(lot);
    if (!state.lots[key]) {
      state.lots[key] = emptyLot(file);
      return lot;
    }
  }
}
function attachAnnex(state, lot, file, kind) {
  const slots = state.lots[lotKey(lot)];
  if (!slots) return 0;
  for (const i of SLOTS[kind]) {
    if (slots[i] === -1) {
      slots[i] = file;
      return i;
    }
  }
  return 0;
}
function replaceOccupant(state, lot, from, to) {
  const slots = state.lots[lotKey(lot)];
  if (!slots) return;
  const i = slots.indexOf(from);
  if (i >= 0) slots[i] = to;
}
function releaseLot(state, lot, file) {
  const key = lotKey(lot);
  const slots = state.lots[key];
  if (!slots) return;
  const i = slots.indexOf(file);
  if (i >= 0) slots[i] = -1;
  if (slots.every((f) => f === -1)) {
    delete state.lots[key];
    const district = state.districts[lot.district];
    if (district) district.full = {};
  }
}

// packages/core/src/host.ts
var NOISE = /* @__PURE__ */ new Set([
  "test",
  "tests",
  "spec",
  "specs",
  "it",
  "e2e",
  "integration",
  "unit",
  "bench",
  "benchmark",
  "mock",
  "mocks",
  "fake",
  "stub",
  "fixture",
  "fixtures",
  "helper",
  "helpers",
  "util",
  "utils",
  "common",
  "shared",
  "base",
  "main",
  "index",
  "mod",
  "lib",
  "src",
  "pkg",
  "internal",
  "cmd",
  "app",
  "core",
  "doc",
  "docs",
  "readme",
  "guide",
  "notes",
  "note",
  "overview",
  "draft",
  "design",
  "proposal",
  "review",
  "plan",
  "contract",
  "adr",
  "rfc",
  "api",
  "impl",
  "type",
  "types",
  "model",
  "models",
  "diagram",
  "diagrams",
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "of",
  "to",
  "in",
  "on",
  "by",
  "an",
  "is",
  "vs",
  "new",
  "old"
]);
function words(name) {
  const out = [];
  for (const raw of name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 2 || /^\d+$/.test(raw) || /^v\d+$/.test(raw) || NOISE.has(raw)) continue;
    const word = raw.length > 3 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw;
    if (!NOISE.has(word) && !out.includes(word)) out.push(word);
  }
  return out;
}
function nameWords(path) {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.indexOf(".", 1);
  return words(dot < 0 ? base : base.slice(0, dot));
}
function folderWords(path) {
  const segs = path.split("/");
  return segs.length < 2 ? [] : words(segs[segs.length - 2]);
}
var NameIndex = class {
  byWord = /* @__PURE__ */ new Map();
  wordsOf = /* @__PURE__ */ new Map();
  constructor(paths, isSource) {
    paths.forEach((p, i) => {
      if (!isSource(i)) return;
      const w = nameWords(p);
      if (w.length === 0) return;
      this.wordsOf.set(i, w);
      for (const word of w) {
        let list = this.byWord.get(word);
        if (!list) this.byWord.set(word, list = []);
        list.push(i);
      }
    });
  }
  /**
   * Source files a name with these words is about, best first: most shared words, then the
   * file with the fewest words of its own left over, then the earlier path.
   */
  match(query) {
    if (query.length === 0) return [];
    const shared = /* @__PURE__ */ new Map();
    for (const word of query) {
      for (const i of this.byWord.get(word) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
    }
    const hits = [];
    for (const [i, n] of shared) {
      const own = this.wordsOf.get(i).length;
      if (n >= 2 || own === 1 && query.length === 1) hits.push([i, n, own - n]);
    }
    return hits.sort((a, b) => b[1] - a[1] || a[2] - b[2] || a[0] - b[0]).map((h) => h[0]);
  }
  /**
   * Source files sharing at least one word, nearest first. A rare word counts for more than
   * a common one: in a payments codebase "merchant" says little and "blacklist" a lot.
   */
  near(query, limit = 24) {
    const score = /* @__PURE__ */ new Map();
    for (const word of query) {
      const list = this.byWord.get(word);
      if (!list) continue;
      for (const i of list) score.set(i, (score.get(i) ?? 0) + 1 / list.length);
    }
    return [...score.entries()].sort((a, b) => b[1] - a[1] || this.wordsOf.get(a[0]).length - this.wordsOf.get(b[0]).length || a[0] - b[0]).slice(0, limit).map((e) => e[0]);
  }
};

// packages/core/src/sim.ts
var DAY = 86400;
function heapPush(h, item) {
  h.push(item);
  let i = h.length - 1;
  while (i > 0) {
    const p = i - 1 >> 1;
    if (h[p][0] <= h[i][0]) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}
function heapPop(h) {
  const top = h[0];
  const last = h.pop();
  if (h.length > 0) {
    h[0] = last;
    let i = 0;
    for (; ; ) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (r < h.length && h[r][0] < h[m][0]) m = r;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]];
      i = m;
    }
  }
  return top;
}
var Sim = class {
  city;
  rules;
  s;
  snaps = [];
  pathIndex = /* @__PURE__ */ new Map();
  generated;
  tags;
  /** source files by the words in their names, for pairing tests and docs with them */
  names;
  constructor(city, rules = {}) {
    this.city = city;
    this.rules = { ...defaultRules, ...rules };
    city.paths.forEach((p, i) => this.pathIndex.set(p, i));
    this.generated = new Set(city.generated ?? []);
    this.tags = [...city.tags].sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
    this.names = new NameIndex(city.paths, (i) => this.groupOf(i) === "code");
    this.s = {
      cursor: 0,
      now: 0,
      tagCursor: 0,
      demolished: 0,
      buildings: /* @__PURE__ */ new Map(),
      layout: createLayout(),
      heap: []
    };
    this.snaps[0] = structuredClone(this.s);
  }
  /** number of commits applied so far */
  get cursor() {
    return this.s.cursor;
  }
  get length() {
    return this.city.commits.length;
  }
  /** time of the last applied commit */
  get now() {
    return this.s.now;
  }
  get demolished() {
    return this.s.demolished;
  }
  get buildings() {
    return this.s.buildings;
  }
  get districts() {
    return this.s.layout.districts;
  }
  /** Apply the next commit and return the resulting ops. Empty once the history is exhausted. */
  step() {
    const s = this.s;
    if (s.cursor >= this.city.commits.length) return [];
    const [time, author, , changes] = this.city.commits[s.cursor];
    const ops = [];
    this.expire(time, ops);
    while (s.tagCursor < this.tags.length && this.tags[s.tagCursor][0] <= time) {
      ops.push({ t: "landmark", tag: this.tags[s.tagCursor][1] });
      s.tagCursor++;
    }
    const giant = changes.length > this.rules.giantCommitFiles;
    const touched = /* @__PURE__ */ new Map();
    for (const ch of changes) this.apply(ch, time, author, giant, ops, touched);
    const bot = this.city.authors[author]?.includes("[bot]") ?? false;
    if (!giant && !bot && !this.city.preview && touched.size >= 2) this.vehicles(author, touched, ops);
    s.cursor++;
    s.now = time;
    if (s.cursor % this.rules.snapshotEvery === 0) {
      const k = s.cursor / this.rules.snapshotEvery;
      if (!this.snaps[k]) this.snaps[k] = structuredClone(s);
    }
    return ops;
  }
  /** Jump so that exactly `commitIndex` commits are applied. Going back restores the nearest snapshot. */
  seek(commitIndex) {
    const target = Math.max(0, Math.min(this.length, Math.floor(commitIndex)));
    if (target < this.s.cursor) {
      const k = Math.floor(target / this.rules.snapshotEvery);
      this.s = structuredClone(this.snaps[k]);
    }
    while (this.s.cursor < target) this.step();
  }
  computeStatus(b, now) {
    const r = this.rules;
    if (now - b.last >= r.abandonedDays * DAY) return "abandoned";
    if (b.touches.length >= r.constructionCommits && now - b.touches[0] <= r.constructionWindowDays * DAY) {
      return "construction";
    }
    return "normal";
  }
  /** The group of a path. What the generator flagged as machine-written wins over the name-based guess. */
  groupOf(p) {
    const group = classify(this.city.paths[p], this.rules.overrides);
    return group !== "ignore" && this.generated.has(p) ? "generated" : group;
  }
  /** Root-level files that are not code are public buildings, one per superblock. */
  isCivic(path, group) {
    return this.rules.civicLots && !path.includes("/") && group !== "code" && group !== "test";
  }
  schedule(b) {
    const r = this.rules;
    if (b.touches.length >= r.constructionCommits) {
      heapPush(this.s.heap, [b.touches[0] + r.constructionWindowDays * DAY + 1, b.path]);
    }
    heapPush(this.s.heap, [b.last + r.abandonedDays * DAY, b.path]);
  }
  /** Statuses also change when nothing happens: construction ends, buildings fall into disuse. */
  expire(now, ops) {
    const { heap, buildings } = this.s;
    while (heap.length > 0 && heap[0][0] <= now) {
      const [, file] = heapPop(heap);
      const b = buildings.get(file);
      if (!b) continue;
      this.refreshStatus(b, now, ops);
    }
  }
  refreshStatus(b, now, ops) {
    const st = this.computeStatus(b, now);
    if (st !== b.status) {
      b.status = st;
      ops.push({ t: "status", file: b.path, status: st });
    }
  }
  touch(b, time, giant) {
    b.last = time;
    if (!giant) {
      b.touches.push(time);
      if (b.touches.length > this.rules.constructionCommits) b.touches.shift();
    }
    this.schedule(b);
  }
  apply(ch, time, author, giant, ops, touched) {
    const [p, kind, added, deleted, np] = ch;
    let b;
    if (kind === "D") {
      this.demolish(p, ops);
      return;
    }
    if (kind === "R" && np !== void 0) {
      b = this.rename(p, np, added - deleted, time, author, giant, ops);
    } else {
      b = this.s.buildings.get(p);
      if (b) this.grow(b, added - deleted, time, author, giant, ops);
      else b = this.create(p, Math.max(0, added - deleted), time, author, giant, ops);
    }
    if (!b) return;
    const seen = touched.get(b.lot.district);
    if (!seen) touched.set(b.lot.district, { files: 1, lots: [b.lot] });
    else {
      seen.files++;
      const key = lotKey(b.lot);
      if (seen.lots.length < this.rules.maxTripsPerCommit && !seen.lots.some((l) => lotKey(l) === key)) seen.lots.push(b.lot);
    }
  }
  create(p, lines, time, author, giant, ops) {
    const path = this.city.paths[p];
    const group = this.groupOf(p);
    if (group === "ignore") return null;
    let lot = null;
    let slot = 0;
    let street = path;
    if (group === "test" || group === "docs" && !isTownHall(path) && !this.isCivic(path, group)) {
      const hosts = this.hosts(path, group);
      for (const host of hosts) {
        slot = attachAnnex(this.s.layout, host.lot, p, group);
        if (slot > 0) {
          lot = host.lot;
          break;
        }
      }
      if (!lot && this.rules.pairByName && this.isSatellite(path)) {
        const neighbour = hosts.find((b2) => b2.group === "code") ?? this.neighbour(path);
        if (neighbour) street = this.city.paths[neighbour.path];
      }
    }
    const annex = slot > 0;
    if (!lot && isTownHall(path)) lot = allocTownHall(this.s.layout, this.rules, p);
    if (!lot && this.isCivic(path, group)) lot = allocCivicLot(this.s.layout, this.rules, p);
    lot ??= allocLot(this.s.layout, this.rules, street, p);
    const tier = tierFor(lines, 1, this.rules);
    const floors = floorsFor(group, tier, lines, this.rules.tierThresholds);
    const b = {
      path: p,
      group,
      lot,
      annex,
      slot,
      lines,
      tier,
      floors,
      floorAuthors: group === "code" ? new Array(floors).fill(author) : [],
      status: "normal",
      touches: [],
      last: time
    };
    this.s.buildings.set(p, b);
    this.touch(b, time, giant);
    ops.push({ t: "build", file: p, lot, annex, group, tier, floors, by: author });
    return b;
  }
  /**
   * Buildings a test or a doc may be put with, most likely first. A test tries the source
   * next to it in its own directory before anything else; after that, names decide.
   */
  hosts(path, group) {
    const out = [];
    const add = (index, sourceOnly) => {
      const b = this.s.buildings.get(index ?? -1);
      if (b && !b.annex && (!sourceOnly || b.group === "code") && !out.includes(b)) out.push(b);
    };
    if (group === "test") for (const cand of testedSourceCandidates(path)) add(this.pathIndex.get(cand), false);
    if (!this.rules.pairByName) return out.slice(0, 1);
    let found = this.names.match(nameWords(path));
    if (found.length === 0) found = this.names.match(folderWords(path));
    for (const i of found.slice(0, 12)) add(i, true);
    return out;
  }
  /** True when no source file stands in the district the path belongs to: `docs/`, `tests/`. */
  isSatellite(path) {
    const d = this.s.layout.byName[placeOf(path).district];
    if (d === void 0) return true;
    for (const b of this.s.buildings.values()) {
      if (b.group === "code" && !b.annex && b.lot.district === d) return false;
    }
    return true;
  }
  /** The standing source file nearest in name, by one shared word or more. */
  neighbour(path) {
    let found = this.names.near(nameWords(path));
    if (found.length === 0) found = this.names.near(folderWords(path));
    for (const i of found) {
      const b = this.s.buildings.get(i);
      if (b && !b.annex && b.group === "code") return b;
    }
    return void 0;
  }
  grow(b, delta, time, author, giant, ops) {
    b.lines = Math.max(0, b.lines + delta);
    const tier = tierFor(b.lines, b.tier, this.rules);
    if (tier !== b.tier) {
      b.tier = tier;
      ops.push({ t: "tier", file: b.path, tier });
    }
    const floors = floorsFor(b.group, tier, b.lines, this.rules.tierThresholds);
    if (floors !== b.floors) {
      if (b.group === "code") {
        while (b.floorAuthors.length < floors) b.floorAuthors.push(author);
        b.floorAuthors.length = floors;
      }
      b.floors = floors;
      ops.push({ t: "floors", file: b.path, floors, by: author });
    }
    this.touch(b, time, giant);
    this.refreshStatus(b, time, ops);
  }
  demolish(p, ops) {
    const b = this.s.buildings.get(p);
    if (!b) return;
    releaseLot(this.s.layout, b.lot, p);
    this.s.buildings.delete(p);
    this.s.demolished++;
    ops.push({ t: "demolish", file: p });
  }
  rename(from, to, delta, time, author, giant, ops) {
    const old = this.s.buildings.get(from);
    if (!old) return this.create(to, Math.max(0, delta), time, author, giant, ops);
    const newPath = this.city.paths[to];
    const group = this.groupOf(to);
    if (group === "ignore") {
      this.demolish(from, ops);
      return null;
    }
    const a = placeOf(this.city.paths[from]);
    const c = placeOf(newPath);
    if (group === old.group && a.district === c.district && a.run === c.run && this.isCivic(newPath, group) === this.isCivic(this.city.paths[from], old.group) && isTownHall(newPath) === isTownHall(this.city.paths[from])) {
      this.s.buildings.delete(from);
      old.path = to;
      this.s.buildings.set(to, old);
      replaceOccupant(this.s.layout, old.lot, from, to);
      ops.push({ t: "rename", file: from, to });
      this.grow(old, delta, time, author, giant, ops);
      return old;
    }
    const fromLot = old.lot;
    const lines = Math.max(0, old.lines + delta);
    const { floorAuthors, touches } = old;
    this.demolish(from, ops);
    this.s.demolished--;
    const b = this.create(to, lines, time, author, giant, ops);
    if (!b) return null;
    if (b.group === "code" && floorAuthors.length > 0) {
      b.floorAuthors = b.floorAuthors.map((own, i) => floorAuthors[i] ?? own);
    }
    b.touches = giant ? touches : [...touches, time].slice(-this.rules.constructionCommits);
    this.schedule(b);
    this.refreshStatus(b, time, ops);
    ops.push({ t: "move", file: to, from: fromLot, to: b.lot, by: author });
    return b;
  }
  /**
   * Cars run between districts changed by the same commit. Busiest pairs first.
   * Each drives from a building the commit changed to another it changed, and when the
   * commit changed several in a district its cars use different ones.
   */
  vehicles(author, touched, ops) {
    const ds = [...touched.entries()].sort((x, y) => y[1].files - x[1].files || x[0] - y[0]);
    const pairs = [];
    for (let i = 0; i < ds.length; i++) {
      for (let j = i + 1; j < ds.length; j++) pairs.push([ds[i][0], ds[j][0], ds[i][1].files + ds[j][1].files]);
    }
    pairs.sort((x, y) => y[2] - x[2] || x[0] - y[0] || x[1] - y[1]);
    pairs.slice(0, this.rules.maxTripsPerCommit).forEach(([from, to], trip) => {
      const a = touched.get(from).lots;
      const b = touched.get(to).lots;
      ops.push({ t: "vehicle", author, from, to, fromLot: a[trip % a.length], toLot: b[trip % b.length] });
    });
  }
};

// packages/generator/src/parse.ts
var LOG_FORMAT = "%x01%h%x02%ct%x02%an%x02";
var LOG_ARGS = [
  "log",
  "--first-parent",
  "--reverse",
  "--diff-merges=first-parent",
  "--raw",
  "--numstat",
  "-M",
  "-z",
  `--format=${LOG_FORMAT}`
];
function parseLog(raw) {
  const commits = [];
  for (const chunk of raw.split("")) {
    if (!chunk) continue;
    const [sha, time, author, body = ""] = chunk.split("");
    const tokens = body.split("\0");
    const kinds = /* @__PURE__ */ new Map();
    const changes = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i].replace(/^\n+/, "");
      if (!tok) continue;
      if (tok.startsWith(":")) {
        const status = tok.slice(tok.lastIndexOf(" ") + 1);
        const letter = status[0];
        if (letter === "R" || letter === "C") {
          const from = tokens[++i];
          const to = tokens[++i];
          kinds.set(to, letter === "R" ? { kind: "R", from } : { kind: "A" });
        } else {
          const path2 = tokens[++i];
          kinds.set(path2, { kind: letter === "A" ? "A" : letter === "D" ? "D" : "M" });
        }
        continue;
      }
      const m = tok.match(/^(\d+|-)\t(\d+|-)\t([\s\S]*)$/);
      if (!m) continue;
      const added = m[1] === "-" ? 0 : Number(m[1]);
      const deleted = m[2] === "-" ? 0 : Number(m[2]);
      let path = m[3];
      if (path === "") {
        i++;
        path = tokens[++i];
      }
      const k = kinds.get(path) ?? { kind: "M" };
      if (k.kind === "R" && k.from !== void 0) {
        changes.push({ path: k.from, kind: "R", added, deleted, newPath: path });
      } else {
        changes.push({ path, kind: k.kind, added, deleted });
      }
    }
    commits.push({ sha, time: Number(time), author, changes });
  }
  return commits;
}

// packages/generator/src/generate.ts
function git(repo, args) {
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 2 ** 31 - 1, stdio: ["ignore", "pipe", "pipe"] });
}
function repoName(repo) {
  try {
    const url = git(repo, ["remote", "get-url", "origin"]).trim();
    const m = url.match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?$/);
    if (m) return m[1];
  } catch {
  }
  return basename(resolve(repo));
}
function buildCity(raw, meta, tags, opts = {}) {
  const authors = [];
  const authorIdx = /* @__PURE__ */ new Map();
  const paths = [];
  const pathIdx = /* @__PURE__ */ new Map();
  const idx = (p) => {
    let i = pathIdx.get(p);
    if (i === void 0) {
      i = paths.length;
      paths.push(p);
      pathIdx.set(p, i);
    }
    return i;
  };
  const ignored = (p) => classify(p, opts.overrides) === "ignore";
  let commits = [];
  for (const c of raw) {
    const changes = [];
    for (const ch of c.changes) {
      if (ch.kind === "R" && ch.newPath !== void 0) {
        const fromIgnored = ignored(ch.path);
        const toIgnored = ignored(ch.newPath);
        if (fromIgnored && toIgnored) continue;
        if (fromIgnored) changes.push([idx(ch.newPath), "A", ch.added, ch.deleted]);
        else if (toIgnored) changes.push([idx(ch.path), "D", 0, 0]);
        else changes.push([idx(ch.path), "R", ch.added, ch.deleted, idx(ch.newPath)]);
      } else if (!ignored(ch.path)) {
        changes.push([idx(ch.path), ch.kind, ch.added, ch.deleted]);
      }
    }
    if (changes.length === 0) continue;
    let a = authorIdx.get(c.author);
    if (a === void 0) {
      a = authors.length;
      authors.push(c.author);
      authorIdx.set(c.author, a);
    }
    commits.push([c.time, a, c.sha, changes]);
  }
  const total = commits.reduce((n, c) => n + c[3].length, 0);
  if (total > (opts.maxChanges ?? 5e4)) commits = mergeByDay(commits);
  const city = { version: 1, repo: meta, authors, paths, commits, tags };
  if (opts.generated) {
    const flagged = opts.generated(paths);
    const indices = paths.map((p, i) => flagged.has(p) ? i : -1).filter((i) => i >= 0);
    if (indices.length > 0) city.generated = indices;
  }
  return city;
}
function mergeByDay(commits) {
  const out = [];
  for (const c of commits) {
    const prev = out[out.length - 1];
    if (prev && prev[1] === c[1] && Math.floor(prev[0] / 86400) === Math.floor(c[0] / 86400)) {
      prev[0] = c[0];
      prev[2] = c[2];
      prev[3] = prev[3].concat(c[3]);
    } else {
      out.push([c[0], c[1], c[2], [...c[3]]]);
    }
  }
  return out;
}
var HEADER_LINES = 5;
var HEADER = String.raw`^\s*(//|#|/\*+|\*|<!--|--|;)\s*.*(code generated|generated code|@generated|do not (edit|modify)|auto-?generated|automatically generated|generated by)`;
function detectGenerated(repo, paths, ref) {
  const found = /* @__PURE__ */ new Set();
  if (paths.length === 0) return found;
  try {
    const out = execFileSync("git", ["-C", repo, "check-attr", "-z", "--stdin", "linguist-generated"], {
      input: paths.join("\0") + "\0",
      encoding: "utf8",
      maxBuffer: 2 ** 30,
      stdio: ["pipe", "pipe", "ignore"]
    }).split("\0");
    for (let i = 0; i + 2 < out.length; i += 3) {
      if (out[i + 2] === "set" || out[i + 2] === "true") found.add(out[i]);
    }
  } catch {
  }
  try {
    const out = execFileSync("git", ["-C", repo, "grep", "-n", "-z", "-I", "-i", "-E", HEADER, ref, "--", "."], {
      encoding: "utf8",
      maxBuffer: 2 ** 30,
      stdio: ["ignore", "pipe", "ignore"]
    });
    for (const line of out.split("\n")) {
      const [name, lineNo] = line.split("\0");
      if (!name || Number(lineNo) > HEADER_LINES) continue;
      found.add(name.slice(name.indexOf(":") + 1));
    }
  } catch {
  }
  return found;
}
function generate(opts) {
  const repo = resolve(opts.repo);
  if (git(repo, ["rev-parse", "--is-shallow-repository"]).trim() === "true") {
    throw new Error(
      "This is a shallow clone, so most of the history is missing. Run `git fetch --unshallow`, or set `fetch-depth: 0` on actions/checkout."
    );
  }
  const args = [...LOG_ARGS];
  if (opts.since) args.push(`--since=${opts.since}`);
  if (opts.branch) args.push(opts.branch);
  const raw = parseLog(git(repo, args));
  const tags = git(repo, ["for-each-ref", "--format=%(creatordate:unix)%09%(refname:short)", "refs/tags"]).split("\n").filter(Boolean).map((line) => {
    const tab = line.indexOf("	");
    return [Number(line.slice(0, tab)), line.slice(tab + 1)];
  }).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
  const head = git(repo, ["rev-parse", "--short", opts.branch ?? "HEAD"]).trim();
  const meta = { name: repoName(repo), head, generatedAt: opts.now ?? Math.floor(Date.now() / 1e3) };
  return buildCity(raw, meta, tags, {
    maxChanges: opts.maxChanges,
    overrides: opts.overrides,
    generated: (paths) => detectGenerated(repo, paths, opts.branch ?? "HEAD")
  });
}

// packages/generator/src/site.ts
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve as resolve2, sep } from "node:path";
import { fileURLToPath } from "node:url";
var here = dirname(fileURLToPath(import.meta.url));
function findViewer(explicit) {
  const candidates = explicit ? [explicit] : [process.env.COMMITBURG_VIEWER, join(here, "site"), join(here, "..", "..", "viewer", "dist")].filter((c) => Boolean(c));
  const found = candidates.find((c) => existsSync(join(c, "index.html")));
  if (!found) {
    throw new Error(`Cannot find the prebuilt viewer. Looked in: ${candidates.join(", ")}. In the monorepo, run \`bun run build\` first.`);
  }
  return found;
}
var escapeXml = (s) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);
function badgeSvg(buildings) {
  const label = "commitburg";
  const value = `${buildings.toLocaleString("en-US")} buildings`;
  const w1 = 12 + label.length * 6.4;
  const w2 = 12 + value.length * 6.2;
  const w = Math.round(w1 + w2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${escapeXml(`${label}: ${value}`)}">
  <title>${escapeXml(`${label}: ${value}`)}</title>
  <clipPath id="r"><rect width="${w}" height="20" rx="3"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${Math.round(w1)}" height="20" fill="#3b4652"/>
    <rect x="${Math.round(w1)}" width="${Math.round(w2)}" height="20" fill="#2f8f5b"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${(w1 / 2).toFixed(1)}" y="14">${escapeXml(label)}</text>
    <text x="${(w1 + w2 / 2).toFixed(1)}" y="14">${escapeXml(value)}</text>
  </g>
</svg>
`;
}
function summarize(city) {
  const sim = new Sim(city);
  sim.seek(sim.length);
  return { buildings: sim.buildings.size, districts: sim.districts.filter((d) => d.blocks.length > 0).length };
}
function buildSite(opts) {
  const out = resolve2(opts.out);
  const viewer = findViewer(opts.viewer);
  const city = generate(opts);
  mkdirSync(out, { recursive: true });
  cpSync(viewer, out, { recursive: true });
  writeFileSync(join(out, "city.json"), JSON.stringify(city));
  const { buildings } = summarize(city);
  writeFileSync(join(out, "badge.svg"), badgeSvg(buildings));
  const own = join(resolve2(opts.repo), "city-preview.png");
  if (existsSync(own)) cpSync(own, join(out, "city-preview.png"));
  const indexPath = join(out, "index.html");
  let html = readFileSync(indexPath, "utf8");
  const title = escapeXml(`${city.repo.name} - Commitburg`);
  html = html.replace('<meta property="og:title" content="Commitburg" />', `<meta property="og:title" content="${title}" />`);
  if (opts.url) {
    const base = opts.url.replace(/\/+$/, "");
    html = html.replace('content="city-preview.png"', `content="${escapeXml(base)}/city-preview.png"`);
  }
  writeFileSync(indexPath, html);
  return { city, buildings, out };
}
var TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".glb": "model/gltf-binary",
  ".txt": "text/plain; charset=utf-8"
};
function serveSite(root, port) {
  const base = resolve2(root);
  return new Promise((ok, fail) => {
    const server = createServer((req, res) => {
      const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
      const file = normalize(join(base, path.endsWith("/") ? `${path}index.html` : path));
      if (file !== base && !file.startsWith(base + sep)) {
        res.writeHead(403).end();
        return;
      }
      try {
        const body = readFileSync(file);
        res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
      } catch {
        res.writeHead(404).end("Not found");
      }
    });
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => ok());
  });
}

// packages/generator/src/cli.ts
var USAGE = `commitburg [folder]            show the repository in that folder (default: this one) as a city
commitburg <command> [options]

Commands:
  generate   read git history and write city.json
  build      write a complete static site: viewer, models, city.json, badge.svg
  serve      build into a temporary folder and open it on localhost

Options:
  --repo <dir>          repository to read (default: current directory)
  --out <path>          output file for generate (default: city.json), folder for build (default: site)
  --branch <name>       branch to follow (default: the checked-out branch)
  --since <date>        only history after this date, for very large repos
  --max-changes <n>     above this many changes, merge commits per author per day (default: 50000)
  --url <address>       public address of the site, so link previews can find their image (build)
  --viewer <dir>        prebuilt viewer to use instead of the bundled one (build, serve)
  --port <n>            port for serve (default: 4173)
  --no-open             do not open the browser (serve)
`;
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: "string", default: "." },
      out: { type: "string" },
      branch: { type: "string" },
      since: { type: "string" },
      "max-changes": { type: "string", default: "50000" },
      url: { type: "string" },
      viewer: { type: "string" },
      port: { type: "string", default: "4173" },
      "no-open": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false }
    }
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }
  let command = positionals[0] ?? "serve";
  if (!["generate", "build", "serve"].includes(command) && existsSync2(command) && statSync(command).isDirectory()) {
    values.repo = command;
    command = "serve";
  }
  const base = {
    repo: values.repo || ".",
    branch: values.branch || void 0,
    since: values.since || void 0,
    maxChanges: Number(values["max-changes"] || 5e4)
  };
  if (command === "generate") {
    const out = values.out || "city.json";
    const city = generate(base);
    writeFileSync2(out, JSON.stringify(city));
    const changes = city.commits.reduce((n, c) => n + c[3].length, 0);
    process.stdout.write(
      `${city.repo.name}: ${city.commits.length} commits, ${city.paths.length} paths, ${changes} changes, ${city.authors.length} authors, ${city.tags.length} tags -> ${out}
`
    );
    return;
  }
  if (command === "build" || command === "serve") {
    const out = command === "build" ? values.out || "site" : mkdtempSync(join2(tmpdir(), "commitburg-"));
    const site = buildSite({ ...base, out, viewer: values.viewer || void 0, url: values.url || void 0 });
    process.stdout.write(`${site.city.repo.name}: ${site.city.commits.length} commits, ${site.buildings} buildings standing -> ${site.out}
`);
    if (command === "serve") {
      const port = Number(values.port);
      await serveSite(site.out, port);
      const address = `http://localhost:${port}/`;
      process.stdout.write(`Open ${address}  (Ctrl+C to stop)
`);
      if (!values["no-open"] && process.stdout.isTTY) openInBrowser(address);
    }
    return;
  }
  throw new Error(`Unknown command "${command}". Run with --help to see the commands.`);
}
function openInBrowser(address) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [address]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", address]] : ["xdg-open", [address]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {
    }).unref();
  } catch {
  }
}
main().catch((err) => {
  process.stderr.write(`commitburg: ${err.message}
`);
  process.exitCode = 1;
});
