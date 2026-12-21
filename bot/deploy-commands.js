import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { data as dailyStatusData } from './commands/daily-status.js';

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.CLIENT_ID || '1580072533011464335';
const guildId = process.env.GUILD_ID;

if (!token || !guildId) {
  console.error('[DEPLOY] Missing DISCORD_TOKEN or GUILD_ID in .env');
  process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);

await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
  body: [dailyStatusData.toJSON()],
});

console.log(`[DEPLOY] Registered /daily-status for guild ${guildId}`);
