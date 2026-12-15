/** Kind of change to one file in one commit. */
export type Kind = 'A' | 'M' | 'D' | 'R';

/** [path index, kind, lines added, lines deleted, new path index (R only)] */
export type Change = [path: number, kind: Kind, added: number, deleted: number, newPath?: number];

/** [unix time, author index, short sha, changes] */
export type Commit = [time: number, author: number, sha: string, changes: Change[]];

export interface CityJson {
  version: 1;
  repo: { name: string; head: string; generatedAt: number };
  authors: string[];
  paths: string[];
  commits: Commit[];
  tags: [time: number, name: string][];
  /**
   * Path indices the generator found to be machine-written, from `linguist-generated` in
   * .gitattributes or a "do not edit" header. Optional: older files do not have it.
   */
  generated?: number[];
  /**
   * True when the city was made from a list of files and not from history (see snapshot.ts).
   * Its commits are steps of convenience: they have no author, no date of their own, and
   * say nothing about which files were changed together.
   */
  preview?: boolean;
}

export type Group = 'generated' | 'test' | 'infra' | 'interface' | 'data' | 'docs' | 'config' | 'code' | 'other';
export type Status = 'construction' | 'normal' | 'abandoned';

/** A lot never changes once handed to a file. bx/bz address the superblock, x/z the lot inside it. */
export interface Lot {
  district: number;
  bx: number;
  bz: number;
  x: number;
  z: number;
}

export type Op =
  | { t: 'build'; file: number; lot: Lot; annex: boolean; group: Group; tier: number; floors: number; by: number }
  | { t: 'floors'; file: number; floors: number; by: number }
  | { t: 'tier'; file: number; tier: number }
  | { t: 'status'; file: number; status: Status }
  | { t: 'rename'; file: number; to: number }
  | { t: 'demolish'; file: number }
  | { t: 'move'; file: number; from: Lot; to: Lot; by: number }
  /** a car between two districts changed by one commit: `from` and `to` are the districts, the lots those of a file the commit changed in each */
  | { t: 'vehicle'; author: number; from: number; to: number; fromLot: Lot; toLot: Lot }
  | { t: 'landmark'; tag: string };

export interface Building {
  path: number;
  group: Group;
  lot: Lot;
  /** true when this is a test or a doc sharing the lot of the file it is about */
  annex: boolean;
  /** place on the lot: 0 for the building itself, 1 to 3 for a shed, 4 or 5 for a garden */
  slot: number;
  lines: number;
  tier: number;
  floors: number;
  /** code buildings only: author index of each floor, bottom to top */
  floorAuthors: number[];
  status: Status;
  /** times of the most recent commits that count toward "under construction" (max 3) */
  touches: number[];
  /** time of the last commit that touched the file */
  last: number;
}
