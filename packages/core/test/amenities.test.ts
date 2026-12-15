import { describe, expect, it } from 'vitest';
import { blockCapacity, planAmenities, type BlockUse } from '../src/amenities.ts';
import { defaultRules } from '../src/rules.default.ts';

const block = (bx: number, bz: number, files: number, civicTaken = false, parks = 0): BlockUse => ({ bx, bz, files, parks, civicTaken });

describe('blockCapacity', () => {
  it('leaves out the public corner, and the town square in the centre block', () => {
    expect(blockCapacity(defaultRules, 3, 3)).toBe(15);
    expect(blockCapacity(defaultRules, 0, 0)).toBe(11);
    expect(blockCapacity({ ...defaultRules, civicLots: false, townSquare: false }, 0, 0)).toBe(16);
  });
});

describe('planAmenities', () => {
  it('gives nothing to a neighbourhood that still has room', () => {
    expect(planAmenities(defaultRules, [block(2, 2, 11)])).toEqual([]);
    // two blocks, one full and one nearly empty: 17 of 30 lots
    expect(planAmenities(defaultRules, [block(2, 2, 15), block(3, 2, 2)])).toEqual([]);
  });

  it('gives a full block a pocket park on its own corner', () => {
    expect(planAmenities(defaultRules, [block(2, 2, 12)])).toEqual([{ bx: 2, bz: 2, kind: 'pocket' }]);
  });

  it('gives a neighbourhood with many buildings a square', () => {
    const cell = [block(2, 2, 15), block(3, 2, 15), block(2, 3, 14)];
    expect(planAmenities(defaultRules, cell)).toEqual([{ bx: 2, bz: 2, kind: 'square' }]);
  });

  it('builds one public space per neighbourhood, not one per block', () => {
    const blocks = [block(2, 2, 15), block(3, 2, 15), block(2, 3, 15), block(3, 3, 15), block(4, 2, 15)];
    const out = planAmenities(defaultRules, blocks);
    expect(out).toEqual([{ bx: 2, bz: 2, kind: 'square' }, { bx: 4, bz: 2, kind: 'pocket' }]);
  });

  it('moves to another corner of the neighbourhood when a file has taken the first', () => {
    const cell = [block(2, 2, 15, true), block(3, 2, 15), block(2, 3, 15)];
    expect(planAmenities(defaultRules, cell)).toEqual([{ bx: 3, bz: 2, kind: 'square' }]);
    expect(planAmenities(defaultRules, [block(2, 2, 15, true)])).toEqual([]);
  });

  it('does not depend on the order of the blocks', () => {
    const blocks = [block(-2, -2, 15), block(-1, -2, 15), block(-2, -1, 13), block(5, 5, 15), block(0, 0, 11)];
    expect(planAmenities(defaultRules, [...blocks].reverse())).toEqual(planAmenities(defaultRules, blocks));
  });

  it('counts the centre block against its smaller capacity', () => {
    expect(planAmenities(defaultRules, [block(0, 0, 9)])).toEqual([{ bx: 0, bz: 0, kind: 'pocket' }]);
    expect(planAmenities(defaultRules, [block(0, 0, 8)])).toEqual([]);
  });

  it('adds nothing where parks already cover the open-space share', () => {
    // 3 parks in 15 lots is 20%: green enough. 2 in 15 is 13%: not yet.
    expect(planAmenities(defaultRules, [block(2, 2, 15, false, 3)])).toEqual([]);
    expect(planAmenities(defaultRules, [block(2, 2, 15, false, 2)])).toEqual([{ bx: 2, bz: 2, kind: 'pocket' }]);
    // counted over the whole neighbourhood, not block by block
    expect(planAmenities(defaultRules, [block(2, 2, 15, false, 5), block(3, 2, 15)])).toEqual([]);
  });

  it('can be turned off, and needs the public corners to exist', () => {
    expect(planAmenities({ ...defaultRules, publicSpaceShare: 0 }, [block(2, 2, 15)])).toEqual([]);
    expect(planAmenities({ ...defaultRules, civicLots: false }, [block(2, 2, 16)])).toEqual([]);
  });
});
