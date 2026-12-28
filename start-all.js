import { spawn } from 'child_process';
import 'dotenv/config';

const processes = [
  { name: 'SYNC-API', cmd: 'node', args: ['server/sync-api.js'] },
  { name: 'WORKER', cmd: 'node', args: ['worker/claimer-worker.js'] },
  { name: 'DISCORD-BOT', cmd: 'node', args: ['bot/index.js'] },
];

const children = new Set();
let shuttingDown = false;

for (const proc of processes) {
  if (proc.name === 'DISCORD-BOT' && !process.env.DISCORD_TOKEN) {
    console.log('[MANAGER] DISCORD_TOKEN not set in .env — skipping Discord bot process.');
    continue;
  }
  const child = spawn(proc.cmd, proc.args, { stdio: 'inherit' });
  children.add(child);
  child.on('error', (err) => {
    children.delete(child);
    console.error(`[MANAGER] Could not start ${proc.name}: ${err.message}`);
  });
  child.on('exit', (code, signal) => {
    children.delete(child);
    console.error(`[MANAGER] ${proc.name} exited (code ${code}, signal ${signal || 'none'})`);
  });
}

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[MANAGER] Received ${signal}; stopping child processes...`);
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
  const forceStop = setTimeout(() => {
    // ChildProcess.killed only means a signal was sent, not that it exited.
    for (const child of children) child.kill('SIGKILL');
  }, 10000);
  forceStop.unref();
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
