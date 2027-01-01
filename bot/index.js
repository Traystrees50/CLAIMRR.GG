import 'dotenv/config';
import { Client, GatewayIntentBits, Events, PermissionFlagsBits } from 'discord.js';
import * as dailyStatusCmd from './commands/daily-status.js';
import * as networkStatusCmd from './commands/network-status.js';
import * as testMonitorCmd from './commands/test-monitor.js';
import { recentAvailableCodes } from '../db/database.js';
import { buildPlatformPayload } from './embeds.js';
import { TEST_CHANNEL_ID } from './platforms.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (c) => {
  console.log(`[DISCORD-BOT] Logged in as ${c.user.tag}`);
  startLiveMonitor(c);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand() && interaction.commandName === 'daily-status') {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ content: 'Only moderators can view worker cooldowns.', ephemeral: true });
    }
    return dailyStatusCmd.execute(interaction);
  }

  if (interaction.isButton() && interaction.customId === 'daily_status_refresh') {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ content: 'Only moderators can refresh worker timers.', ephemeral: true });
    }
    const updated = dailyStatusCmd.buildDailyStatusPayload();
    return interaction.update(updated);
  }

  if (interaction.isChatInputCommand() && interaction.commandName === 'network-status') {
    return networkStatusCmd.execute(interaction);
  }

  if (interaction.isChatInputCommand() && interaction.commandName === 'test-monitor') {
    return testMonitorCmd.execute(interaction);
  }
});

function startLiveMonitor(client) {
  let seen = new Set(recentAvailableCodes(100).map((code) => code.id));
  const intervalMs = Math.max(30000, Number(process.env.MONITOR_ANNOUNCE_SEC || 60) * 1000);

  const poll = async () => {
    const announceChannelId = process.env.ANNOUNCE_CHANNEL_ID;
    if (!announceChannelId) {
      // Testing and production isolation: without an explicit live channel, do not announce.
      seen = new Set(recentAvailableCodes(100).map((code) => code.id));
      return;
    }

    const channel = await client.channels.fetch(announceChannelId).catch(() => null);
    if (!channel?.isTextBased?.()) return;

    const newCodes = recentAvailableCodes(25).filter((code) => !seen.has(code.id));
    seen = new Set(recentAvailableCodes(100).map((code) => code.id));
    for (const code of newCodes.reverse()) {
      await channel.send(buildPlatformPayload(code));
    }
  };

  poll().catch(() => {});
  setInterval(() => poll().catch(() => {}), intervalMs);
  console.log(`[DISCORD-BOT] 13-platform monitor attached to ${client.user.tag}; test channel ${TEST_CHANNEL_ID}; live channel ${process.env.ANNOUNCE_CHANNEL_ID || 'disabled'}`);
}

client.login(process.env.DISCORD_TOKEN);
