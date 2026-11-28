import { describe, expect, it } from 'vitest';
import { parsePcRange } from './pc-range';

describe('parsePcRange', () => {
  it('parses single numbers and ranges', () => {
    expect([...parsePcRange('1-3, 5, 8-6')]).toEqual([1, 2, 3, 5, 6, 7, 8]);
  });

  it('ignores empty or invalid tokens', () => {
    expect([...parsePcRange(' , abc, 4 , ')]).toEqual([4]);
  });
});
