export const TEST_CHANNEL_ID = '1575316639820554270';

export const PLATFORMS = [
  { id: 'stake_com', name: 'Stake.com', shortName: 'Stake', color: 0x14b8a6, symbol: 'S', accent: '#32d1b5' },
  { id: 'shuffle_com', name: 'Shuffle.com', shortName: 'Shuffle', color: 0xb24cff, symbol: 'S', accent: '#c45cff' },
  { id: 'rainbet_com', name: 'Rainbet.com', shortName: 'Rainbet', color: 0x2563eb, symbol: 'R', accent: '#60a5fa' },
  { id: 'winna', name: 'Winna.com', shortName: 'Winna', color: 0xf59e0b, symbol: 'W', accent: '#fbbf24' },
  { id: 'thrill', name: 'Thrill.com', shortName: 'Thrill', color: 0x22c55e, symbol: 'T', accent: '#4ade80' },
  { id: 'qzino', name: 'Qzino', shortName: 'Qzino', color: 0xf97316, symbol: 'Q', accent: '#fb923c' },
  { id: 'gamba', name: 'Gamba.com', shortName: 'Gamba', color: 0x06b6d4, symbol: 'G', accent: '#22d3ee' },
  { id: 'razed', name: 'Razed.com', shortName: 'Razed', color: 0xef4444, symbol: 'R', accent: '#fb7185' },
  { id: 'stake_us', name: 'Stake.us', shortName: 'Stake.us', color: 0x3b82f6, symbol: 'S', accent: '#5b9cff' },
  { id: 'shuffle_us', name: 'Shuffle.us', shortName: 'Shuffle.us', color: 0xd946ef, symbol: 'S', accent: '#e879f9' },
  { id: 'rainbet_us', name: 'Rainbet.us', shortName: 'Rainbet.us', color: 0x0ea5e9, symbol: 'R', accent: '#38bdf8' },
  { id: 'degen', name: 'Degen', shortName: 'Degen', color: 0xeab308, symbol: 'D', accent: '#facc15' },
  { id: 'goated', name: 'Goated', shortName: 'Goated', color: 0x10b981, symbol: 'G', accent: '#34d399' },
];

export function platformById(id) {
  return PLATFORMS.find((platform) => platform.id === id)
    || { id: String(id || 'unknown'), name: String(id || 'Unknown'), shortName: 'Unknown', color: 0x10b981, symbol: '!', accent: '#34d399' };
}
