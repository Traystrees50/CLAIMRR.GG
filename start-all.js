import { spawn } from 'child_process';
import 'dotenv/config';

const processes = [
  { name: 'SYNC-API', cmd: 'node', args: ['server/sync-api.js'] },
  { name: 'WORKER', cmd: 'node', args: ['worker/claimer-worker.js'] },
  { name: 'DISCORD-BOT', cmd: 'node', args: ['bot/index.js'] },
];

for (const proc of processes) {
  if (proc.name === 'DISCORD-BOT' && !process.env.DISCORD_TOKEN) {
    console.log('[MANAGER] DISCORD_TOKEN not set in .env — skipping Discord bot process.');
    continue;
  }
  const child = spawn(proc.cmd, proc.args, { stdio: 'inherit' });
  child.on('exit', (code) => {
    console.error(`[MANAGER] ${proc.name} exited with code ${code}`);
  });
}
