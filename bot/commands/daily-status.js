import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';
import Database from 'better-sqlite3';
import path from 'path';

const DB_PATH = process.env.CLAIMER_DB_PATH || path.resolve('./data/claimer.db');

const SITE_LABELS = {
  stake_us: 'Stake.us',
  shuffle_us: 'Shuffle.us',
  myprize_us: 'MyPrize.us',
  rainbet_us: 'Rainbet.us',
  rainbet_com: 'Rainbet.com',
  crowncoins: 'Crown Coins',
  modo: 'Modo.us',
  pulsz: 'Pulsz',
  lonestar: 'LoneStar',
  realprize: 'RealPrize',
};

export function buildDailyStatusPayload() {
  let db;
  try {
    db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
    const rows = db.prepare('SELECT site_key, next_claim_at, last_status, source, updated_at FROM cooldowns').all();
    const rowMap = new Map(rows.map((r) => [r.site_key, r]));
    const now = Date.now();

    const readyLines = [];
    const coolingLines = [];
    const alertLines = [];

    for (const [key, label] of Object.entries(SITE_LABELS)) {
      const record = rowMap.get(key);
      if (!record) {
        readyLines.push(`🟢 **${label}** — Ready *(unclaimed)*`);
        continue;
      }

      const unixSec = Math.floor(record.next_claim_at / 1000);
      if (record.last_status === 'CAPTCHA' || record.last_status === 'ERROR' || record.last_status === 'NO_AUTH') {
        alertLines.push(`⚠️ **${label}** — \`${record.last_status}\` (Retry <t:${unixSec}:R>)`);
      } else if (record.next_claim_at <= now) {
        readyLines.push(`🟢 **${label}** — **READY NOW**`);
      } else {
        coolingLines.push(`⏳ **${label}** — Ready <t:${unixSec}:R> (<t:${unixSec}:t>)`);
      }
    }

    const totalSites = Object.keys(SITE_LABELS).length;
    const readyCount = readyLines.length;

    const embed = new EmbedBuilder()
      .setTitle('⚡ Smokerz Sektion — 10-Site Daily Bonus Tracker')
      .setColor(readyCount > 0 ? 0x10b981 : 0x0ea5e9)
      .setDescription(`**${readyCount}/${totalSites}** platforms ready to claim right now.`)
      .addFields(
        {
          name: `✅ Ready to Claim (${readyLines.length})`,
          value: readyLines.length ? readyLines.join('\n') : '_None right now_',
          inline: false,
        },
        {
          name: `🕒 Cooling Down (${coolingLines.length})`,
          value: coolingLines.length ? coolingLines.join('\n') : '_All sites ready!_',
          inline: false,
        }
      )
      .setFooter({ text: 'Smokerz Sektion • Live SQLite Sync' })
      .setTimestamp();

    if (alertLines.length > 0) {
      embed.addFields({
        name: `🚨 Attention Needed (${alertLines.length})`,
        value: alertLines.join('\n'),
        inline: false,
      });
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('daily_status_refresh')
        .setLabel('Refresh Timers')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('🔄')
    );

    return { embeds: [embed], components: [row] };
  } catch (err) {
    const errEmbed = new EmbedBuilder()
      .setTitle('⚠️ Claimer Database Unavailable')
      .setColor(0xef4444)
      .setDescription(`Could not read \`${DB_PATH}\`.\n\`\`\`${err.message}\`\`\``);
    return { embeds: [errEmbed], components: [] };
  } finally {
    if (db) db.close();
  }
}

export const data = new SlashCommandBuilder()
  .setName('daily-status')
  .setDescription('Check which of the 10 daily bonus platforms are ready vs. cooling down');

export async function execute(interaction) {
  const payload = buildDailyStatusPayload();
  await interaction.reply({ ...payload, ephemeral: false });
}
