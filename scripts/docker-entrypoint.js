// Zero-dependency Docker entrypoint for HERO single-container deployment.
// Persists auto-generated CSPRNG secrets to /data/.hero_secrets.json when env vars are unset.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const SECRETS_PATH = process.env.HERO_SECRETS_PATH || '/data/.hero_secrets.json';

function loadOrCreateSecrets() {
  let stored = {};
  try {
    if (fs.existsSync(SECRETS_PATH)) {
      stored = JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8')) || {};
    }
  } catch {
    stored = {};
  }

  let dirty = false;
  if (!process.env.JWT_SECRET || !process.env.JWT_SECRET.trim()) {
    if (!stored.JWT_SECRET) {
      stored.JWT_SECRET = crypto.randomBytes(32).toString('hex');
      dirty = true;
    }
    process.env.JWT_SECRET = stored.JWT_SECRET;
  }

  if (!process.env.HERO_GATEWAY_KEY || !process.env.HERO_GATEWAY_KEY.trim()) {
    if (!stored.HERO_GATEWAY_KEY) {
      stored.HERO_GATEWAY_KEY = crypto.randomBytes(32).toString('hex');
      dirty = true;
    }
    process.env.HERO_GATEWAY_KEY = stored.HERO_GATEWAY_KEY;
  }

  if (dirty) {
    try {
      fs.mkdirSync(path.dirname(SECRETS_PATH), { recursive: true });
      fs.writeFileSync(SECRETS_PATH, JSON.stringify(stored, null, 2), { mode: 0o600 });
    } catch (err) {
      console.warn(`[HERO Docker] Could not persist generated secrets to ${SECRETS_PATH}: ${err.message}`);
    }
  }
}

loadOrCreateSecrets();

const backend = spawn('node', ['backend/dist/index.js'], { stdio: 'inherit', env: process.env });
const web = spawn('node', ['scripts/serve-offline.js'], { stdio: 'inherit', env: process.env });

const stop = (sig) => {
  backend.kill(sig);
  web.kill(sig);
};

process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));

const onExit = (code) => {
  stop('SIGTERM');
  process.exit(code ?? 1);
};

backend.on('exit', onExit);
web.on('exit', onExit);
