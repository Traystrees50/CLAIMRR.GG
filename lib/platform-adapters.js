export const PLATFORM_ADAPTERS = [
  { id: 'stake_com', name: 'Stake.com', domain: 'stake.com', url: 'https://stake.com/', hours: 24, type: 'daily' },
  { id: 'shuffle_com', name: 'Shuffle.com', domain: 'shuffle.com', url: 'https://shuffle.com/', hours: 24, type: 'daily' },
  { id: 'rainbet_com', name: 'Rainbet.com', domain: 'rainbet.com', url: 'https://rainbet.com/', hours: 8, type: 'daily' },
  { id: 'winna', name: 'Winna.com', domain: 'winna.com', url: 'https://winna.com/', hours: 24, type: 'daily' },
  { id: 'thrill', name: 'Thrill.com', domain: 'thrill.com', url: 'https://thrill.com/', hours: 24, type: 'daily' },
  { id: 'qzino', name: 'Qzino', domain: 'qzino.com', url: 'https://qzino.com/', hours: 24, type: 'daily' },
  { id: 'gamba', name: 'Gamba.com', domain: 'gamba.com', url: 'https://gamba.com/', hours: 24, type: 'daily' },
  { id: 'razed', name: 'Razed.com', domain: 'razed.com', url: 'https://razed.com/', hours: 24, type: 'daily' },
  { id: 'stake_us', name: 'Stake.us', domain: 'stake.us', url: 'https://stake.us/', hours: 24, type: 'daily' },
  { id: 'shuffle_us', name: 'Shuffle.us', domain: 'shuffle.us', url: 'https://shuffle.us/', hours: 24, type: 'daily' },
  { id: 'rainbet_us', name: 'Rainbet.us', domain: 'rainbet.us', url: 'https://rainbet.us/', hours: 24, type: 'daily' },
  { id: 'degen', name: 'Degen', domain: 'degen.com', url: 'https://degen.com/', hours: 24, type: 'daily' },
  { id: 'goated', name: 'Goated', domain: 'goated.com', url: 'https://goated.com/', hours: 24, type: 'daily' },
];

export function getPlatformAdapter(id) {
  return PLATFORM_ADAPTERS.find((adapter) => adapter.id === id) || null;
}
