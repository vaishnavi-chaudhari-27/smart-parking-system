// Runs the backend and the React dev server together: `npm run dev` at the project root.
// Output lines are prefixed [server] / [client]. Ctrl+C (or either one crashing) stops both.
// No dependencies: plain Node child processes.
import { spawn, execSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const apps = [
  { name: 'server', dir: 'server', color: 36 }, // cyan
  { name: 'client', dir: 'client', color: 35 }, // magenta
];

const children = [];
let stopping = false;

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) {
    if (c.exitCode !== null) continue;
    try {
      // npm runs node through a shell, so kill the whole process tree.
      if (isWin) execSync(`taskkill /pid ${c.pid} /T /F`, { stdio: 'ignore' });
      else process.kill(-c.pid, 'SIGTERM');
    } catch { /* already gone */ }
  }
  setTimeout(() => process.exit(code), 300);
}

for (const app of apps) {
  const tag = `\x1b[${app.color}m[${app.name}]\x1b[0m `;
  const child = spawn('npm run dev', {
    cwd: path.join(root, app.dir),
    shell: true,
    detached: !isWin, // own process group on Linux/macOS, so the group can be killed
    env: { ...process.env, FORCE_COLOR: '1' },
  });
  children.push(child);
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', (line) => console.log(tag + line));
  }
  child.on('exit', (code) => {
    if (stopping) return;
    console.log(`${tag}exited with code ${code}; stopping the other one.`);
    stopAll(code || 1);
  });
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
console.log('Starting server (http://localhost:3000) and client (http://localhost:5173). Ctrl+C stops both.');
