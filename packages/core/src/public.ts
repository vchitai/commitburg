import type { Rules } from './rules.default.ts';
import { publicSquare } from './layout.ts';

/**
 * Public buildings earned by size, the way planning standards count them: so many school
 * places per thousand residents. Here a district gets one public building for every
 * `publicFiles` buildings standing in it.
 *
 * The land is set aside by layout before it is needed: the middle four lots of certain
 * blocks of a district are never handed to a file (see publicSquare). The building goes up
 * once the district has grown to the size that earns it, and comes down if it shrinks back.
 */

/** every third one is a library, every tenth a landmark with a tower, the rest are schools */
export type PublicKind = 'school' | 'library' | 'landmark';

export interface PublicBuilding {
  bx: number;
  bz: number;
  district: number;
  /** 1 for the district's first public building, 2 for its second, ... */
  ordinal: number;
  kind: PublicKind;
  /** false while the square is set aside but the district is not yet large enough */
  built: boolean;
}

export function publicKind(ordinal: number): PublicKind {
  return ordinal % 10 === 0 ? 'landmark' : ordinal % 3 === 0 ? 'library' : 'school';
}

/**
 * Every public square claimed so far and whether its building stands.
 * `files` is the number of buildings on lots of their own in a district.
 */
export function planPublic(
  rules: Rules,
  districts: readonly { blocks: readonly (readonly [number, number])[] }[],
  files: (district: number) => number,
): PublicBuilding[] {
  const out: PublicBuilding[] = [];
  if (rules.publicFiles <= 0) return out;
  districts.forEach((d, district) => {
    d.blocks.forEach(([bx, bz], index) => {
      const ordinal = publicSquare(rules, index);
      // the middle of the centre block is the town square already
      if (ordinal === 0 || (rules.townSquare && bx === 0 && bz === 0)) return;
      out.push({ bx, bz, district, ordinal, kind: publicKind(ordinal), built: files(district) >= ordinal * rules.publicFiles });
    });
  });
  return out;
}
