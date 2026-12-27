import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import User from '../models/User.js';
import { startApp } from './helpers.js';

const PASSWORD = 'pass1234';

let app;
let userCount = 0;

before(async () => { app = await startApp('/api/users'); });
after(async () => { await app?.stop(); });
beforeEach(() => { app.mailbox.rejectAll = false; });

// Each test signs up its own users, so tests don't depend on each other.
const signUp = async (overrides = {}) => {
  userCount += 1;
  const details = {
    username: `player${userCount}`,
    email: `player${userCount}@example.com`,
    password: PASSWORD,
    ...overrides,
  };
  const res = await app.post('/register', details);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { ...details, id: res.body._id, token: res.body.token, body: res.body };
};

const logIn = (username, password = PASSWORD) => app.post('/login', { username, password });

const assertError = (res, status, message) => {
  assert.deepEqual({ status: res.status, error: res.body.error }, { status, error: message });
};

describe('signup', () => {
  test('creates an account, logs in and sends a verification email', async () => {
    const user = await signUp({ email: 'New.Player@Example.com' });

    assert.ok(user.token);
    assert.equal(user.body.email, 'new.player@example.com');
    assert.equal(user.body.emailVerified, false);
    assert.equal(user.body.password, undefined);
    assert.equal(user.body.emailVerifyTokenHash, undefined);
    assert.ok(app.mailbox.lastTokenTo('new.player@example.com'));
  });

  test('rejects a taken username, whatever its case or outer spaces', async () => {
    const user = await signUp();
    for (const username of [user.username, user.username.toUpperCase(), ` ${user.username.toUpperCase()} `]) {
      const res = await app.post('/register', { username, email: 'other@example.com', password: PASSWORD });
      assertError(res, 409, 'Username already taken');
    }
  });

  test('rejects a taken email, whatever its case', async () => {
    const user = await signUp();
    const res = await app.post('/register', {
      username: 'someone-else', email: user.email.toUpperCase(), password: PASSWORD,
    });
    assertError(res, 409, 'Email already in use');
  });

  test('rejects missing or invalid details', async () => {
    const valid = { username: 'valid-name', email: 'valid@example.com', password: PASSWORD };
    const missing = 'Username, password, and email are required';

    assertError(await app.post('/register', { ...valid, username: '   ' }), 400, missing);
    assertError(await app.post('/register', { ...valid, email: undefined }), 400, missing);
    assertError(await app.post('/register', { ...valid, email: 'nope' }), 400, 'Enter a valid email address');
    assertError(await app.post('/register', { ...valid, password: 'abc' }), 400, 'Password must be at least 4 characters');
  });

  test('creates one account when the same signup arrives several times at once', async () => {
    const details = { username: 'double-click', email: 'double@example.com', password: PASSWORD };
    const results = await Promise.all([1, 2, 3].map(() => app.post('/register', details)));
    assert.deepEqual(results.map((res) => res.status).sort(), [201, 409, 409]);
  });

  test('still works when the verification email is rejected', async () => {
    app.mailbox.rejectAll = true;
    const user = await signUp();
    assert.equal((await logIn(user.username)).status, 200);
  });
});

describe('login', () => {
  test('accepts the username in any case', async () => {
    const user = await signUp();
    const res = await logIn(user.username.toUpperCase());

    assert.equal(res.status, 200);
    assert.ok(res.body.token);
    assert.equal(res.body.needsEmailLink, false);
    assert.equal(res.body.password, undefined);
  });

  test('treats special characters in a username as plain text', async () => {
    const user = await signUp({ username: 'a.b*(c' });
    assert.equal((await logIn(user.username)).status, 200);
    assertError(await logIn('.*'), 401, 'Invalid username or password');
  });

  test('gives the same error for a wrong password and an unknown user', async () => {
    const user = await signUp();
    assertError(await logIn(user.username, 'wrong'), 401, 'Invalid username or password');
    assertError(await logIn('nobody-here'), 401, 'Invalid username or password');
  });

  test('rejects missing details and a password that is not text', async () => {
    const user = await signUp();
    assertError(await logIn(user.username, ''), 400, 'Username and password are required');
    assertError(await logIn(user.username, 12345), 400, 'Username and password are required');
  });
});

describe('changing username and password', () => {
  test('refuses a blank or taken username', async () => {
    const [user, other] = [await signUp(), await signUp()];
    assertError(await app.post('/update-username', { newUsername: '   ' }, user.token), 400, 'New username is required');
    assertError(
      await app.post('/update-username', { newUsername: ` ${other.username} ` }, user.token),
      409, 'Username already taken'
    );
    assert.equal((await logIn(user.username)).status, 200);
  });

  test('changes the password', async () => {
    const user = await signUp();
    const res = await app.post('/update-password', { currentPassword: PASSWORD, newPassword: 'changed1' }, user.token);

    assert.equal(res.status, 200);
    assert.equal((await logIn(user.username, 'changed1')).status, 200);
    assert.equal((await logIn(user.username)).status, 401);
  });

  // The frontend logs the user out on any 401.
  test('does not answer 401 when the current password is wrong', async () => {
    const user = await signUp();
    const res = await app.post('/update-password', { currentPassword: 'wrong', newPassword: 'changed1' }, user.token);
    assertError(res, 400, 'Current password is incorrect');
  });

  test('refuses a blank new password and keeps the old one', async () => {
    const user = await signUp();
    const res = await app.post('/update-password', { currentPassword: PASSWORD, newPassword: '' }, user.token);
    assertError(res, 400, 'Password must be at least 4 characters');
    assert.equal((await logIn(user.username)).status, 200);
  });
});

describe('password reset', () => {
  test('emails the username and a link that works once', async () => {
    const user = await signUp({ username: 'forgot<b>' });
    assert.equal((await app.post('/forgot-password', { email: ` ${user.email.toUpperCase()} ` })).status, 200);

    const email = app.mailbox.lastTo(user.email);
    assert.match(email.html, /forgot&#60;b&#62;/);

    const token = app.mailbox.lastTokenTo(user.email);
    assert.equal((await app.post('/reset-password', { token, newPassword: 'changed1' })).status, 200);
    assert.equal((await logIn(user.username, 'changed1')).status, 200);
    assertError(
      await app.post('/reset-password', { token, newPassword: 'again123' }),
      400, 'Invalid or expired reset link'
    );
  });

  test('does not reveal whether an email is registered', async () => {
    const res = await app.post('/forgot-password', { email: 'unknown@example.com' });
    assert.deepEqual(res, { status: 200, body: { status: 'sent' } });
    assert.equal(app.mailbox.lastTo('unknown@example.com'), undefined);
  });
});

describe('email', () => {
  test('is verified by the emailed link', async () => {
    const user = await signUp();
    const token = app.mailbox.lastTokenTo(user.email);

    assert.equal((await app.post('/verify-email', { token })).status, 200);
    assert.equal((await app.get(`/${user.id}`, user.token)).body.emailVerified, true);
    assertError(await app.post('/verify-email', { token }), 400, 'Invalid or expired verification link');
    assertError(await app.post('/resend-verification', {}, user.token), 400, 'Email is already verified');
  });

  test('is only shown to its owner', async () => {
    const [user, other] = [await signUp(), await signUp()];
    assert.equal((await app.get(`/${user.id}`, user.token)).body.email, user.email);

    const seenByOther = (await app.get(`/${user.id}`, other.token)).body;
    assert.equal(seenByOther.username, user.username);
    assert.equal(seenByOther.email, undefined);
    assert.equal(seenByOther.emailVerified, undefined);
  });

  test('can be changed, and has to be verified again', async () => {
    const user = await signUp();
    await app.post('/verify-email', { token: app.mailbox.lastTokenTo(user.email) });

    const res = await app.post(
      '/update-email', { newEmail: ' Changed@Example.com ', currentPassword: PASSWORD }, user.token
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.email, 'changed@example.com');
    assert.equal(res.body.emailVerified, false);
    assert.equal(res.body.emailSent, true);

    const token = app.mailbox.lastTokenTo('changed@example.com');
    assert.equal((await app.post('/verify-email', { token })).status, 200);
  });

  test('changing it cancels links sent to the old address', async () => {
    const user = await signUp();
    const verifyToken = app.mailbox.lastTokenTo(user.email);
    await app.post('/forgot-password', { email: user.email });
    const resetToken = app.mailbox.lastTokenTo(user.email);
    assert.notEqual(resetToken, verifyToken);

    const res = await app.post(
      '/update-email', { newEmail: 'moved@example.com', currentPassword: PASSWORD }, user.token
    );
    assert.equal(res.status, 200);
    assertError(await app.post('/verify-email', { token: verifyToken }), 400, 'Invalid or expired verification link');
    assertError(
      await app.post('/reset-password', { token: resetToken, newPassword: 'changed1' }),
      400, 'Invalid or expired reset link'
    );
  });

  test('cannot be changed without a session, the password and a free, valid address', async () => {
    const [user, other] = [await signUp(), await signUp()];
    const change = (newEmail, currentPassword = PASSWORD) =>
      app.post('/update-email', { newEmail, currentPassword }, user.token);

    assert.equal((await app.post('/update-email', { newEmail: 'x@example.com', currentPassword: PASSWORD })).status, 401);
    assertError(await change('x@example.com', 'wrong'), 400, 'Current password is incorrect');
    assertError(await change('x@example.com', ''), 400, 'Current password is required');
    assertError(await change('nope'), 400, 'Enter a valid email address');
    assertError(await change(other.email.toUpperCase()), 409, 'Email already in use');
    assertError(await change(user.email), 400, 'That is already your email');
    assert.equal((await app.get(`/${user.id}`, user.token)).body.email, user.email);
  });

  test('says so when the verification email could not be sent', async () => {
    const user = await signUp();
    app.mailbox.rejectAll = true;
    const res = await app.post(
      '/update-email', { newEmail: 'unsent@example.com', currentPassword: PASSWORD }, user.token
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.emailSent, false);
  });

  test('verification can be resent, but not twice within a minute', async () => {
    const user = await signUp();
    assertError(
      await app.post('/resend-verification', {}, user.token),
      429, 'Please wait a minute before sending another email'
    );

    // Pretend the first email went out two minutes ago.
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000 - 2 * 60 * 1000);
    await User.updateOne({ _id: user.id }, { emailVerifyExpires: expires });

    const firstToken = app.mailbox.lastTokenTo(user.email);
    const res = await app.post('/resend-verification', {}, user.token);
    assert.deepEqual(res, { status: 200, body: { emailSent: true } });
    assert.notEqual(app.mailbox.lastTokenTo(user.email), firstToken);
  });

  test('can be linked once to an older account without one', async () => {
    const user = await signUp();
    await User.updateOne({ _id: user.id }, { $unset: { email: '' } });
    assert.equal((await logIn(user.username)).body.needsEmailLink, true);

    const res = await app.post('/link-email', { email: 'linked@example.com' }, user.token);
    assert.deepEqual(res, { status: 200, body: { status: 'linked', emailSent: true } });
    assert.equal((await logIn(user.username)).body.needsEmailLink, false);
    assertError(
      await app.post('/link-email', { email: 'second@example.com' }, user.token),
      409, 'Account already has an email linked'
    );
  });
});
