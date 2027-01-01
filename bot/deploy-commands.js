import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { data as dailyStatusData } from './commands/daily-status.js';
import { data as networkStatusData } from './commands/network-status.js';
import { data as testMonitorData } from './commands/test-monitor.js';

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.CLIENT_ID || '1580072533011464335';
const guildId = process.env.GUILD_ID;

if (!token || !guildId) {
  console.error('[DEPLOY] Missing DISCORD_TOKEN or GUILD_ID in .env');
  process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);
const guildRoute = Routes.applicationGuildCommands(clientId, guildId);
const existing = await rest.get(guildRoute);
const existingByName = new Map(existing.map((command) => [command.name, command]));
for (const command of [dailyStatusData, networkStatusData, testMonitorData]) {
  existingByName.set(command.name, command.toJSON());
}

await rest.put(guildRoute, { body: [...existingByName.values()] });

console.log(`[DEPLOY] Preserved existing guild commands and deployed /daily-status, /network-status, /test-monitor for guild ${guildId}`);
