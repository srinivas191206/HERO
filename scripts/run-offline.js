// Zero-dependency offline launcher with unified, color-coded logs for HERO (:5001 backend + :3005 web).
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const BACKEND_DIR = path.join(ROOT_DIR, 'backend');
const BACKEND_PORT = Number(process.env.PORT || 5001);
const WEB_PORT = Number(process.env.HERO_WEB_PORT || 3005);
const SHOULD_OPEN = process.argv.includes('--open');
const SHOULD_LAUNCH_ELECTRON = process.argv.includes('--electron');

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
};

function getLanIPs() {
  const ips = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function timestamp() {
  const now = new Date();
  return now.toTimeString().slice(0, 8);
}

function attachPrefixedStream(stream, label, color, isError) {
  let buffer = '';
  const writeLine = (line) => {
    const out = isError ? process.stderr : process.stdout;
    const textColor = isError ? C.red : '';
    const resetText = isError ? C.reset : '';
    out.write(
      `${C.dim}${timestamp()}${C.reset} ${C.bold}${color}[${label}]${C.reset} ${textColor}${line}${resetText}\n`
    );
  };

  stream.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length > 0) writeLine(line);
    }
  });

  stream.on('end', () => {
    if (buffer.trim().length > 0) writeLine(buffer);
  });
}

function checkUrl(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 600 }, (res) => {
      res.resume();
      resolve((res.statusCode || 500) < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  } else {
    spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  }
}

function launchElectronApp() {
  if (process.platform === 'darwin') {
    const candidates = [
      '/Applications/HEROCommandCenter.app',
      path.join(os.homedir(), 'Desktop', 'HEROCommandCenter.app'),
      path.join(ROOT_DIR, 'frontend', 'dist', 'HEROCommandCenter-darwin-arm64', 'HEROCommandCenter.app'),
    ];
    const appPath = candidates.find((p) => fs.existsSync(p));
    if (appPath) {
      console.log(`${C.dim}${timestamp()}${C.reset} ${C.bold}${C.magenta}[ELECTRON]${C.reset} Launching ${appPath}...`);
      spawn('open', ['-a', appPath], { stdio: 'ignore', detached: true }).unref();
      return;
    }
  }

  console.log(`${C.dim}${timestamp()}${C.reset} ${C.bold}${C.magenta}[ELECTRON]${C.reset} Launching HERO Command Center via Electron dev fallback...`);
  const electronChild = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--prefix', 'frontend', 'run', 'electron:start'], {
    cwd: ROOT_DIR,
    env: { ...process.env, HERO_ELECTRON_DEV: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  attachPrefixedStream(electronChild.stdout, 'ELECTRON', C.magenta, false);
  attachPrefixedStream(electronChild.stderr, 'ELECTRON', C.magenta, true);
}

async function waitAndPrintReady() {
  const backendUrl = `http://127.0.0.1:${BACKEND_PORT}/health`;
  const webUrl = `http://127.0.0.1:${WEB_PORT}/login`;
  let backendUp = false;
  let webUp = false;

  for (let i = 0; i < 30; i++) {
    if (!backendUp) backendUp = await checkUrl(backendUrl);
    if (!webUp) webUp = await checkUrl(webUrl);
    if (backendUp && webUp) break;
    await new Promise((r) => setTimeout(r, 300));
  }

  const lanIPs = getLanIPs();
  const primaryIp = lanIPs[0] || '127.0.0.1';

  console.log('');
  console.log(`${C.bold}${C.magenta}============================================================${C.reset}`);
  console.log(`${C.bold}${C.green}  HERO OFFLINE STACK READY — LIVE LOGS BELOW${C.reset}`);
  console.log(`${C.magenta}------------------------------------------------------------${C.reset}`);
  console.log(`  ${C.cyan}Backend API${C.reset}  : http://127.0.0.1:${BACKEND_PORT} ${backendUp ? `${C.green}(ONLINE)${C.reset}` : `${C.yellow}(STARTING)${C.reset}`}`);
  console.log(`  ${C.green}Web Portal${C.reset}   : http://127.0.0.1:${WEB_PORT}/login ${webUp ? `${C.green}(ONLINE)${C.reset}` : `${C.yellow}(STARTING)${C.reset}`}`);
  console.log(`  ${C.yellow}LAN (Phones)${C.reset} : http://${primaryIp}:${WEB_PORT}/login  (API: http://${primaryIp}:${BACKEND_PORT})`);
  console.log(`  ${C.dim}Press Ctrl+C to stop both Backend and Web Portal cleanly.${C.reset}`);
  console.log(`${C.bold}${C.magenta}============================================================${C.reset}`);
  console.log('');

  if (SHOULD_OPEN) {
    openBrowser(webUrl);
  }
  if (SHOULD_LAUNCH_ELECTRON) {
    launchElectronApp();
  }
}

console.log(`${C.dim}${timestamp()}${C.reset} ${C.bold}${C.magenta}[HERO]${C.reset} Starting Backend (${C.cyan}:${BACKEND_PORT}${C.reset}) and Web Portal (${C.green}:${WEB_PORT}${C.reset})...`);

const backend = spawn(process.execPath, ['dist/index.js'], {
  cwd: BACKEND_DIR,
  env: { ...process.env, PORT: String(BACKEND_PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const web = spawn(process.execPath, ['scripts/serve-offline.js'], {
  cwd: ROOT_DIR,
  env: { ...process.env, HERO_WEB_PORT: String(WEB_PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

attachPrefixedStream(backend.stdout, 'BACKEND', C.cyan, false);
attachPrefixedStream(backend.stderr, 'BACKEND', C.cyan, true);
attachPrefixedStream(web.stdout, 'WEB', C.green, false);
attachPrefixedStream(web.stderr, 'WEB', C.green, true);

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${C.dim}${timestamp()}${C.reset} ${C.bold}${C.yellow}[HERO]${C.reset} Shutting down (${signal})...`);
  if (!backend.killed) backend.kill(signal);
  if (!web.killed) web.kill(signal);
  setTimeout(() => process.exit(0), 500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

backend.on('exit', (code) => {
  if (!shuttingDown) {
    console.log(`${C.dim}${timestamp()}${C.reset} ${C.bold}${C.red}[BACKEND]${C.reset} Exited with code ${code ?? 0}`);
    shutdown('SIGTERM');
  }
});

web.on('exit', (code) => {
  if (!shuttingDown) {
    console.log(`${C.dim}${timestamp()}${C.reset} ${C.bold}${C.red}[WEB]${C.reset} Exited with code ${code ?? 0}`);
    shutdown('SIGTERM');
  }
});

waitAndPrintReady().catch(() => {});
