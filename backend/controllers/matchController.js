import Match from '../models/Match.js';
import User from '../models/User.js';
import { calculateEloChange } from '../utils/elo.js';
import { getKFactor, getRankName } from '../utils/ranks.js';
import Party from '../models/Party.js';

export const reportResult = async (req, res) => {
  try {
    const userId = req.userId;
    const { winningTeam } = req.body;

    if (winningTeam !== 'A' && winningTeam !== 'B') {
      return res.status(400).json({ error: 'winningTeam must be A or B' });
    }

    const initialMatch = await Match.findById(req.params.id);

    if (!initialMatch) {
      return res.status(404).json({ error: 'Match not found' });
    }

    if (initialMatch.status !== 'active') {
      return res.status(400).json({ error: `Match is already ${initialMatch.status}` });
    }

    const reporter = initialMatch.players.find((p) => p.userId.toString() === userId);
    if (!reporter) {
      return res.status(403).json({ error: 'You are not part of this match' });
    }

    // Each team gets one report, so two teammates can't confirm their own win.
    const teamUserIds = initialMatch.players
      .filter((p) => p.team === reporter.team)
      .map((p) => p.userId);

    // Atomic push guards against two simultaneous reports racing on a read-modify-save
    // and silently overwriting each other.
    const afterPush = await Match.findOneAndUpdate(
      { _id: req.params.id, status: 'active', 'reports.reportedBy': { $nin: teamUserIds } },
      { $push: { reports: { reportedBy: userId, winningTeam } } },
      { new: true }
    );

    if (!afterPush) {
      const current = await Match.findById(req.params.id);
      const alreadyReported = current?.reports.some((r) => r.reportedBy.toString() === userId);
      if (alreadyReported) {
        return res.status(409).json({ error: 'You already reported a result for this match' });
      }
      if (current?.status === 'active') {
        return res.status(409).json({ error: 'Your team already reported a result for this match' });
      }
      return res.status(200).json({ status: current?.status || 'unknown' });
    }

    if (afterPush.reports.length < 2) {
      return res.status(200).json({ status: 'pending', reportsNeeded: 2 - afterPush.reports.length });
    }

    // Atomic claim prevents two concurrent requests from both resolving the match
    // and applying elo changes twice.
    const match = await Match.findOneAndUpdate(
      { _id: req.params.id, status: 'active', resolving: { $ne: true } },
      { $set: { resolving: true } },
      { new: true }
    ).populate('players.userId');

    if (!match) {
      const current = await Match.findById(req.params.id);
      return res.status(200).json({ status: current?.status || 'unknown', winningTeam: current?.winningTeam ?? null });
    }

    const [firstReport, secondReport] = match.reports;

    if (firstReport.winningTeam !== secondReport.winningTeam) {
      match.status = 'disputed';
      await match.save();
      const playerIds = match.players.map((p) => p.userId._id);
      await User.updateMany({ _id: { $in: playerIds } }, { status: 'idle' });
      return res.status(200).json({ status: 'disputed' });
    }

    const finalWinningTeam = firstReport.winningTeam;

    const teamAPlayers = match.players.filter((p) => p.team === 'A');
    const teamBPlayers = match.players.filter((p) => p.team === 'B');

    const teamAAvgMmr = teamAPlayers.reduce((sum, p) => sum + p.userId.mmr, 0) / teamAPlayers.length;
    const teamBAvgMmr = teamBPlayers.reduce((sum, p) => sum + p.userId.mmr, 0) / teamBPlayers.length;

    const teamAWon = finalWinningTeam === 'A';

    const PLACEMENT_GAMES = 5;

    const processPlayer = async (player, didWin, opponentAvgMmr) => {
      const user = player.userId;
      const playerMmr = user.mmr;

      if (!user.isPlaced) {
        const eloChange = calculateEloChange(playerMmr, opponentAvgMmr, didWin, didWin ? 60 : 10);
        const newMmr = Math.max(900, playerMmr + eloChange);

        const newGamesPlayed = user.placementGamesPlayed + 1;
        const newWins = user.placementWins + (didWin ? 1 : 0);
        const newOpponentMmrs = [...user.placementOpponentMmrs, opponentAvgMmr];

        let updateData = {
          mmr: newMmr,
          placementGamesPlayed: newGamesPlayed,
          placementWins: newWins,
          placementOpponentMmrs: newOpponentMmrs,
          status: 'idle',
          lastMatchEloChange: null,
        };

        if (newGamesPlayed >= PLACEMENT_GAMES) {
          const ratio = newWins / PLACEMENT_GAMES;
          const wlBonus = Math.round((ratio - 0.5) * 100);

          const avgOpponent = newOpponentMmrs.reduce((a, b) => a + b, 0) / newOpponentMmrs.length;
          const gapBonus = Math.round(Math.max(-150, Math.min(150, (avgOpponent - newMmr) * 0.25)));

          const placementBonus = wlBonus + gapBonus;
          const finalMmr = Math.max(900, newMmr + placementBonus);

          updateData.mmr = finalMmr;
          updateData.isPlaced = true;
          updateData.lastMatchEloChange = placementBonus;
          updateData.lastRankChange = { from: 'Unranked', to: getRankName(finalMmr) };
        }

        await User.findByIdAndUpdate(user._id, { $set: updateData });

        const entry = match.players.find((mp) => mp.userId._id.toString() === user._id.toString());
        if (entry) entry.eloChange = updateData.lastMatchEloChange ?? 0;

      } else {
        const kFactor = getKFactor(playerMmr, didWin);
        const eloChange = calculateEloChange(playerMmr, opponentAvgMmr, didWin, kFactor);
        const rankBefore = getRankName(playerMmr);
        const rankAfter = getRankName(playerMmr + eloChange);

        await User.findByIdAndUpdate(user._id, {
          $inc: { mmr: eloChange },
          $set: {
            status: 'idle',
            lastMatchEloChange: eloChange,
            lastRankChange: rankBefore !== rankAfter ? { from: rankBefore, to: rankAfter } : null,
          },
        });

        const entry = match.players.find((mp) => mp.userId._id.toString() === user._id.toString());
        if (entry) entry.eloChange = eloChange;
      }
    };

    for (const p of teamAPlayers) await processPlayer(p, teamAWon, teamBAvgMmr);
    for (const p of teamBPlayers) await processPlayer(p, !teamAWon, teamAAvgMmr);

    match.status = 'completed';
    match.winningTeam = finalWinningTeam;
    await match.save();

    res.status(200).json({
      status: 'completed',
      winningTeam: finalWinningTeam,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const createMatch = async (req, res) => {
  try {
    const { mode, maxPlayers } = req.body;

    if (!mode || !maxPlayers) {
      return res.status(400).json({ error: 'mode and maxPlayers are required' });
    }

    const match = await Match.create({ mode, maxPlayers });
    res.status(201).json(match);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getMatches = async (req, res) => {
  try {
    const matches = await Match.find().populate('players.userId');
    res.status(200).json(matches);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getMatchById = async (req, res) => {
  try {
    const match = await Match.findById(req.params.id).populate('players.userId');

    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }

    res.status(200).json(match);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getMatchHistory = async (req, res) => {
  try {
    const { userId } = req.params;

    const matches = await Match.find({
      'players.userId': userId,
      status: { $in: ['completed', 'abandoned', 'disputed'] },
    })
      .populate('players.userId')
      .sort({ updatedAt: -1 })
      .limit(20);

    res.status(200).json(matches);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getPlayerStats = async (req, res) => {
  try {
    const { userId } = req.params;

    const matches = await Match.find({
      'players.userId': userId,
      status: 'completed',
    });

    let wins = 0;
    let losses = 0;

    matches.forEach((match) => {
      const playerEntry = match.players.find((p) => p.userId.toString() === userId);
      if (playerEntry?.team === match.winningTeam) {
        wins++;
      } else {
        losses++;
      }
    });

    res.status(200).json({ wins, losses, totalGames: wins + losses });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const leaveMatch = async (req, res) => {
  try {
    const userId = req.userId;
    const { matchId } = req.body;

    const user = await User.findById(userId);
    if (user) {
      user.status = 'idle';
      await user.save();
    }

    if (matchId) {
      const match = await Match.findById(matchId);
      const isPlayerInMatch = match?.players.some((p) => p.userId.toString() === userId);
      if (isPlayerInMatch && match.status === 'active') {
        match.status = 'abandoned';
        await match.save();

        const otherPlayerIds = match.players
          .map((p) => p.userId.toString())
          .filter((id) => id !== userId);

        await User.updateMany(
          { _id: { $in: otherPlayerIds } },
          { status: 'idle' }
        );
      }
    }

    res.status(200).json({ status: 'ok' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const createChallengeMatch = async (req, res) => {
  try {
    const challengerId = req.userId;
    const { opponentId } = req.body;

    const party = await Party.findOne({
      status: 'active',
      members: { $all: [challengerId, opponentId] },
    });

    if (!party) {
      return res.status(400).json({ error: 'You must be in a party together to challenge each other' });
    }

    const match = await Match.create({
      mode: '1v1',
      maxPlayers: 2,
      players: [
        { userId: challengerId, team: 'A' },
        { userId: opponentId, team: 'B' },
      ],
      status: 'active',
    });

    await User.updateMany(
      { _id: { $in: [challengerId, opponentId] } },
      { status: 'in-game' }
    );

    res.status(201).json(match);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};
// populate players swaps the ObjectId with the actual user document, allowing you to access user details directly in the match response