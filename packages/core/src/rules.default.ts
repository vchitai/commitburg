import type { Group } from './types.ts';

export interface Override {
  /** glob: `*` matches inside one path segment, `**` matches across segments */
  pattern: string;
  group: Group | 'ignore';
}

export interface Rules {
  /** lower bound in lines of tiers 2..6 */
  tierThresholds: number[];
  /** a building only drops a tier once it is below this share of the tier's lower bound */
  hysteresis: number;
  constructionCommits: number;
  constructionWindowDays: number;
  abandonedDays: number;
  /** commits touching more files than this spawn no vehicles and do not count as construction */
  giantCommitFiles: number;
  maxTripsPerCommit: number;
  /** lots per side of a superblock */
  blockLots: number;
  /** lots in one run segment; a second-level directory grows one segment at a time */
  segmentLots: number;
  /**
   * Reserve one lot per superblock for root-level files that are not code (README, config,
   * Dockerfile...). Without this they all pile up in the centre block.
   */
  civicLots: boolean;
  /** Keep the four middle lots of the centre block free as a square for the town hall (the root README). */
  townSquare: boolean;
  /**
   * A neighbourhood (2x2 blocks) gets a public space on a free civic lot once this share of
   * its lots is built on. 0 turns it off. See amenities.ts.
   */
  publicSpaceShare: number;
  /** from this many buildings in the neighbourhood, the public space is a square with a fountain */
  squareBuildings: number;
  /** a neighbourhood with at least this share of its lots in parks (docs) needs no public space added */
  openSpaceShare: number;
  /**
   * Put a test or a doc on the lot of the source file its name points to, wherever in the
   * repository it lives. Off: only a test next to its source in the same directory is paired.
   */
  pairByName: boolean;
  /**
   * A district earns one public building per this many buildings on lots of their own, and
   * land is set aside for it as the district grows. 0 turns public buildings off.
   */
  publicFiles: number;
  snapshotEvery: number;
  overrides: Override[];
}

/** Starting values. None of these thresholds has been tuned on real repositories yet. */
export const defaultRules: Rules = {
  tierThresholds: [30, 150, 400, 1000, 3000],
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
  overrides: [],
};
