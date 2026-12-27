import mongoose from 'mongoose';

// Fields marked select: false are private. They are left out of every query and
// populate() unless a handler asks for them, e.g. .select('+password').
const userSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true, // Username is required
    unique: true, // No duplicate usernames allowed
    trim: true, // Remove whitespace from both ends of the string
  },
  password: {
    type: String,
    required: true,
    select: false,
  },
  email: {
    type: String,
    unique: true,
    sparse: true, // allows multiple docs with no email while still enforcing uniqueness when present
    trim: true,
    lowercase: true,
    select: false,
  },
  emailVerified: {
    type: Boolean,
    default: false,
  },
  emailVerifyTokenHash: {
    type: String,
    default: null,
    select: false,
  },
  emailVerifyExpires: {
    type: Date,
    default: null,
    select: false,
  },
  passwordResetTokenHash: {
    type: String,
    default: null,
    select: false,
  },
  passwordResetExpires: {
    type: Date,
    default: null,
    select: false,
  },
  mmr: {
    type: Number,
    default: 1000, // Default MMR value for new users
  },
  status: {
    type: String,
    enum: ['idle', 'in-party', 'queued', 'in-game'],
    default: 'idle', // Default status for new users
  },
    isPlaced: {
    type: Boolean,
    default: false,
  },
  placementGamesPlayed: {
    type: Number,
    default: 0,
  },
  placementWins: {
    type: Number,
    default: 0,
  },
  placementOpponentMmrs: {
    type: [Number],
    default: [],
  },
  lastMatchEloChange: {
  type: Number,
  default: null,
  },
  lastRankChange: {
  from: { type: String, default: null },
  to: { type: String, default: null },
  },
  isApproved: {
  type: Boolean,
  default: false,
  },
  isAdmin: {
    type: Boolean,
    default: false,
  },
  tournamentPoints: {
    type: Number,
    default: 0,
  },
  isDeleted: {
    type: Boolean,
    default: false,
  },
}, { timestamps: true });

const User = mongoose.model('User', userSchema);

export default User;