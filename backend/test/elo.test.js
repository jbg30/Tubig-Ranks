import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { calculateEloChange } from '../utils/elo.js';
import { RANKS, getRankName } from '../utils/ranks.js';

describe('Elo change', () => {
  test('is half the K-factor between equal players', () => {
    assert.equal(calculateEloChange(1000, 1000, true, 40), 20);
    assert.equal(calculateEloChange(1000, 1000, false, 40), -20);
  });

  test('rewards beating a stronger opponent more than a weaker one', () => {
    assert.equal(calculateEloChange(1000, 1400, true, 40), 36);
    assert.equal(calculateEloChange(1400, 1000, true, 40), 4);
  });

  test('punishes losing to a weaker opponent more than to a stronger one', () => {
    assert.equal(calculateEloChange(1400, 1000, false, 40), -36);
    assert.equal(calculateEloChange(1000, 1400, false, 40), -4);
  });
});

describe('ranks', () => {
  test('change exactly at their boundaries', () => {
    const boundaries = [
      [0, 'Coal'], [999, 'Coal'],
      [1000, 'Bronze'], [1099, 'Bronze'],
      [1100, 'Silver'], [1199, 'Silver'],
      [1200, 'Gold'], [1299, 'Gold'],
      [1300, 'Amethyst'], [1399, 'Amethyst'],
      [1400, 'Emerald'], [1499, 'Emerald'],
      [1500, 'Ruby'], [1599, 'Ruby'],
      [1600, 'Diamond'], [5000, 'Diamond'],
    ];
    for (const [mmr, name] of boundaries) assert.equal(getRankName(mmr), name, `at ${mmr}`);
  });

  test('have no gaps or overlaps', () => {
    for (let i = 1; i < RANKS.length; i += 1) {
      assert.equal(RANKS[i].min, RANKS[i - 1].max + 1, `${RANKS[i - 1].name} to ${RANKS[i].name}`);
    }
  });
});
