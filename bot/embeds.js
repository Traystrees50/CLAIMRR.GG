import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { platformById } from './platforms.js';

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[char]);
}

export function platformGraphic(code) {
  const platform = platformById(code?.platform);
  const label = escapeXml(platform.shortName);
  const codeLabel = escapeXml(String(code?.code || 'NEW DROP').toUpperCase());
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300" viewBox="0 0 900 300">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#080b18"/><stop offset="1" stop-color="#17122b"/>
      </linearGradient>
      <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="${platform.accent}"/><stop offset="1" stop-color="#39ff88"/>
      </linearGradient>
    </defs>
    <rect width="900" height="300" rx="24" fill="url(#bg)"/>
    <rect x="18" y="18" width="864" height="264" rx="18" fill="none" stroke="${platform.accent}" stroke-width="3"/>
    <circle cx="150" cy="150" r="92" fill="${platform.accent}" opacity=".16"/>
    <circle cx="150" cy="150" r="72" fill="#0b0d18" stroke="${platform.accent}" stroke-width="5"/>
    <text x="150" y="177" text-anchor="middle" fill="${platform.accent}" font-family="Arial,sans-serif" font-size="72" font-weight="900">${escapeXml(platform.symbol)}</text>
    <text x="260" y="112" fill="#ffffff" font-family="Arial,sans-serif" font-size="48" font-weight="900">${label}</text>
    <text x="260" y="172" fill="url(#accent)" font-family="Arial,sans-serif" font-size="34" font-weight="800">NEW BONUS CODE</text>
    <rect x="260" y="198" width="570" height="58" rx="12" fill="#101522" stroke="#39ff88" stroke-width="2"/>
    <text x="545" y="237" text-anchor="middle" fill="#39ff88" font-family="monospace" font-size="34" font-weight="900">${codeLabel}</text>
  </svg>`;
  return Buffer.from(svg);
}

export function buildPlatformEmbed(code, options = {}) {
  const platform = platformById(code?.platform);
  const bonus = code?.value != null ? `$${Number(code.value).toLocaleString()} SC` : 'New bonus';
  const source = code?.source ? String(code.source).replace(/^telegram:/, 'Telegram · ') : '13-platform live monitor';
  const embed = new EmbedBuilder()
    .setAuthor({ name: 'LEAKED.GG • Existing Bot Identity' })
    .setTitle(`🎁 ${platform.name} — New Bonus Detected`)
    .setDescription([
      `**Code:** \`${String(code?.code || 'CHECK OFFERS').toUpperCase()}\``,
      `**Bonus:** ${bonus}`,
      `**Source:** ${source}`,
    ].join('\n'))
    .setColor(platform.color)
    .setFooter({ text: 'LEAKED.GG • 13-platform monitor' })
    .setTimestamp();

  if (options.test) embed.setDescription(`${embed.data.description}\n\n🧪 **ISOLATED TEST ANNOUNCEMENT**`);

  return embed;
}

export function buildNetworkEmbed(status = {}) {
  const sources = Array.isArray(status.sources) ? status.sources : [];
  const ok = sources.filter((source) => source.status === 'ok').length;
  return new EmbedBuilder()
    .setAuthor({ name: 'LEAKED.GG • Existing Bot Identity' })
    .setTitle('⚡ 13-Platform Monitoring Network')
    .setColor(0x10b981)
    .setDescription(`${status.running ? '🟢 **Monitor online**' : '🟡 **Monitor starting**'}\n**Sources healthy:** ${ok}/${sources.length}`)
    .setFooter({ text: 'LEAKED.GG • Live platform status' })
    .setTimestamp();
}

export function buildPlatformPayload(code, options = {}) {
  const embed = buildPlatformEmbed(code, options);
  embed.setImage('attachment://platform-bonus.svg');
  return {
    embeds: [embed],
    files: [new AttachmentBuilder(platformGraphic(code), { name: 'platform-bonus.svg' })],
  };
}
