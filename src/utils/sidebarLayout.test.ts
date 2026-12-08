import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeVisibleFollowedCap } from './sidebarLayout.ts';

describe('computeVisibleFollowedCap', () => {
  it('returns totalCount when all followed channels fit without scrolling or overflow', () => {
    assert.equal(
      computeVisibleFollowedCap({ availableHeightPx: 300, totalCount: 4 }),
      4
    );
    assert.equal(
      computeVisibleFollowedCap({ availableHeightPx: 0, totalCount: 3 }),
      3
    );
  });

  it('reserves space for the small expand tab when followed channels exceed screen height', () => {
    // 260px holds 1 + floor((260 - 40)/44) = 6 rows without tab,
    // or with 34px tab reserve: 226px -> 1 + floor(186/44) = 5 rows.
    assert.equal(
      computeVisibleFollowedCap({ availableHeightPx: 260, totalCount: 10 }),
      5
    );
    assert.equal(
      computeVisibleFollowedCap({ availableHeightPx: 260, totalCount: 6 }),
      6
    );
    assert.equal(
      computeVisibleFollowedCap({ availableHeightPx: 80, totalCount: 8 }),
      1
    );
    assert.equal(
      computeVisibleFollowedCap({ availableHeightPx: 50, totalCount: 8 }),
      0
    );
  });
});
