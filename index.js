import 'dotenv/config';
import { Client, GatewayIntentBits, Events, PermissionFlagsBits } from 'discord.js';
import * as dailyStatusCmd from './commands/daily-status.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (c) => {
  console.log(`[DISCORD-BOT] Logged in as ${c.user.tag}`);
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
});

client.login(process.env.DISCORD_TOKEN);
