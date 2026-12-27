import mongoose from 'mongoose';

// Never sent to any client, not even to the account's owner.
const SECRET_FIELDS = [
  'password',
  'emailVerifyTokenHash',
  'emailVerifyExpires',
  'passwordResetTokenHash',
  'passwordResetExpires',
];
// Only sent to the account's owner, through toOwnerJSON().
const OWNER_FIELDS = ['email', 'emailVerified', 'isAdmin'];

// Private fields are `select: false`, so queries and populates leave them out unless
// they are asked for by name. Code that needs one has to select it, for example
// User.findById(id).select('+password').
export const OWNER_SELECT = OWNER_FIELDS.map((field) => `+${field}`).join(' ');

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
    select: false,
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
    select: false,
  },
  tournamentPoints: {
    type: Number,
    default: 0,
  },
  isDeleted: {
    type: Boolean,
    default: false,
  },
}, {
  timestamps: true,
  toJSON: {
    // Second layer: a document that was loaded with private fields, or just created,
    // still drops them when it is sent in a response.
    transform: (doc, ret) => {
      for (const field of [...SECRET_FIELDS, ...OWNER_FIELDS]) delete ret[field];
      return ret;
    },
  },
});

// What users may see about their own account. Load the document with OWNER_SELECT.
userSchema.methods.toOwnerJSON = function () {
  const json = this.toJSON();
  for (const field of OWNER_FIELDS) json[field] = this[field];
  return json;
};

userSchema.statics.isAdminId = async function (userId) {
  return Boolean(await this.exists({ _id: userId, isAdmin: true, isDeleted: { $ne: true } }));
};

const User = mongoose.model('User', userSchema);

export default User;