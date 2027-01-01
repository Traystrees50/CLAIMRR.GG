import {
  upsertCode, upsertSourceStatus, listSourceStatuses, expireStaleCodes,
  availableCodes, queueClaim, claimedToday, listAccounts,
} from '../db/database.js';
import { PLATFORM_ADAPTERS } from './platform-adapters.js';

const UA = 'Mozilla/5.0 (compatible; CLAIMRR.GG/1.0; +https://github.com/Traystrees50/CLAIMRR.GG)';
const STAKESTATS = 'https://stakestats.net/api/codes?platform=';
const CODESTATS = 'https://codestats.gg/';
const INTERVAL = Math.max(30000, Number(process.env.DISCOVERY_SEC || 60) * 1000);
const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const channels = [
  {id:'stakecom-main',name:'Stake.com Telegram',handle:'StakeCasino',platform:'stake.com'},
  {id:'stakecom-drops',name:'Stake.com Daily Drops',handle:'StakecomDailyDrops',platform:'stake.com'},
  {id:'stakecom-challenges',name:'Stake.com Live Challenges',handle:'Stakelivechallenges',platform:'stake.com'},
  {id:'stakecom-highrollers',name:'Stake.com High Rollers',handle:'stakecomhighrollers',platform:'stake.com'},
  {id:'stakeus-main',name:'Stake.us Telegram',handle:'StakeSocial',platform:'stake.us'},
  {id:'stakeus-drops',name:'Stake.us Daily Drops',handle:'StakeUSDailyDrops',platform:'stake.us'},
  {id:'codestats-telegram',name:'CodeStats Telegram',handle:'codestats2',platform:null},
];
const sourceTimers = new Map();
let started = false;
let autoQueueTimer = null;
let sweeper = null;
let pollBusy = false;

const clean = (s) => String(s || '').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&')
  .replace(/&#x27;|&#39;/gi,"'").replace(/&quot;/gi,'"').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>')
  .replace(/<br\s*\/?\s*>/gi,'\n').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();

function platformFor(text, fallback) {
  const t = String(text || '').toLowerCase();
  if (/stake\s*\.\s*us|stakeus|\bstake\s*us\b/.test(t)) return 'stake.us';
  if (/stake\s*\.\s*com|stakecom|\bstake\s*com\b/.test(t)) return 'stake.com';
  return fallback;
}
function extractCodes(text, fallbackPlatform) {
  const raw = clean(text);
  const found = new Map();
  const patterns = [
    /(?:code|bonus code|promo code)\s*[:：-]?\s*[\x60"' ]([a-z0-9]{6,32})/gi,
    /<code[^>]*>([a-z0-9]{6,32})<\/code>/gi,
    /[\x60]([a-z0-9]{6,32})[\x60]/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(String(text || ''))) !== null) {
      const code = m[1].trim().toLowerCase();
      if (!/^[a-z0-9]{6,32}$/.test(code)) continue;
      const context = clean(String(text || '').slice(Math.max(0, m.index - 500), Math.min(String(text || '').length, m.index + 500)));
      found.set(code, { code, platform: platformFor(context, fallbackPlatform), context });
    }
  }
  return [...found.values()];
}
function extractMedia(html) {
  const urls = [];
  const patterns = [
    /(?:src|href|poster)="(https?:\/\/[^"]+)"/gi,
    /background-image:\s*url\(['"]?(https?:\/\/[^)'"]+)['"]?\)/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(html)) !== null) {
      const url = m[1].split('"')[0];
      if (/\.(?:jpg|jpeg|png|webp)(?:\?|$)/i.test(url) && !urls.includes(url)) urls.push(url);
    }
  }
  return urls.slice(0, 5);
}
async function fetchText(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/json;q=0.9,*/*;q=0.8' }, signal: AbortSignal.timeout(18000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return { text: await res.text(), contentType: res.headers.get('content-type') || '' };
}
async function recordSource(id, name, url, run) {
  const startedAt = new Date().toISOString();
  try {
    const result = await run();
    upsertSourceStatus({ source_id:id, name, url, status:'ok', last_success:startedAt, last_error:null, items_seen:result.seen || 0, codes_found:result.codes || 0, media_pending:result.media || 0 });
    return result;
  } catch (err) {
    upsertSourceStatus({ source_id:id, name, url, status:'error', last_error:String(err.message || err).slice(0,500), items_seen:0, codes_found:0, media_pending:0 });
    return { seen:0, codes:0, media:0, error:String(err.message || err) };
  }
}
function ingest(codes, source, droppedAt=null) {
  let count = 0;
  for (const c of codes) {
    if (!c.platform) continue;
    upsertCode({ platform:c.platform, code:c.code, value:c.value ?? null, wager:c.wager ?? null,
      tag:c.tag || null, state:'available', source, dropped_at:droppedAt });
    count++;
  }
  return count;
}
async function pollStakeStats() {
  for (const p of [{key:'stakeus',field:'US',platform:'stake.us'},{key:'stakecom',field:'COM',platform:'stake.com'}]) {
    await recordSource('stakestats-'+p.key, 'StakeStats '+p.platform, STAKESTATS+p.key, async () => {
      const {text}=await fetchText(STAKESTATS+p.key);
      const rows=JSON.parse(text);
      let codes=0;
      for (const row of Array.isArray(rows)?rows:[]) {
        if (!row?.code) continue;
        const state=(row.status||{})[p.field];
        upsertCode({platform:p.platform,code:String(row.code).trim().toLowerCase(),
          value:row.value!=null?Number(row.value):null,wager:row.wager!=null?Number(row.wager):null,
          tag:row.tag||null,state:state==='Unavailable'?'gone':state==='Available'?'available':'unknown',
          source:'stakestats',dropped_at:row.droppedAt||null});
        codes++;
      }
      return {seen:Array.isArray(rows)?rows.length:0,codes};
    });
  }
}
async function pollTelegram(channel) {
  const url='https://t.me/s/'+channel.handle;
  return recordSource(channel.id, channel.name, url, async () => {
    const {text:html}=await fetchText(url);
    if (!html.includes('tgme_widget_message')) throw new Error('Telegram public preview unavailable or channel is private');
    const blocks=html.match(/<div[^>]+class="[^"]*tgme_widget_message[^"]*"[^>]*>[\s\S]*?(?=<div[^>]+class="[^"]*tgme_widget_message[^"]*"|<\/section>|$)/gi)||[];
    let codes=0, media=0;
    for (const block of blocks) {
      const post=(block.match(/data-post="([^"]+)"/i)||[])[1]||'';
      const body=(block.match(/<div[^>]+class="[^"]*tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i)||[])[1]||'';
      const date=(block.match(/<time[^>]+datetime="([^"]+)"/i)||[])[1]||null;
      if (date && Date.now() - new Date(date).getTime() > 36 * 60 * 60 * 1000) continue;
      const text=clean(body);
      const postUrl=post? 'https://t.me/'+post : url;
      const matches=extractCodes(body+' '+text, channel.platform);
      codes+=ingest(matches, 'telegram:'+channel.handle);
      const images=extractMedia(block);
      if (images.length) {
        media+=images.length;
        await processMediaImages(images, channel, postUrl);
      }
    }
    return {seen:blocks.length,codes,media};
  });
}
async function pollCodeStatsSite() {
  return recordSource('codestats-site','CodeStats.gg live site',CODESTATS,async()=>{
    const {text:html}=await fetchText(CODESTATS);
    const codes= new Map();
    // Read code snippets and infer platform from their nearby rendered card text.
    const re=/<code[^>]*>([\s\S]*?)<\/code>/gi;
    let m;
    while((m=re.exec(html))!==null){
      const code=clean(m[1]).toLowerCase();
      if(!/^[a-z0-9]{6,32}$/.test(code)) continue;
      const around=clean(html.slice(Math.max(0,m.index-900),Math.min(html.length,m.index+900)));
      const platform=platformFor(around,null);
      if(platform) codes.set(platform+':'+code,{code,platform});
    }
    return {seen:codes.size,codes:ingest([...codes.values()],'codestats-site')};
  });
}
async function processMediaImages(urls, channel, postUrl) {
  if (String(process.env.OCR_ENABLED).toLowerCase() !== 'true') return;
  let worker;
  try {
    const { createWorker } = await import('tesseract.js');
    worker = await createWorker('eng');
    for (const url of urls) {
      try {
        const res=await fetch(url,{headers:{'user-agent':UA},signal:AbortSignal.timeout(12000)});
        if(!res.ok) continue;
        const type=res.headers.get('content-type')||'';
        const len=Number(res.headers.get('content-length')||0);
        if(!type.startsWith('image/') || (len && len>MAX_MEDIA_BYTES)) continue;
        const bytes=Buffer.from(await res.arrayBuffer());
        if(bytes.length>MAX_MEDIA_BYTES) continue;
        const {data}=await worker.recognize(bytes);
        const found=extractCodes(data.text,channel.platform);
        ingest(found,'telegram-ocr:'+channel.handle);
      } catch (_) { /* individual media failures do not stop channel polling */ }
    }
  } catch (err) {
    upsertSourceStatus({source_id:'ocr-engine',name:'Optional image OCR',url:'',status:'error',last_error:'OCR unavailable: '+String(err.message||err).slice(0,300),items_seen:0,codes_found:0,media_pending:urls.length});
  } finally {
    if(worker) await worker.terminate().catch(()=>{});
  }
}
async function pollSocialFeeds() {
  const entries=String(process.env.SOCIAL_FEED_URLS||'').split(',').map(x=>x.trim()).filter(Boolean);
  const configuredNames=new Set();
  for(const [i,entry] of entries.entries()){
    const split=entry.indexOf('=');
    const name=split>0?entry.slice(0,split).trim():('feed-'+(i+1));
    const url=split>0?entry.slice(split+1).trim():entry;
    if(!/^https:\/\//i.test(url)) continue;
    configuredNames.add(name.toLowerCase());
    await recordSource('social-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),'Public social/RSS: '+name,url,async()=>{
      const {text:xml}=await fetchText(url);
      const items=xml.match(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)>/gi)||[];
      let count=0;
      for(const item of items){
        const body=(item.match(/<(?:title|description|content:encoded)[^>]*>([\s\S]*?)<\/(?:title|description|content:encoded)>/i)||[])[1]||'';
        count+=ingest(extractCodes(body,null),'social:'+name);
      }
      return {seen:items.length,codes:count};
    });
  }
  for(const social of [
    {id:'stake-x',name:'Stake X (@stake)',url:'https://x.com/stake',key:'x'},
    {id:'stake-facebook',name:'Stake Facebook',url:'https://www.facebook.com/StakeCasino',key:'facebook'},
    {id:'stake-youtube',name:'Stake YouTube',url:'https://www.youtube.com/c/StakeCasinoTV',key:'youtube'},
    {id:'stake-instagram',name:'Stake Instagram (@stake)',url:'https://www.instagram.com/stake/',key:'instagram'},
    {id:'stakeus-x',name:'Stake.us X (@stakeusa)',url:'https://twitter.com/stakeusa',key:'stakeus-x'},
    {id:'stakeus-instagram',name:'Stake.us Instagram',url:'https://www.instagram.com/stakeusa/',key:'stakeus-instagram'},
  ]) if(!configuredNames.has(social.key)) {
    upsertSourceStatus({source_id:social.id,name:social.name,url:social.url,status:'waiting',
      last_error:'Waiting for a public RSS/Atom bridge URL in SOCIAL_FEED_URLS. Direct platform scraping is not enabled.',
      items_seen:0,codes_found:0,media_pending:0});
  }
}
async function pollPlatformAdapters() {
  for (const adapter of PLATFORM_ADAPTERS) {
    await recordSource(
      `adapter:${adapter.id}`,
      `${adapter.name} adapter`,
      adapter.url,
      async () => {
        const { text } = await fetchText(adapter.url);
        return {
          seen: text.length > 100 ? 1 : 0,
          codes: 0,
          media: 0,
        };
      },
    );
  }
}
export async function pollAllSources() {
  if(pollBusy) return;
  pollBusy=true;
  try {
    await pollStakeStats();
    for(const channel of channels) await pollTelegram(channel);
    await pollCodeStatsSite();
    await pollSocialFeeds();
    await pollPlatformAdapters();
  } finally { pollBusy=false; }
}
export function autoQueue() {
  let total=0;
  for(const a of listAccounts()) if(a.enabled&&a.auto) total+=queueForAccount(a.token,a.platform,a.min_value||0).queued||0;
  return total;
}
export const MAX_CLAIMS_PER_DAY=10;
export function startDiscovery() {
  if(started) return;
  started=true;
  pollAllSources().catch(()=>{});
  sourceTimers.set('main',setInterval(()=>pollAllSources().catch(()=>{}),INTERVAL));
  autoQueue();
  autoQueueTimer=setInterval(autoQueue,45000);
  sweeper=setInterval(()=>expireStaleCodes(),60000);
}
export function stopDiscovery() {
  for(const timer of sourceTimers.values()) clearInterval(timer);
  sourceTimers.clear(); clearInterval(autoQueueTimer); clearInterval(sweeper);
  autoQueueTimer=null; sweeper=null; started=false;
}
export function discoveryStats() {
  const sources=listSourceStatuses();
  return {running:started,intervalMs:INTERVAL,sources,polls:sources.reduce((n,s)=>n+(s.items_seen||0),0),
    lastPoll:sources.map(s=>s.last_success).filter(Boolean).sort().at(-1)||null,
    lastError:sources.filter(s=>s.status==='error').map(s=>({source:s.name,error:s.last_error}))};
}
export function queueForAccount(account,platform,minValue=0) {
  const remaining=MAX_CLAIMS_PER_DAY-claimedToday(account);
  if(remaining<=0)return {queued:0,reason:'daily cap reached'};
  let queued=0;
  for(const c of availableCodes(platform,account,remaining)){
    if(c.value!=null&&c.value<minValue)continue;
    queueClaim(account,platform,c.id);queued++;
  }
  return {queued,remaining:remaining-queued};
}
