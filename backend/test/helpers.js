import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import User from '../models/User.js';

export const TEST_JWT_SECRET = 'test-secret';
const BACKEND_DIR = fileURLToPath(new URL('..', import.meta.url));

// Every run gets its own database and drops it afterwards. MONGO_URI is not used here on
// purpose, so the tests can never touch the real database.
const MONGO_SERVER = process.env.TEST_MONGO_SERVER || 'mongodb://127.0.0.1:27017';
const DB_NAME = `tubig_test_${process.pid}_${Date.now()}`;
const MONGO_URI = `${MONGO_SERVER}/${DB_NAME}?directConnection=true`;

const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });

const getFreePort = async () => {
  const server = http.createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
};

// Stands in for Resend: keeps the emails instead of sending them.
const startMailbox = async () => {
  const mailbox = { emails: [], rejectAll: false };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    res.setHeader('Content-Type', 'application/json');
    if (mailbox.rejectAll) {
      res.statusCode = 403;
      res.end(JSON.stringify({ statusCode: 403, name: 'validation_error', message: 'Rejected by test' }));
      return;
    }
    mailbox.emails.push(JSON.parse(body));
    res.end(JSON.stringify({ id: 'test-email' }));
  });
  const port = await listen(server);

  mailbox.url = `http://127.0.0.1:${port}`;
  mailbox.lastTo = (address) => mailbox.emails.findLast((email) => [email.to].flat().includes(address));
  mailbox.lastTokenTo = (address) => mailbox.lastTo(address)?.html.match(/token=(\w+)/)?.[1];
  mailbox.close = () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  return mailbox;
};

const waitUntilReady = async (baseUrl, child, getOutput) => {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      if ((await fetch(`${baseUrl}/api/health`)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The backend did not start:\n${getOutput()}`);
};

// Runs the real server.js against the test database and the fake mailbox.
// Request paths are relative to basePath, for example '/api/users'.
export const startApp = async (basePath) => {
  await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 });
  await User.init(); // the unique indexes must exist before the first signup

  const mailbox = await startMailbox();
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  let output = '';
  const child = spawn(process.execPath, ['server.js'], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      MONGO_URI,
      JWT_SECRET: TEST_JWT_SECRET,
      CLIENT_URL: 'http://localhost:5173',
      RESEND_API_KEY: 're_test',
      RESEND_BASE_URL: mailbox.url,
      EMAIL_FROM: 'test@example.com',
    },
  });
  child.stdout.on('data', (data) => { output += data; });
  child.stderr.on('data', (data) => { output += data; });

  const stop = async () => {
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await exited;
    }
    await mailbox.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  };

  try {
    await waitUntilReady(baseUrl, child, () => output);
  } catch (error) {
    await stop();
    throw error;
  }

  const request = async (method, path, { body, token } = {}) => {
    const res = await fetch(`${baseUrl}${basePath}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };

  return {
    mailbox,
    stop,
    get: (path, token) => request('GET', path, { token }),
    post: (path, body, token) => request('POST', path, { body, token }),
  };
};
