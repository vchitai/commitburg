import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  AUTHOR_COLORS, AUTHOR_GREY, Sim, authorColor, authorSlots, languageOf, lotKey, playbackSchedule,
  type CityJson, type Group, type Op,
} from '@commitburg/core';
import { CityRenderer, LOT_COLORS, languageColor } from './render.ts';
import { farthest, Activity, turnBetween } from './camera.ts';
import { fetchSnapshot, parseRepo } from './github.ts';
import { Governor, Pace, steps } from './quality.ts';
import { findFiles } from './find.ts';
import { Labels } from './labels.ts';
import { Sky } from './sky.ts';
import { activity as activityBars, ticks } from './timeline.ts';

const DURATION = 45;      // seconds for the whole history at 1x
const TURN = 12;          // seconds for the turn around the finished city
const MAX_STEPS_PER_FRAME = 300;
const SKY = '#cfe4f1';

const GROUP_LABELS: Record<Group, string> = {
  code: 'Code', generated: 'Generated code', test: 'Tests', infra: 'Infrastructure', interface: 'Interfaces',
  data: 'Data', docs: 'Docs', config: 'Config', other: 'Other',
};
const GROUP_HINTS: [string, string][] = [
  ['Houses and towers', 'Source files. Taller means longer.'],
  ['A shed behind a house', 'A test of that file.'],
  ['Trees in a front yard', 'A doc about that file.'],
  ['Sheds and parks on their own lots', 'Tests and docs matched to no file.'],
  ['Factories and containers', 'Infrastructure: CI, Docker, Makefiles.'],
  ['Shops', 'Interfaces: proto, OpenAPI, GraphQL.'],
  ['Tanks and warehouses', 'Data: SQL and migrations.'],
  ['Plain office blocks', 'Generated code.'],
  ['Solar panels', 'Config files.'],
  ['Depots', 'Dependency manifests.'],
  ['Windmills and water towers', 'Build settings.'],
  ['A large traffic light, road signs', 'Linters and formatters.'],
  ['Dumpsters', 'Ignore files.'],
  ['The billboard', 'The licence.'],
  ['The town hall', 'The README.'],
  ['An old stone hall on a square', 'The district passed another 100 buildings.'],
  ['Benches or a fountain on a corner', 'A neighbourhood 80% built and short of parks.'],
  ['Cars', 'One commit changed files in both districts.'],
  ['A worker in a hard hat', 'That building was just built or raised.'],
  ['Fireworks over the square', 'A release was tagged.'],
  ['People, birds, boats, clouds, lamps, woods, hills, sea', 'Scenery. They stand for nothing.'],
];

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function fail(message: string): void {
  const el = $('msg');
  el.textContent = message;
  el.style.display = 'flex';
  document.body.className = 'empty';
}

/** Thrown when there is no city to show and the visitor should be asked for a repository instead. */
class NoCity extends Error {}

/** true when GitHub cut the file list of the repository in the address short */
let truncated = false;

/**
 * The city to show: `?repo=owner/project` builds a preview from GitHub's file list,
 * `?data=address` loads a city.json from elsewhere, and otherwise the one next to the page.
 */
async function loadCity(): Promise<CityJson> {
  const params = new URLSearchParams(location.search);
  const asked = params.get('repo');
  if (asked !== null) {
    const repo = parseRepo(asked);
    if (!repo) throw new NoCity(`"${asked}" does not look like a GitHub repository. Write it as owner/project.`);
    try {
      const snap = await fetchSnapshot(repo);
      truncated = snap.truncated;
      return snap.city;
    } catch (err) {
      throw new NoCity((err as Error).message);
    }
  }
  const src = params.get('data') ?? './city.json';
  const res = await fetch(src).catch(() => null);
  if (!res?.ok) {
    if (!params.has('data')) throw new NoCity(''); // a bare page with no city of its own: ask for one
    throw new Error(`Could not load ${src}${res ? ` (HTTP ${res.status})` : ''}.`);
  }
  const city = (await res.json()) as CityJson;
  if (city.version !== 1 || !Array.isArray(city.commits)) throw new Error(`${src} is not a version 1 city.json.`);
  return city;
}

/** Both boxes that take a repository go to the same place: this page, asked for that repository. */
function wireOpen(form: HTMLFormElement, complain: (text: string) => void): void {
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = String(new FormData(form).get('repo') ?? '');
    const repo = parseRepo(value);
    if (!repo) {
      complain(value.trim() ? `"${value.trim()}" does not look like a GitHub repository. Write it as owner/project.` : 'Type a repository first, as owner/project.');
      return;
    }
    location.search = `?repo=${repo.owner}/${repo.name}`;
  });
}

function welcome(why: string): void {
  $('welcome-why').textContent = why;
  $('welcome').style.display = 'flex';
  document.body.className = 'empty';
  $('welcome').querySelector('input')?.focus();
}

async function start(city: CityJson): Promise<void> {
  const canvas = $<HTMLCanvasElement>('scene');
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch {
    fail('This browser cannot start WebGL, so the city cannot be drawn here.');
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // The shadows of a town that stands still do not change: they are drawn again only when something that casts one has.
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 80, 520);
  // cool light from the sky, warm light from the sun: the contrast is what stops it looking flat
  scene.add(new THREE.HemisphereLight('#dcebff', '#b9a98c', 1.15));
  const sun = new THREE.DirectionalLight('#ffe9c4', 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
  camera.position.set(14, 13, 14);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI / 2 - 0.05; // never below the ground
  controls.minDistance = 3;
  controls.maxDistance = 3000; // until the island is shaped and says how far off is far enough
  let autoFrame = true;
  // the user takes the camera: stop following, and leave the closing turn where it is
  controls.addEventListener('start', () => {
    autoFrame = false;
    finale = -1;
    fly = null;
    hideTitle();
  });

  const sim = new Sim(city);
  const schedule = playbackSchedule(city);
  // a preview knows no authors: every floor takes the grey of "someone", not the first author's blue
  const slots = city.preview ? city.authors.map(() => AUTHOR_COLORS.length) : authorSlots(city);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let view: CityRenderer;
  try {
    view = await CityRenderer.create(scene, sim, city, slots, sun, reduceMotion);
  } catch (err) {
    fail(`Could not load the 3D models.\n${(err as Error).message}`);
    return;
  }
  const PITCH = view.pitch;
  // the sky: a sun, clouds above the mountains' shoulders, their shadows on everything below
  const land = view.land();
  // No further out than shows the whole island with a rim of sea, and the place looked at stays in or just round the town.
  const shore = land.shore;
  const town = land.town;
  const islandReach = Math.max(shore.max[0] - shore.min[0], shore.max[1] - shore.min[1]) / 2;
  controls.maxDistance = farthest(islandReach, camera.aspect);
  const sky = new Sky(scene, sun, SKY, Math.max(24, land.peak * 0.7), land.span, reduceMotion);

  const dirty = new Set<number>();
  let toastUntil = 0;
  const fresh = new Set<number>();
  const bumped = new Set<number>();
  /** where building happened lately, by squares two blocks wide: the camera goes to the busiest */
  const activity = new Activity(2 * PITCH);
  const applyOps = (ops: Op[]): void => {
    view.apply(ops, dirty, fresh, bumped, (tag) => {
      $('toast').textContent = `Released ${tag}`;
      $('toast').style.display = 'block';
      toastUntil = performance.now() + 1800;
    });
    const built: [number, number][] = [];
    for (const op of ops) {
      const lot = op.t === 'build' ? op.lot : op.t === 'floors' ? sim.buildings.get(op.file)?.lot : undefined;
      if (lot) built.push(view.lotCenter(lot));
    }
    activity.note(built);
  };
  const redrawAll = (): void => view.redrawAll();

  // ---- UI ----
  const playBtn = $<HTMLButtonElement>('play');
  const speedSel = $<HTMLSelectElement>('speed');
  const timeline = $<HTMLInputElement>('timeline');
  timeline.max = String(sim.length);
  // "owner/project": the project is the heading, the owner a line above it. Text only: both come from the repo.
  const slashAt = city.repo.name.lastIndexOf('/');
  $('repo-owner').textContent = slashAt < 0 ? '' : `${city.repo.name.slice(0, slashAt)}/`;
  $('repo-name').textContent = city.repo.name.slice(slashAt + 1);
  $('repo-head').textContent = city.preview ? '' : `@ ${city.repo.head}`;
  if (city.preview) {
    // say plainly what this is: every reading of the city that needs history is missing
    $('s-commit-label').textContent = 'Step';
    const lead = document.createElement('b');
    lead.textContent = 'Preview, without history. ';
    $('note').replaceChildren(lead, document.createTextNode(
      'Built from the list of files on GitHub. Heights are guessed from file sizes, floors have no authors, ' +
      'and things go up in an order of convenience, not the order they were written in.' +
      (truncated ? ' The repository has more files than GitHub lists in one answer, so some are missing.' : ''),
    ));
    $('note').style.display = 'block';
  }
  wireOpen($<HTMLFormElement>('open'), toast);
  document.title = `${city.repo.name} - Commitburg`;

  let playing = false;
  let playhead = 0;
  let duration = DURATION;
  let orbit = false;
  let onFinished: (() => void) | null = null;
  /** seconds into the turn around the finished city, or -1 when it is not running */
  let finale = -1;

  function showTitle(): void {
    const first = new Date(city.commits[0][0] * 1000).toISOString().slice(0, 10);
    const last = new Date(city.commits[sim.length - 1][0] * 1000).toISOString().slice(0, 10);
    // "owner/project": the project is the title, the owner a line above it. Text only: both come from the repo.
    const slash = city.repo.name.lastIndexOf('/');
    $('title-owner').textContent = slash < 0 ? '' : city.repo.name.slice(0, slash);
    $('title-name').textContent = city.repo.name.slice(slash + 1);
    $('title-sub').textContent = city.preview
      ? `${sim.buildings.size.toLocaleString('en')} files · preview, without history`
      : `${sim.length.toLocaleString('en')} commits · ${sim.buildings.size.toLocaleString('en')} buildings · ${first} to ${last}`;
    $('title').classList.add('on');
  }
  function hideTitle(): void {
    $('title').classList.remove('on');
  }
  /** The replay reached the last commit: pull back, turn once around the city, then name it. */
  function startFinale(): void {
    activity.clear();
    autoFrame = true;
    if (reduceMotion) showTitle();
    else finale = 0;
  }

  function setPlaying(on: boolean): void {
    if (on) {
      // pressing Play hands the camera back: it follows the building until the user moves it again
      fly = null;
      autoFrame = true;
      finale = -1;
      hideTitle();
    }
    if (on && sim.cursor >= sim.length) {
      sim.seek(0);
      playhead = 0;
      activity.clear();
      redrawAll();
    }
    playing = on;
    playBtn.classList.toggle('playing', on);
    playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
    if (!on) saveState();
  }
  playBtn.addEventListener('click', () => setPlaying(!playing));
  // the three speed buttons stand in front of the select the rest of the code reads
  const speedBtns = [...document.querySelectorAll<HTMLButtonElement>('#speeds button')];
  const showSpeed = (): void => {
    for (const b of speedBtns) b.setAttribute('aria-pressed', String(b.dataset.speed === speedSel.value));
  };
  for (const b of speedBtns) {
    b.addEventListener('click', () => {
      speedSel.value = b.dataset.speed!;
      showSpeed();
      saveState();
    });
  }
  addEventListener('keydown', (e) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
    if (e.code === 'Space' && !typing && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      setPlaying(!playing);
    } else if (e.key === '/' && !typing) {
      e.preventDefault();
      find.focus();
    } else if ((e.key === 'n' || e.key === 'N') && !typing && !e.metaKey && !e.ctrlKey) {
      namesBtn.click();
    } else if (e.key === 'Escape' && !typing && lens !== null) {
      setLens(null);
    }
  });
  timeline.addEventListener('input', () => {
    const target = Number(timeline.value);
    sim.seek(target);
    playhead = target === 0 ? 0 : schedule[target - 1];
    activity.clear();
    finale = -1;
    hideTitle();
    dirty.clear();
    fresh.clear();
    bumped.clear();
    redrawAll();
    saveState();
  });

  /** The key to the colours, always in view, and under it the guide to what stands for what, folded away. */
  function buildLegend(): void {
    const legend = $('legend');
    const section = (title: string, rows: [string, string][], shape = ''): void => {
      const h = document.createElement('h2');
      h.textContent = title;
      legend.append(h);
      for (const [hex, label] of rows) {
        const row = document.createElement('div');
        row.className = 'row';
        const sw = document.createElement('span');
        sw.className = `sw ${shape}`;
        sw.style.background = hex;
        const name = document.createElement('span');
        name.textContent = label; // text only: names come from the repo
        name.title = label;
        row.append(sw, name);
        legend.append(row);
      }
    };

    const ranked = slots.map((slot, i) => [slot, i] as const).filter(([slot]) => slot < AUTHOR_COLORS.length).sort((a, b) => a[0] - b[0]);
    const authorRows: [string, string][] = ranked.map(([slot, i]) => [authorColor(slot), city.authors[i]]);
    if (city.authors.length > ranked.length) authorRows.push([AUTHOR_GREY, `${city.authors.length - ranked.length} others`]);
    section('Floors by author', city.preview ? [[AUTHOR_GREY, 'not known without history']] : authorRows);

    const langs = new Set<string>();
    for (const p of city.paths) {
      const lang = languageOf(p);
      if (languageColor(lang)) langs.add(lang!);
    }
    section('Roof by language', [...langs].sort().map((l) => [languageColor(l)!, l]));
    section('Lot', [[LOT_COLORS.construction, 'Under construction'], [LOT_COLORS.normal, 'Normal'], [LOT_COLORS.abandoned, 'Abandoned']], 'lot');

    const guide = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'What stands for what';
    const list = document.createElement('dl');
    for (const [what, means] of GROUP_HINTS) {
      const dt = document.createElement('dt');
      dt.textContent = what;
      const dd = document.createElement('dd');
      dd.textContent = means;
      list.append(dt, dd);
    }
    guide.append(summary, list);
    // open or folded, as it was left last time
    try {
      guide.open = localStorage.getItem('commitburg.guide') === 'open';
      guide.addEventListener('toggle', () => localStorage.setItem('commitburg.guide', guide.open ? 'open' : 'folded'));
    } catch { /* storage switched off: the guide just starts folded */ }
    legend.append(guide);
  }
  buildLegend();

  const count = (n: number): string => n.toLocaleString('en');
  /** how far along the timeline is, for the slider's fill and the strip above it */
  function setProgress(): void {
    const share = `${sim.length === 0 ? 0 : (100 * Number(timeline.value)) / sim.length}%`;
    timeline.style.setProperty('--p', share);
    $('activity').style.setProperty('--p', share);
  }
  let lastStats = 0;
  function updateStats(now: number): void {
    if (now - lastStats < 200) return;
    lastStats = now;
    let tallest = -1;
    let top = 0;
    // coverage as the city shows it: source files with a shed, source files with a garden
    const sheds = new Set<string>();
    const gardens = new Set<string>();
    for (const b of sim.buildings.values()) {
      if (b.annex) (b.group === 'docs' ? gardens : sheds).add(lotKey(b.lot));
      if (b.group === 'code' && b.floors > top) {
        top = b.floors;
        tallest = b.path;
      }
    }
    let sources = 0;
    let tested = 0;
    let documented = 0;
    for (const b of sim.buildings.values()) {
      if (b.annex || b.group !== 'code') continue;
      sources++;
      if (sheds.has(lotKey(b.lot))) tested++;
      if (gardens.has(lotKey(b.lot))) documented++;
    }
    const meter = (id: string, n: number): void => {
      const share = sources === 0 ? 0 : Math.round((100 * n) / sources);
      $(`s-${id}`).textContent = sources === 0 ? '–' : `${share}%`;
      $(`c-${id}`).textContent = sources === 0 ? '' : `${count(n)} of ${count(sources)}`;
      ($(`m-${id}`).querySelector('i') as HTMLElement).style.width = `${share}%`;
    };
    meter('tested', tested);
    meter('documented', documented);
    $('s-commit').textContent = `${count(sim.cursor)} / ${count(sim.length)}`;
    $('s-buildings').textContent = count(sim.buildings.size);
    $('s-districts').textContent = count(sim.districts.filter((d) => d.blocks.length > 0).length);
    $('s-demolished').textContent = count(sim.demolished);
    const name = tallest < 0 ? '' : city.paths[tallest].split('/').pop()!;
    $('s-tallest').textContent = tallest < 0 ? '–' : name;
    $('s-tallest-floors').textContent = tallest < 0 ? '' : `${top} ${top === 1 ? 'floor' : 'floors'}`;
    $('s-tallest').title = tallest < 0 ? '' : city.paths[tallest];
    $('date').textContent = sim.cursor === 0 ? '' : new Date(sim.now * 1000).toISOString().slice(0, 10);
    if (document.activeElement !== timeline) timeline.value = String(sim.cursor);
    setProgress();
    if (toastUntil && now > toastUntil) {
      $('toast').style.display = 'none';
      toastUntil = 0;
    }
  }

  // ---- picking: click a building to see which file it is ----
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0;
  let downY = 0;
  canvas.addEventListener('pointerdown', (e) => { downX = e.clientX; downY = e.clientY; });
  canvas.addEventListener('pointerup', (e) => {
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return; // that was a drag
    pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    showFile(view.pick(raycaster));
  });

  /** Show what a building is, and pin its name over it. A file with no building puts both away. */
  function showFile(file: number): void {
    const b = sim.buildings.get(file);
    const panel = $('pick');
    const at = view.place(file);
    if (!b || !at) {
      panel.style.display = 'none';
      tags.remove('pin');
      return;
    }
    tags.set('pin', city.paths[file].split('/').pop()!, at.x, at.height, at.z, Infinity, 'pin');
    const path = city.paths[file];
    const cut = path.lastIndexOf('/');
    const el = (cls: string, text: string): HTMLElement => {
      const node = document.createElement('div');
      node.className = cls;
      node.textContent = text; // text only: paths and names come from the repo
      return node;
    };
    const builders = city.preview ? '' : [...new Set(b.floorAuthors)].map((a) => city.authors[a]).join(', ');
// a shed or a garden: say whose lot it stands on
    let host = '';
    if (b.annex) {
      for (const other of sim.buildings.values()) {
        if (!other.annex && lotKey(other.lot) === lotKey(b.lot)) host = city.paths[other.path].split('/').pop()!;
      }
    }
    const facts = [
      GROUP_LABELS[b.group],
      `${city.preview ? 'about ' : ''}${count(b.lines)} ${b.lines === 1 ? 'line' : 'lines'}`,
      b.group === 'code' && !b.annex ? `${b.floors} ${b.floors === 1 ? 'floor' : 'floors'}` : '',
      host ? `on the lot of ${host}` : '',
    ].filter(Boolean).join(' · ');
    const parts = [...(cut < 0 ? [] : [el('dir', path.slice(0, cut + 1))]), el('file', path.slice(cut + 1)), el('meta', facts)];
    if (builders) parts.push(el('meta', `Built by ${builders}`));
    if (b.status !== 'normal') {
      // the state of the lot, with the colour the lot has in the city
      const state = el('state', '');
      const sw = document.createElement('i');
      sw.style.background = LOT_COLORS[b.status];
      state.append(sw, document.createTextNode(b.status === 'construction' ? 'Under construction' : 'Abandoned'));
      parts.push(state);
    }
    panel.replaceChildren(...parts);
    if (/^[\w.-]+\/[\w.-]+$/.test(city.repo.name)) {
      const link = document.createElement('a');
      link.href = `https://github.com/${city.repo.name}/blob/${encodeURIComponent(city.repo.head)}/${path.split('/').map(encodeURIComponent).join('/')}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open on GitHub';
      panel.append(link);
    }
    panel.style.display = 'block';
  }

  // ---- names over the city, finding a file, flying to it ----
  const tags = new Labels($('tags'));
  let namesAt = 0;
  function nameDistricts(now: number): void {
    if (now - namesAt < 400) return;
    namesAt = now;
    const keep = new Set<string>();
    for (const d of view.districts()) {
      keep.add(`d:${d.name}`);
      tags.set(`d:${d.name}`, d.name, d.x, 0.4, d.z, d.blocks);
    }
    tags.prune('d:', keep);
  }
  const namesBtn = $<HTMLButtonElement>('names');
  const showNames = (on: boolean): void => {
    namesBtn.setAttribute('aria-pressed', String(on));
    $('tags').hidden = !on;
    try { localStorage.setItem('commitburg.names', on ? 'on' : 'off'); } catch { /* storage switched off */ }
  };
  namesBtn.addEventListener('click', () => showNames(namesBtn.getAttribute('aria-pressed') !== 'true'));
  try { if (localStorage.getItem('commitburg.names') === 'off') showNames(false); } catch { /* names stay on */ }

  /** where the camera is being taken, until it gets there or the user takes it back */
  let fly: { x: number; z: number; reach: number } | null = null;
  function flyTo(file: number): void {
    const at = view.place(file);
    if (!at) return;
    autoFrame = false;
    finale = -1;
    hideTitle();
    fly = { x: at.x, z: at.z, reach: Math.max(11, at.height * 2.4 + 8) };
  }

  const find = $<HTMLInputElement>('find');
  const found = $<HTMLUListElement>('found');
  let choice = 0;
  let matches: { file: number; path: string }[] = [];
  function listMatches(): void {
    matches = findFiles(find.value, city.paths, (f) => sim.buildings.has(f));
    choice = 0;
    found.replaceChildren();
    if (!find.value.trim()) {
      found.hidden = true;
      return;
    }
    if (matches.length === 0) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = 'No building by that name at this point in the history.';
      li.style.whiteSpace = 'normal';
      li.style.direction = 'ltr';
      found.append(li);
    }
    matches.forEach((m, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === choice));
      // a long path keeps its end, where the name is: the list cuts it from the left
      const whole = document.createElement('bdi');
      const cut = m.path.lastIndexOf('/');
      const dir = document.createElement('span');
      dir.textContent = m.path.slice(0, cut + 1);
      const name = document.createElement('b');
      name.textContent = m.path.slice(cut + 1);
      whole.append(dir, name);
      li.append(whole);
      li.title = m.path;
      li.addEventListener('pointerdown', (e) => { e.preventDefault(); choose(i); });
      found.append(li);
    });
    found.hidden = false;
  }
  function choose(i: number): void {
    const m = matches[i];
    if (!m) return;
    showFile(m.file);
    flyTo(m.file);
    find.value = '';
    found.hidden = true;
    find.blur();
  }
  find.addEventListener('input', listMatches);
  find.addEventListener('focus', listMatches);
  find.addEventListener('blur', () => { found.hidden = true; });
  find.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (matches.length === 0) return;
      choice = (choice + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length;
      [...found.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === choice)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(choice);
    } else if (e.key === 'Escape') {
      find.value = '';
      find.blur();
    }
  });

  // ---- which source files have no test, or no doc ----
  let lens: 'tested' | 'documented' | null = null;
  function setLens(next: typeof lens): void {
    lens = next;
    view.setLens(lens);
    $('m-tested').setAttribute('aria-pressed', String(lens === 'tested'));
    $('m-documented').setAttribute('aria-pressed', String(lens === 'documented'));
    const note = $('lens-note');
    note.hidden = lens === null;
    if (lens !== null) {
      const sw = document.createElement('i');
      note.replaceChildren(sw, document.createTextNode(`Red: source files with no ${lens === 'tested' ? 'test' : 'doc'}. Press again to put the colours back.`));
    }
  }
  $('m-tested').addEventListener('click', () => setLens(lens === 'tested' ? null : 'tested'));
  $('m-documented').addEventListener('click', () => setLens(lens === 'documented' ? null : 'documented'));

  // ---- the strip above the timeline ----
  {
    const bars = activityBars(city, 180);
    const c = document.createElement('canvas');
    c.width = bars.length * 4;
    c.height = 32;
    const g = c.getContext('2d')!;
    g.fillStyle = '#000';
    bars.forEach((v, i) => {
      const h = Math.max(2, Math.round(v * c.height));
      g.fillRect(i * 4, c.height - h, 3, h);
    });
    const mask = `url(${c.toDataURL()})`;
    $('activity').style.setProperty('-webkit-mask-image', mask);
    $('activity').style.setProperty('mask-image', mask);
    for (const t of ticks(city)) {
      const mark = document.createElement('span');
      mark.textContent = t.label;
      mark.style.left = `${t.at * 100}%`;
      $('ticks').append(mark);
    }
  }
  timeline.addEventListener('input', () => setProgress());

  // ---- camera: go where the building is, back away as the city grows, until the user takes over ----
  const wantTarget = new THREE.Vector3();
  const wantPos = new THREE.Vector3();
  const viewDir = new THREE.Vector3(1, 0.72, 1).normalize();
  function frameCity(dt: number): void {
    // Work fades from memory only while the replay runs: paused, the camera stays on what it was watching.
    if (playing) activity.fade(dt);
    if (fly) {
      // keep the direction being looked from; only the place and the distance change
      wantPos.copy(camera.position).sub(controls.target);
      if (wantPos.lengthSq() < 1e-6) wantPos.copy(viewDir);
      wantPos.normalize();
      wantPos.y = Math.max(wantPos.y, 0.35);
      wantPos.normalize().multiplyScalar(fly.reach);
      wantTarget.set(fly.x, 0.4, fly.z);
      wantPos.add(wantTarget);
      const k = 1 - Math.exp(-dt * 3.2);
      controls.target.lerp(wantTarget, k);
      camera.position.lerp(wantPos, k);
      if (controls.target.distanceToSquared(wantTarget) < 0.01 && camera.position.distanceToSquared(wantPos) < 0.04) fly = null;
      return;
    }
    const bounds = view.bounds();
    if (!autoFrame || !bounds) return;
    const { minX, maxX, minZ, maxZ } = bounds;
    if (orbit) viewDir.applyAxisAngle(THREE.Object3D.DEFAULT_UP, dt * 0.14); // a slow fly-around for video
    if (finale >= 0) {
      viewDir.applyAxisAngle(THREE.Object3D.DEFAULT_UP, turnBetween(finale, finale + dt, TURN));
      finale += dt;
      if (finale >= TURN) {
        finale = -1;
        showTitle();
        saveState();
      }
    }

    // the whole city
    wantTarget.set(((minX + maxX) / 2) * PITCH, 0, ((minZ + maxZ) / 2) * PITCH);
    let radius = (Math.max(maxX - minX, maxZ - minZ) + 1) * PITCH * 0.75;
    let nearest = 16;
    let pace = 2.5;

    // ...or the neighbourhood being built right now. A video export keeps the whole city in frame.
    const focus = !orbit && !reduceMotion ? activity.focus() : null;
    if (focus) {
      const close = Math.min(radius, focus.spread * 1.5 + 5);
      wantTarget.x += (focus.x - wantTarget.x) * focus.strength;
      wantTarget.z += (focus.z - wantTarget.z) * focus.strength;
      radius += (close - radius) * focus.strength;
      nearest = 9;
      pace = 1.6; // a little slower than the pull-back, so a jump across town is a glide
    }

    wantPos.copy(wantTarget).addScaledVector(viewDir, Math.max(nearest, radius * 1.75));
    const k = 1 - Math.exp(-dt * pace);
    controls.target.lerp(wantTarget, k);
    camera.position.lerp(wantPos, k);
  }

  // ---- how much to draw: less when the machine cannot keep up ----
  const qualities = steps(city.paths.length);
  const governor = new Governor(qualities.length);
  let quality = qualities[0];
  let shadowsDue = true;
  let shadowsAt = 0;
  const fog = scene.fog as THREE.Fog;
  function setLevel(level: number): void {
    quality = qualities[level];
    sun.castShadow = quality.shadows;
    shadowsDue = true;
    resize();
  }
  /** Things that follow the camera: what is drawn in full, how thick the air is, how far the eye reaches. */
  function tune(now: number, dtMs: number, judge: boolean): void {
    if (judge && !exporting && !document.hidden) {
      const level = governor.frame(dtMs);
      if (level !== null) {
        setLevel(level);
        if (level === 1) toast('Drawing less detail to keep up');
      }
    }
    sky.update(dtMs / 1000, camera.position, camera.far, view.town());
    view.focus(camera.position, quality.detail);
    // The haze that gives a small town depth would swallow a large one whole: it starts and ends in proportion to the distance looked from.
    const reach = camera.position.distanceTo(controls.target);
    fog.near = Math.max(80, reach * 0.5);
    fog.far = Math.max(520, reach * 3.4);
    const far = Math.max(2000, reach * 5);
    if (Math.abs(camera.far - far) > far * 0.02) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    // Shadows: again when something that casts one changed, but not more than twenty times a second.
    if (view.takeShadowsStale()) shadowsDue = true;
    if (shadowsDue && now - shadowsAt >= 50) {
      renderer.shadowMap.needsUpdate = true;
      shadowsDue = false;
      shadowsAt = now;
    }
  }

  /** Size the drawing buffer. Exports pass a fixed size; the default follows the window. */
  function resize(w = innerWidth, h = innerHeight, ratio = Math.min(devicePixelRatio, quality.pixels)): void {
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  let exporting = false;
  addEventListener('resize', () => { if (!exporting) resize(); });
  resize();


  // ---- state in the URL: a link reproduces the moment and the point of view ----
  const round = (n: number): number => Math.round(n * 100) / 100;
  function stateHash(): string {
    const p = camera.position;
    const t = controls.target;
    return `#c=${sim.cursor}&cam=${[p.x, p.y, p.z, t.x, t.y, t.z].map(round).join(',')}&speed=${speedSel.value}`;
  }
  function saveState(): void {
    if (!exporting) history.replaceState(null, '', stateHash());
  }
  controls.addEventListener('end', () => { if (!playing) saveState(); });

  function restoreState(): boolean {
    const params = new URLSearchParams(location.hash.slice(1));
    const c = Number(params.get('c'));
    if (!params.has('c') || !Number.isInteger(c) || c < 0) return false;
    if (['1', '4', '16'].includes(params.get('speed') ?? '')) speedSel.value = params.get('speed')!;
    sim.seek(c);
    playhead = sim.cursor === 0 ? 0 : schedule[sim.cursor - 1];
    redrawAll();
    const cam = (params.get('cam') ?? '').split(',').map(Number);
    if (cam.length === 6 && cam.every(Number.isFinite)) {
      autoFrame = false;
      camera.position.set(cam[0], cam[1], cam[2]);
      controls.target.set(cam[3], cam[4], cam[5]);
    }
    return true;
  }

  // ---- sharing ----
  const slug = city.repo.name.replace(/[^\w.-]+/g, '-');
  function toast(text: string): void {
    $('toast').textContent = text;
    $('toast').style.display = 'block';
    toastUntil = performance.now() + 1800;
  }
  function download(blob: Blob, name: string): void {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  /** A still of the current view. 1200 x 630 is the size social previews want. */
  function capturePng(w = 1200, h = 630): Promise<Blob> {
    return new Promise((resolve, reject) => {
      resize(w, h, 1);
      // the drawing buffer is cleared after each frame, so render and read it in the same task
      renderer.render(scene, camera);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The browser could not encode the image.'))), 'image/png');
      resize();
    });
  }

  function videoType(): string | null {
    if (typeof MediaRecorder === 'undefined') return null;
    // the browser decides the container: MP4 where it can, WebM otherwise
    return ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
  }

  /** Replay the whole history in `seconds` with the camera circling, and record the canvas. */
  function captureVideo(seconds = 20): Promise<Blob> {
    return new Promise((resolve, reject) => {
      const type = videoType();
      if (!type) {
        reject(new Error('This browser cannot record video.'));
        return;
      }
      exporting = true;
      resize(1280, 720, 1);
      sim.seek(0);
      playhead = 0;
      redrawAll();
      autoFrame = true;
      orbit = true;
      duration = seconds;
      const speedBefore = speedSel.value;
      speedSel.value = '1';
      showSpeed();

      const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 8_000_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      recorder.onstop = () => {
        exporting = false;
        orbit = false;
        duration = DURATION;
        speedSel.value = speedBefore;
        showSpeed();
        resize();
        resolve(new Blob(chunks, { type: type.split(';')[0] }));
      };
      onFinished = () => {
        onFinished = null;
        setTimeout(() => recorder.stop(), 1500); // hold on the finished city for a moment
      };
      recorder.start();
      setPlaying(true);
    });
  }

  const menu = $('sharemenu');
  $('share').addEventListener('click', () => { menu.hidden = !menu.hidden; });
  $('share-link').addEventListener('click', async () => {
    menu.hidden = true;
    const url = location.origin + location.pathname + location.search + stateHash();
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    } catch {
      history.replaceState(null, '', stateHash());
      toast('Copy the address from the address bar');
    }
  });
  $('share-png').addEventListener('click', async () => {
    menu.hidden = true;
    try {
      download(await capturePng(), `${slug}.png`);
    } catch (err) {
      toast((err as Error).message);
    }
  });
  $('share-video').addEventListener('click', async () => {
    menu.hidden = true;
    if (exporting) return;
    try {
      toast('Recording 20 seconds...');
      const blob = await captureVideo();
      download(blob, `${slug}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`);
    } catch (err) {
      toast((err as Error).message);
    }
  });

  const pace = new Pace();
  const eyeWas = new THREE.Vector3();
  const back = new THREE.Vector3();
  const lookWas = new THREE.Quaternion();
  for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'input'] as const) addEventListener(type, () => pace.stir(performance.now()), { passive: true, capture: true });

  let last = performance.now();
  function frame(now: number): void {
    requestAnimationFrame(frame);
    // paused, at rest, nothing being built: thirty frames a second are enough. Each one drawn covers the time of those left out.
    if (!exporting && pace.skip(now)) return;
    const dt = Math.min(0.1, (now - last) / 1000); // a hidden tab resumes without a time jump
    const before = last;
    last = now;

    if (playing) {
      playhead = Math.min(1, playhead + (dt * Number(speedSel.value)) / duration);
      let steps = 0;
      while (sim.cursor < sim.length && schedule[sim.cursor] <= playhead && steps < MAX_STEPS_PER_FRAME) {
        applyOps(sim.step());
        steps++;
      }
      // over the per-frame budget: hold the clock so the rest carries into the next frame
      if (steps === MAX_STEPS_PER_FRAME && sim.cursor < sim.length) playhead = Math.min(playhead, schedule[sim.cursor]);
      if (sim.cursor >= sim.length) {
        setPlaying(false);
        if (!exporting) startFinale();
        onFinished?.();
      }
    }

    // When a commit touches a crowd of files, showing the result beats animating every one of them.
    const crowd = dirty.size > 60;
    const changed = dirty.size > 0;
    view.animDuration = Math.max(0.2, 0.8 / Math.sqrt(Number(speedSel.value)));
    for (const file of dirty) view.drawFile(file, crowd ? undefined : fresh.has(file) ? 'grow' : bumped.has(file) ? 'pop' : undefined);
    dirty.clear();
    fresh.clear();
    bumped.clear();
    view.update(dt);
    frameCity(dt);
    controls.update();
    // dragged out to sea, or under the ground: bring the place looked at back to the edge of town, and the eye along with it
    const look = controls.target;
    back.set(
      THREE.MathUtils.clamp(look.x, town.min[0], town.max[0]),
      THREE.MathUtils.clamp(look.y, 0, land.peak),
      THREE.MathUtils.clamp(look.z, town.min[1], town.max[1]),
    ).sub(look);
    if (back.lengthSq() > 0) {
      look.add(back);
      camera.position.add(back);
    }
    controls.maxDistance = farthest(islandReach, camera.aspect); // the window may have changed shape
    // a frame after a skipped one took twice as long by design: not one for the governor to judge
    tune(now, now - before, !pace.calm);
    // a camera easing to rest creeps for seconds by less than anyone could see: that is at rest
    const moved = eyeWas.distanceToSquared(camera.position) > 1e-8 || Math.abs(lookWas.dot(camera.quaternion)) < 1 - 1e-10;
    if (playing || changed || view.busy || moved) pace.stir(now);
    eyeWas.copy(camera.position);
    lookWas.copy(camera.quaternion);
    nameDistricts(now);
    if (!$('tags').hidden) tags.update(camera, innerWidth, innerHeight);
    updateStats(now);
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
  setPlaying(!restoreState()); // a shared link opens paused on its moment; otherwise the replay starts
  showSpeed();
  updateStats(performance.now()); // fill the panels before they are shown
  document.body.className = '';

  // handles for debugging and for automated checks
  Object.assign(window, {
    commitburg: {
      sim, city, info: renderer.info, renderer, scene, camera, capturePng, captureVideo, stateHash,
      load: () => ({ ...view.load(), quality: { ...quality }, level: governor.level }),
      /** take the steps down that a slow machine would, to see and measure them on a fast one */
      stepDown: (level: number) => {
        governor.level = Math.max(0, Math.min(qualities.length - 1, level));
        setLevel(governor.level);
      },
      cars: () => view.cars(),
      seek: (i: number) => { timeline.value = String(i); timeline.dispatchEvent(new Event('input')); },
      look: (px: number, py: number, pz: number, tx: number, ty: number, tz: number) => {
        autoFrame = false;
        camera.position.set(px, py, pz);
        controls.target.set(tx, ty, tz);
      },
    },
  });
}

wireOpen($<HTMLFormElement>('welcome-open'), (text) => { $('welcome-why').textContent = text; });
loadCity().then(start).catch((err: Error) => {
  if (err instanceof NoCity) welcome(err.message);
  else fail(`${err.message}\n\nGenerate one with:  bun run generate --repo <path> --out packages/viewer/public/city.json`);
});
