import { ChannelType, SlashCommandBuilder } from 'discord.js';
import { PermissionFlagsBits } from 'discord.js';
import { buildPlatformPayload } from '../embeds.js';
import { TEST_CHANNEL_ID } from '../platforms.js';

export const data = new SlashCommandBuilder()
  .setName('test-monitor')
  .setDescription('Send an isolated 13-platform monitor test announcement');

export async function execute(interaction) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply({ content: 'Only moderators can run monitor tests.', ephemeral: true });
  }

  const testChannel = await interaction.client.channels.fetch(TEST_CHANNEL_ID).catch(() => null);
  if (!testChannel || testChannel.type !== ChannelType.GuildText) {
    return interaction.reply({
      content: `The isolated test channel ${TEST_CHANNEL_ID} is unavailable. No announcement was sent.`,
      ephemeral: true,
    });
  }

  const payload = buildPlatformPayload({
    platform: 'stake_us',
    code: 'SELFMADE_TEST',
    value: 25,
    source: 'isolated-monitor-test',
  }, { test: true });

  await testChannel.send(payload);
  await interaction.reply({
    content: `✅ Test announcement sent by **${interaction.client.user.tag}** to isolated channel <#${TEST_CHANNEL_ID}>.`,
    ephemeral: true,
  });
}
