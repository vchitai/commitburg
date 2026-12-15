/**
 * Replay a city.json end to end and report what the weekend-1 exit criteria ask for:
 * does any building ever change its lot, and how long does the replay take.
 *
 *   bun scripts/check-city.ts path/to/city.json
 */
import { readFileSync } from 'node:fs';
import { Sim, lotKey, type CityJson, type Group } from '../packages/core/src/index.ts';

const file = process.argv[2];
if (!file) {
  process.stderr.write('usage: tsx scripts/check-city.ts <city.json>\n');
  process.exit(1);
}
const city = JSON.parse(readFileSync(file, 'utf8')) as CityJson;

const sim = new Sim(city);
const lotOf = new Map<number, string>();
let moved = 0;
let ops = 0;
let maxOps = 0;
let peak = 0;

const t0 = performance.now();
while (sim.cursor < sim.length) {
  const out = sim.step();
  ops += out.length;
  maxOps = Math.max(maxOps, out.length);
  for (const op of out) {
    if (op.t === 'build') lotOf.set(op.file, lotKey(op.lot));
    else if (op.t === 'demolish') lotOf.delete(op.file);
    else if (op.t === 'rename') {
      lotOf.set(op.to, lotOf.get(op.file)!);
      lotOf.delete(op.file);
    }
  }
  peak = Math.max(peak, sim.buildings.size);
}
const replayMs = performance.now() - t0;

const mains = new Set<string>();
let doubleBooked = 0;
const groups: Partial<Record<Group, number>> = {};
const tiers = [0, 0, 0, 0, 0, 0];
const statuses: Record<string, number> = {};
for (const b of sim.buildings.values()) {
  const key = lotKey(b.lot);
  if (lotOf.get(b.path) !== key) moved++;
  if (!b.annex) {
    if (mains.has(key)) doubleBooked++;
    mains.add(key);
  }
  groups[b.group] = (groups[b.group] ?? 0) + 1;
  statuses[b.status] = (statuses[b.status] ?? 0) + 1;
  if (b.group === 'code') tiers[b.tier - 1]++;
}

const standing = sim.buildings.size;
const districts = sim.districts.length;
const blocks = sim.districts.reduce((n, d) => n + d.blocks.length, 0);
const demolished = sim.demolished;

const t1 = performance.now();
sim.seek(Math.floor(sim.length / 3));
const seekMs = performance.now() - t1;

process.stdout.write([
  `${city.repo.name}: ${sim.length} commits, ${city.paths.length} paths, ${city.authors.length} authors`,
  `  standing ${standing} (peak ${peak}), demolished ${demolished}, districts ${districts}, superblocks ${blocks}`,
  `  lot use ${(100 * mains.size / (blocks * sim.rules.blockLots ** 2)).toFixed(0)}% of claimed land`,
  `  groups ${JSON.stringify(groups)}`,
  `  code tiers 1..6 ${tiers.join(' / ')}`,
  `  status ${JSON.stringify(statuses)}`,
  `  ops ${ops} (largest commit ${maxOps})`,
  `  replay ${replayMs.toFixed(0)} ms, seek back to 1/3 ${seekMs.toFixed(0)} ms`,
  `  buildings that changed lot: ${moved}, double-booked lots: ${doubleBooked}`,
  '',
].join('\n'));
process.exitCode = moved + doubleBooked > 0 ? 1 : 0;
