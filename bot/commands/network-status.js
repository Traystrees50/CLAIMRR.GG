import { SlashCommandBuilder } from 'discord.js';
import { buildNetworkEmbed } from '../embeds.js';
import { discoveryStats } from '../../lib/source-collector.js';
import { PLATFORMS } from '../platforms.js';

export const data = new SlashCommandBuilder()
  .setName('network-status')
  .setDescription('Check the status of the 13-platform monitoring network');

export async function execute(interaction) {
  const stats = discoveryStats();
  const platformFields = PLATFORMS.map((platform) => ({
    name: platform.name,
    value: 'Monitoring',
    inline: true,
  }));
  const embed = buildNetworkEmbed(stats).addFields(platformFields);
  await interaction.reply({ embeds: [embed], ephemeral: true });
}
