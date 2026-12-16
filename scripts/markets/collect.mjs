#!/usr/bin/env node
// Daily collector of the most popular open prediction markets (Polymarket, Kalshi) from their public, read-only lists. It runs in the cloud (GitHub Actions), not in the
// extension: the extension only reads the small signed file that the daily lists job publishes on folkloop.app. Nothing personal is sent anywhere.
//   node tools/markets/collect.mjs [out.json]   fetches both lists and writes the file (default markets.json)
// Output: {version:1, generated, markets:[{id, platform, title, url, cat, volume24h, endsAt, outcomes:[{label, price}]}]}, at most PER_CATEGORY per category and platform.
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
export const PER_CATEGORY=20,CATEGORIES=['elections','economy','crypto','geopolitics','sports','culture'];
const SETTLED=.995;
// a bet whose leading side is already (almost) certain is not live
const decided=outcomes=>outcomes.some(o=>o.price>=SETTLED);
// Polymarket tags (the first matching category wins, in this order) and Kalshi categories.
const POLY_TAGS=[['sports',/^(sports|games|esports|nfl|nba|nhl|mlb|soccer|tennis|ufc|mma|f1|golf|cricket|dota 2|cs2|league of legends)$/i],['elections',/election|^politics$|primaries/i],['crypto',/^(crypto|bitcoin|ethereum|solana|crypto prices|xrp|defi)$/i],['economy',/^(economy|fed|fomc|fed rates|finance|business|economic policy|inflation|recession|macro indicators|stocks|earnings)$/i],['geopolitics',/^(geopolitics|world|nato|middle east|ukraine|russia|israel|china|iran|taiwan|war)$/i],['culture',/^(culture|pop culture|entertainment|movies|music|tweet markets|awards|celebrities)$/i]];
const KALSHI_CATEGORY={sports:'sports',politics:'elections',elections:'elections',economics:'economy',financials:'economy',crypto:'crypto',world:'geopolitics',entertainment:'culture',culture:'culture'};
// Polymarket keeps unnamed placeholder outcomes in open lists ("Person U", "Team A", "Film I"): they are not real choices
const PLACEHOLDER_NAME=/^(?:person|team|film|movie|candidate|option|player|party|company|artist|song|album|country|coin|token|game|show|club)\s+[A-Z]{1,2}$/i,PLACEHOLDER_WORD=/^(?:other|others|field|none of the above)$/i;
const placeholder=l=>PLACEHOLDER_NAME.test(l)||PLACEHOLDER_WORD.test(l)||/^[A-Z]$/.test(l);
const text=(v,max=140)=>String(v??'').replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const num=v=>{const n=Number(v);return Number.isFinite(n)?n:0;};
const price=v=>{const n=Number(v);return Number.isFinite(n)&&n>=0&&n<=1?Math.round(n*1000)/1000:null;};
const day=v=>{const t=Date.parse(v);return Number.isFinite(t)?new Date(t).toISOString().slice(0,10):null;};
const json=v=>{if(Array.isArray(v))return v;try{const x=JSON.parse(v);return Array.isArray(x)?x:[];}catch{return [];}};
// the category with the most matching tags wins; a tie goes to the earlier one in the list
export function polymarketCategory(tags=[]){
 const labels=tags.map(t=>String(t?.label||t||'')).filter(Boolean);let best=null,top=0;
 for(const [cat,re] of POLY_TAGS){const n=labels.filter(l=>re.test(l)).length;if(n>top){top=n;best=cat;}}
 return best;
}
// the outcomes people look at: a match (moneyline) shows both sides, a many-sided event shows its three strongest sides, a yes/no question shows Yes
function polymarketOutcomes(event,cat){
 const markets=(event.markets||[]).filter(m=>!m.closed);
 const line=cat==='sports'&&markets.find(m=>m.sportsMarketType==='moneyline');
 // a match whose result line is closed or settled is over; its spreads and totals are not shown instead
 if(cat==='sports'&&!line&&(event.markets||[]).some(m=>m.sportsMarketType))return [];
 if(line){const names=json(line.outcomes),prices=json(line.outcomePrices);return names.slice(0,3).map((n,i)=>({label:text(n,40),price:price(prices[i])})).filter(o=>o.label&&o.price!==null);}
 const priced=markets.map(m=>({m,yes:price(json(m.outcomePrices)[0])})).filter(x=>x.yes!==null);
 if(priced.length===1){const m=priced[0].m,names=json(m.outcomes),prices=json(m.outcomePrices);return names.slice(0,2).map((n,i)=>({label:text(n,40),price:price(prices[i])})).filter(o=>o.label&&o.price!==null);}
 return priced.map(x=>({label:text(x.m.groupItemTitle||x.m.question,48),price:x.yes})).filter(o=>o.label&&!placeholder(o.label)).sort((a,b)=>b.price-a.price).slice(0,3);
}
export function normalisePolymarket(events=[]){
 const out=[];
 for(const e of events){
  if(!e||e.closed||e.active===false||!e.slug||!e.title)continue;
  const cat=polymarketCategory(e.tags);if(!cat)continue;
  const outcomes=polymarketOutcomes(e,cat);if(!outcomes.length)continue;
  // a market that is already decided is not a live bet
  if(decided(outcomes))continue;
  out.push({id:'pm:'+text(e.slug,120),platform:'polymarket',title:text(e.title),url:'https://polymarket.com/event/'+encodeURIComponent(e.slug),cat,volume24h:Math.round(num(e.volume24hr)),endsAt:day(e.endDate),outcomes});
 }
 return out;
}
export function normaliseKalshi(events=[]){
 const out=[];
 for(const e of events){
  const cat=KALSHI_CATEGORY[String(e?.category||'').toLowerCase()];if(!cat||!e.event_ticker||!e.title)continue;
  const open=(e.markets||[]).filter(m=>!m.status||['active','open'].includes(m.status));
  const volume=open.reduce((s,m)=>s+num(m.volume_24h_fp),0),interest=open.reduce((s,m)=>s+num(m.open_interest_fp),0);if(volume<=0&&interest<=0)continue;
  const priced=open.map(m=>({m,yes:price(m.last_price_dollars)??price(m.yes_bid_dollars)})).filter(x=>x.yes!==null);if(!priced.length)continue;
  const outcomes=priced.sort((a,b)=>b.yes-a.yes).slice(0,3).map(x=>({label:text(x.m.yes_sub_title||x.m.title,48),price:x.yes}));
  if(decided(outcomes))continue;
  const series=String(e.series_ticker||e.event_ticker).toLowerCase().replace(/[^a-z0-9_-]/g,'');
  out.push({id:'ka:'+text(e.event_ticker,80),platform:'kalshi',title:text(e.title),url:'https://kalshi.com/markets/'+series,cat,volume24h:Math.round(volume),interest:Math.round(interest),endsAt:day(open[0]?.close_time),outcomes});
 }
 return out;
}
// "What price will Bitcoin hit on December 7?" and "... December 8?" are one family: only the strongest one is kept
export const family=title=>String(title).toLowerCase().replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/g,'#').replace(/\d[\d,.]*[km]?/g,'#').replace(/[#\s]+/g,' ').trim();
export function buildMarkets(polymarket=[],kalshi=[],{now=Date.now(),perCategory=PER_CATEGORY}={}){
 const all=[...normalisePolymarket(polymarket),...normaliseKalshi(kalshi)],markets=[];
 // each platform has its own places in a category: their volumes are counted differently (dollars on one, contracts on the other), so one list would let the larger numbers push the other out
 for(const cat of CATEGORIES)for(const platform of ['polymarket','kalshi']){const seen=new Set();markets.push(...all.filter(m=>m.cat===cat&&m.platform===platform).sort((a,b)=>b.volume24h-a.volume24h||(b.interest||0)-(a.interest||0)).filter(m=>{const key=family(m.title);if(seen.has(key))return false;seen.add(key);return true;}).slice(0,perCategory));}
 return {version:1,generated:new Date(now).toISOString(),markets};
}
// a list that is far too small or malformed is not published
export function checkMarkets(file){
 if(!file||file.version!==1||!Array.isArray(file.markets))return 'shape';
 if(file.markets.length<12)return 'too few markets';
 if(file.markets.some(m=>!/^https:\/\/(polymarket\.com|kalshi\.com)\//.test(m.url)||!m.title||!m.outcomes?.length))return 'bad entry';
 return '';
}
// A new list that is much smaller than the one published before (a platform answered with a part of its list, one of them did not answer) is not published: the old list stays.
export function checkAgainst(previous,file){
 const had=Array.isArray(previous?.markets)?previous.markets:[];if(!had.length)return '';
 if(file.markets.length<had.length*.6)return 'only '+file.markets.length+' bets against '+had.length+' before';
 for(const platform of ['polymarket','kalshi']){const before=had.filter(m=>m.platform===platform).length,now=file.markets.filter(m=>m.platform===platform).length;if(before>=10&&now<before*.4)return platform+' has '+now+' bets against '+before+' before';}
 return '';
}
async function fetchJson(url,fetcher=fetch){const res=await fetcher(url,{headers:{accept:'application/json','user-agent':'folkloop-markets/1.0'},signal:AbortSignal.timeout(60000)});if(!res.ok)throw Error('HTTP '+res.status+' '+url.split('?')[0]);return res.json();}
// the list answers 100 events a page: five pages are the 500 most traded ones
export async function fetchPolymarket(fetcher,pages=5){
 const events=[];
 for(let i=0;i<pages;i++){const page=await fetchJson('https://gamma-api.polymarket.com/events?limit=100&offset='+i*100+'&active=true&closed=false&order=volume24hr&ascending=false',fetcher);if(!Array.isArray(page)||!page.length)break;events.push(...page);if(page.length<100)break;}
 return events;
}
// Kalshi lists thousands of series (every game, every local race): the series are ranked by their total volume inside each category, the strongest ones are asked for their open events.
const KALSHI_FETCH_CATEGORIES=['Sports','Politics','Elections','Economics','Financials','Crypto','World','Entertainment','Culture'];
const SKIP_SERIES=/\b(?:15 ?min|minute|hourly|hour|spread|total|points|mention|tweet|sets?|games? (?:total|spread)|player|prop|over\/under)\b/i;
export function pickSeries(series=[],{perCategory=25}={}){
 const out=[];
 for(const cat of KALSHI_FETCH_CATEGORIES){
  out.push(...series.filter(s=>s?.category===cat&&s.ticker&&!SKIP_SERIES.test(String(s.title||'')+' '+String(s.ticker)))
   .sort((a,b)=>num(b.volume_fp)-num(a.volume_fp)).slice(0,perCategory).map(s=>s.ticker));
 }
 return out;
}
// the strongest series of a category are often finished ones (past elections, ended seasons): series are asked in order of volume, six at a time, until the category has enough open events
export function rankSeries(series=[]){
 const by={};
 for(const cat of KALSHI_FETCH_CATEGORIES)by[cat]=series.filter(s=>s?.category===cat&&s.ticker&&!SKIP_SERIES.test(String(s.title||'')+' '+String(s.ticker))).sort((a,b)=>num(b.volume_fp)-num(a.volume_fp)).map(s=>s.ticker);
 return by;
}
export async function fetchKalshi(fetcher,{wanted=30,maxSeries=90,parallel=6}={}){
 const base='https://api.elections.kalshi.com/trade-api/v2';
 const ranked=rankSeries((await fetchJson(base+'/series?include_volume=true',fetcher)).series||[]),events=[];
 for(const cat of KALSHI_FETCH_CATEGORIES){
  let found=0,next=0;const tickers=ranked[cat].slice(0,maxSeries);
  while(found<wanted&&next<tickers.length){
   const batch=tickers.slice(next,next+parallel);next+=parallel;
   const pages=await Promise.all(batch.map(t=>fetchJson(base+'/events?limit=60&status=open&with_nested_markets=true&series_ticker='+encodeURIComponent(t),fetcher).then(p=>p.events||[],e=>{console.error('series '+t+': '+e.message);return [];})));
   for(const list of pages){events.push(...list);found+=list.length;}
  }
 }
 return events;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const out=process.argv[2]||'markets.json';
 const [poly,kalshi]=await Promise.all([fetchPolymarket(),fetchKalshi()]);
 console.log('polymarket events',poly.length,'| kalshi events',kalshi.length,'| kalshi with 24h volume',kalshi.filter(e=>(e.markets||[]).some(m=>num(m.volume_24h_fp)>0)).length);
 const kc={};for(const e of kalshi){const k=(e.category||'?')+(((e.markets||[]).some(m=>num(m.volume_24h_fp)>0))?' (vol)':'');kc[k]=(kc[k]||0)+1;}console.log('kalshi categories',JSON.stringify(kc));
 console.log('kalshi top volume',JSON.stringify(kalshi.map(e=>[e.title,e.category,(e.markets||[]).reduce((a,m)=>a+num(m.volume_24h_fp),0)]).sort((a,b)=>b[2]-a[2]).slice(0,6)));
 const file=buildMarkets(poly,kalshi),problem=checkMarkets(file);
 if(problem){console.error('not written: '+problem);process.exit(1);}
 await writeFile(out,JSON.stringify(file)+'\n');
 console.log(`${file.markets.length} markets: ${CATEGORIES.map(c=>c+' '+file.markets.filter(m=>m.cat===c).length).join(', ')}`);
}
