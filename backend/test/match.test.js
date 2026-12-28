import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import jwt from 'jsonwebtoken';
import Match from '../models/Match.js';
import User from '../models/User.js';
import { startApp, TEST_JWT_SECRET } from './helpers.js';

let app;
let userCount = 0;

before(async () => { app = await startApp('/api/matches'); });
after(async () => { await app?.stop(); });

const createPlayer = async (mmr = 1000, details = {}) => {
  userCount += 1;
  const user = await User.create({
    username: `player${userCount}`, password: 'unused', mmr, isPlaced: true, status: 'in-game', ...details,
  });
  const id = user._id.toString();
  return { id, token: jwt.sign({ id }, TEST_JWT_SECRET) };
};

const startMatch = async (teamA, teamB) => {
  const match = await Match.create({
    mode: `${teamA.length}v${teamB.length}`,
    maxPlayers: teamA.length + teamB.length,
    status: 'active',
    players: [
      ...teamA.map((player) => ({ userId: player.id, team: 'A' })),
      ...teamB.map((player) => ({ userId: player.id, team: 'B' })),
    ],
  });
  return match._id.toString();
};

const report = (matchId, player, winningTeam) =>
  app.post(`/${matchId}/result`, { winningTeam }, player.token);

const getMmrs = (...players) =>
  Promise.all(players.map(async (player) => (await User.findById(player.id)).mmr));

const assertError = (res, status, message) => {
  assert.deepEqual({ status: res.status, error: res.body.error }, { status, error: message });
};

describe('reporting a 1v1', () => {
  test('applies the points once both players agree', async () => {
    const [winner, loser] = [await createPlayer(), await createPlayer()];
    const matchId = await startMatch([winner], [loser]);

    assert.deepEqual((await report(matchId, winner, 'A')).body, { status: 'pending', reportsNeeded: 1 });
    assert.deepEqual(await getMmrs(winner, loser), [1000, 1000]);

    assert.deepEqual((await report(matchId, loser, 'A')).body, { status: 'completed', winningTeam: 'A' });
    assert.deepEqual(await getMmrs(winner, loser), [1025, 990]);

    const match = await Match.findById(matchId);
    assert.equal(match.status, 'completed');
    assert.deepEqual(match.players.map((player) => player.eloChange), [25, -10]);
    assert.equal((await User.findById(winner.id)).status, 'idle');
  });

  test('is disputed, without points, when the players disagree', async () => {
    const [a, b] = [await createPlayer(), await createPlayer()];
    const matchId = await startMatch([a], [b]);
    await report(matchId, a, 'A');

    assert.deepEqual((await report(matchId, b, 'B')).body, { status: 'disputed' });
    assert.deepEqual(await getMmrs(a, b), [1000, 1000]);
    assert.equal((await User.findById(a.id)).status, 'idle');
  });

  test('refuses a second report, an outsider and a finished match', async () => {
    const [a, b, outsider] = [await createPlayer(), await createPlayer(), await createPlayer()];
    const matchId = await startMatch([a], [b]);

    assertError(await report(matchId, outsider, 'A'), 403, 'You are not part of this match');
    await report(matchId, a, 'A');
    assertError(await report(matchId, a, 'A'), 409, 'You already reported a result for this match');
    await report(matchId, b, 'A');
    assertError(await report(matchId, b, 'A'), 400, 'Match is already completed');
    assert.deepEqual(await getMmrs(a, b), [1025, 990]);
  });

  test('refuses a winner that is not team A or B', async () => {
    const [a, b] = [await createPlayer(), await createPlayer()];
    const matchId = await startMatch([a], [b]);
    for (const winningTeam of ['C', { $ne: 'A' }, undefined]) {
      assertError(await report(matchId, a, winningTeam), 400, 'winningTeam must be A or B');
    }
    assert.equal((await Match.findById(matchId)).reports.length, 0);
  });

  test('applies the points once when both reports arrive together', async () => {
    const [a, b] = [await createPlayer(), await createPlayer()];
    const matchId = await startMatch([a], [b]);
    await Promise.all([report(matchId, a, 'A'), report(matchId, b, 'A')]);

    assert.equal((await Match.findById(matchId)).status, 'completed');
    assert.deepEqual(await getMmrs(a, b), [1025, 990]);
  });
});

describe('reporting a 2v2', () => {
  const start2v2 = async () => {
    const players = await Promise.all([1000, 1200, 1100, 1100].map((mmr) => createPlayer(mmr)));
    return { players, matchId: await startMatch(players.slice(0, 2), players.slice(2)) };
  };

  test('cannot be decided by two players of the same team', async () => {
    const { players, matchId } = await start2v2();
    const [a1, a2, b1] = players;
    await report(matchId, a1, 'A');

    assertError(await report(matchId, a2, 'A'), 409, 'Your team already reported a result for this match');
    assert.equal((await Match.findById(matchId)).status, 'active');
    assert.deepEqual(await getMmrs(...players), [1000, 1200, 1100, 1100]);

    assert.equal((await report(matchId, b1, 'B')).body.status, 'disputed');
    assert.deepEqual(await getMmrs(...players), [1000, 1200, 1100, 1100]);
  });

  test("applies points against the other team's average once both teams agree", async () => {
    const { players, matchId } = await start2v2();
    await report(matchId, players[1], 'A');

    assert.equal((await report(matchId, players[2], 'A')).body.status, 'completed');
    assert.deepEqual(await getMmrs(...players), [1032, 1214, 1088, 1088]);
  });

  test('takes one report per team when all four arrive together', async () => {
    const { players, matchId } = await start2v2();
    await Promise.all(players.map((player) => report(matchId, player, 'A')));

    const match = await Match.findById(matchId);
    const teamOf = (userId) => match.players.find((player) => player.userId.equals(userId)).team;
    assert.equal(match.status, 'completed');
    assert.deepEqual(match.reports.map((entry) => teamOf(entry.reportedBy)).sort(), ['A', 'B']);
    assert.deepEqual(await getMmrs(...players), [1032, 1214, 1088, 1088]);
  });
});

describe('rank and placement', () => {
  test('records a rank change only for the player who crossed a boundary', async () => {
    const [winner, loser] = [await createPlayer(1099), await createPlayer(1099)];
    const matchId = await startMatch([winner], [loser]);
    await report(matchId, winner, 'A');
    await report(matchId, loser, 'A');

    const [won, lost] = [await User.findById(winner.id), await User.findById(loser.id)];
    assert.equal(won.mmr, 1124);
    assert.deepEqual([won.lastRankChange.from, won.lastRankChange.to], ['Bronze', 'Silver']);
    assert.equal(lost.mmr, 1089);
    assert.equal(lost.lastRankChange?.to ?? null, null);
  });

  test('places a player after the fifth game, not before', async () => {
    const newcomer = await createPlayer(1000, {
      isPlaced: false, placementGamesPlayed: 3, placementWins: 3, placementOpponentMmrs: [1000, 1000, 1000],
    });
    const playAndWin = async () => {
      const opponent = await createPlayer(1000);
      const matchId = await startMatch([newcomer], [opponent]);
      await report(matchId, newcomer, 'A');
      await report(matchId, opponent, 'A');
      return User.findById(newcomer.id);
    };

    const afterFour = await playAndWin();
    assert.deepEqual([afterFour.isPlaced, afterFour.placementGamesPlayed, afterFour.mmr], [false, 4, 1030]);

    // +27 for the win, +50 for five wins out of five, -14 for being above the opponents' average.
    const afterFive = await playAndWin();
    assert.deepEqual([afterFive.isPlaced, afterFive.placementGamesPlayed, afterFive.mmr], [true, 5, 1093]);
    assert.deepEqual([afterFive.lastRankChange.from, afterFive.lastRankChange.to], ['Unranked', 'Bronze']);
  });

  test('never places a player below 900', async () => {
    const newcomer = await createPlayer(900, {
      isPlaced: false, placementGamesPlayed: 4, placementWins: 0, placementOpponentMmrs: [900, 900, 900, 900],
    });
    const opponent = await createPlayer(900);
    const matchId = await startMatch([newcomer], [opponent]);
    await report(matchId, newcomer, 'B');
    await report(matchId, opponent, 'B');

    const placed = await User.findById(newcomer.id);
    assert.deepEqual([placed.isPlaced, placed.mmr], [true, 900]);
  });
});

test('leaving abandons the match without points', async () => {
  const [a, b] = [await createPlayer(), await createPlayer()];
  const matchId = await startMatch([a], [b]);
  assert.equal((await app.post('/leave', { matchId }, a.token)).status, 200);

  assert.equal((await Match.findById(matchId)).status, 'abandoned');
  assertError(await report(matchId, b, 'B'), 400, 'Match is already abandoned');
  assert.deepEqual(await getMmrs(a, b), [1000, 1000]);
  assert.equal((await User.findById(b.id)).status, 'idle');
});
