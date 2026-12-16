#!/usr/bin/env node
// What is moving in DeFi right now, from the open DeFiLlama API (public, no key): protocols whose TVL moved most in dollars, hacks of the last days, stablecoins that lost their peg.
// It runs in the cloud (the site's workflow), not in the extension: the extension reads the small signed file. Only facts (names, handles, numbers, dates) are kept, nothing personal.
//   node tools/defi/collect.mjs [out.json]
// Output: {version:1, generated, chains:[{id,chain,kind,name,...numbers}], incidents:[{id,name,handle,date,amountUsd,kind,technique,chains}], movers:[{id,name,handle,category,tvl,change1d,change7d,deltaUsd}], volumes:[{id,name,handle,volume24h,change1d,change7d}], depegs:[{id,name,symbol,price,circulating}]}
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
export const HACK_DAYS=14,MIN_TVL=80e6,MIN_MOVE_USD=15e6,MAX_INCIDENTS=10,MAX_MOVERS=10,MAX_DEPEGS=5;
// the TVL of these moves with prices or with exchange deposits, not with what people do in the protocol
const SKIP_CATEGORIES=new Set(['CEX','Bridge','Canonical Bridge','Chain','Risk Curators','Onchain Capital Allocator','Foundation','Basis Trading','Liquid Staking','Staking Pool','Restaking','Liquid Restaking','Restaked BTC','Decentralized BTC']);
const HANDLE=/^[A-Za-z0-9_]{1,15}$/;
const text=(v,max=60)=>String(v??'').replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const num=v=>{const n=Number(v);return Number.isFinite(n)?n:0;};
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'');
const handleOf=v=>{const h=String(v||'').replace(/^@/,'').replace(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i,'').split(/[/?]/)[0];return HANDLE.test(h)?h:null;};
const day=sec=>new Date(num(sec)*1000).toISOString().slice(0,10);
export function buildIncidents(hacks=[],protocols=[],{now=Date.now(),days=HACK_DAYS}={}){
 const byName=new Map();for(const p of protocols){const k=norm(p.name);if(k&&!byName.has(k)&&handleOf(p.twitter))byName.set(k,handleOf(p.twitter));}
 return hacks.filter(h=>h&&h.name&&num(h.date)*1000>=now-days*86400000&&num(h.date)*1000<=now+86400000&&(num(h.amount)>=100000||(!num(h.amount)&&h.classification&&h.classification!=='None')))
  .map(h=>({id:'hk:'+norm(h.name)+':'+day(h.date),name:text(h.name),handle:byName.get(norm(h.name))||null,date:day(h.date),amountUsd:Math.round(num(h.amount)),kind:text(h.classification||'Incident',40),technique:text(h.technique,60),chains:(Array.isArray(h.chain)?h.chain:[]).slice(0,3).map(c=>text(c,20))}))
  .sort((a,b)=>b.amountUsd-a.amountUsd||b.date.localeCompare(a.date)).slice(0,MAX_INCIDENTS);
}
const median=list=>{const v=list.filter(Number.isFinite).sort((a,b)=>a-b);return v.length?v[Math.floor(v.length/2)]:0;};
// A protocol moved when it moved against the market: the TVL of everything rises and falls with prices, so the middle move of all the big protocols is taken off first.
export function buildMovers(protocols=[],{minTvl=MIN_TVL,minMove=MIN_MOVE_USD}={}){
 const pool=protocols.filter(p=>num(p.tvl)>=minTvl&&!SKIP_CATEGORIES.has(p.category)&&!p.parentProtocol),m1=median(pool.map(p=>p.change_1d==null?NaN:num(p.change_1d))),m7=median(pool.map(p=>p.change_7d==null?NaN:num(p.change_7d))),out=[];
 for(const p of pool){
  const tvl=num(p.tvl),c1=p.change_1d==null?null:num(p.change_1d),c7=p.change_7d==null?null:num(p.change_7d);
  if(!handleOf(p.twitter))continue;
  const r1=c1==null?0:c1-m1,r7=c7==null?0:c7-m7,delta=(x,c)=>c==null||c<=-100?0:tvl-tvl/(1+x/100),d1=delta(r1,c1),d7=delta(r7,c7),big=Math.abs(d7)>=Math.abs(d1)?d7:d1;
  if(Math.abs(big)<minMove||(Math.abs(r7)<10&&Math.abs(r1)<6))continue;
  out.push({id:'mv:'+norm(p.slug||p.name),name:text(p.name),handle:handleOf(p.twitter),chains:(Array.isArray(p.chains)?p.chains:[]).slice(0,3).map(c=>text(c,20)),category:text(p.category,30),tvl:Math.round(tvl),change1d:c1==null?null:Math.round(c1*10)/10,change7d:c7==null?null:Math.round(c7*10)/10,deltaUsd:Math.round(big)});
 }
 return out.sort((a,b)=>Math.abs(b.deltaUsd)-Math.abs(a.deltaUsd)).slice(0,MAX_MOVERS);
}
export function buildDepegs(stablecoins=[]){
 return stablecoins.filter(s=>s&&s.pegType==='peggedUSD'&&Number.isFinite(Number(s.price))&&Number(s.price)>0.3&&Math.abs(Number(s.price)-1)>=0.015&&num(s.circulating?.peggedUSD)>=50e6)
  .map(s=>({id:'dp:'+norm(s.symbol||s.name),name:text(s.name),symbol:text(s.symbol,12),price:Math.round(Number(s.price)*1000)/1000,circulating:Math.round(num(s.circulating.peggedUSD))}))
  .sort((a,b)=>b.circulating-a.circulating).slice(0,MAX_DEPEGS);
}
// Trading volume that jumped on a DEX or a perps venue against the rest of the market (the middle move of all the bigger ones is taken off first).
export function buildVolumes(dexs=[],protocols=[],{minVolume=30e6,minJump=60,max=6}={}){
 const byId=new Map(protocols.map(p=>[String(p.id),p])),byName=new Map();for(const p of protocols){const k=norm(p.name);if(k&&!byName.has(k))byName.set(k,p);}
 const pool=dexs.filter(d=>num(d.total24h)>=10e6&&d.change_1d!=null),mid=median(pool.map(d=>num(d.change_1d))),out=[];
 for(const d of pool){
  const vol=num(d.total24h),jump=num(d.change_1d)-mid,p=byId.get(String(d.defillamaId))||byName.get(norm(d.displayName||d.name)),handle=handleOf(p?.twitter);
  if(vol<minVolume||jump<minJump||!handle)continue;
  const delta=vol-vol/(1+jump/100);if(delta<10e6)continue;
  out.push({id:'vl:'+norm(d.slug||d.name),name:text(p.name||d.displayName||d.name),handle,chains:(Array.isArray(p.chains)?p.chains:[]).slice(0,3).map(c=>text(c,20)),volume24h:Math.round(vol),change1d:Math.round(num(d.change_1d)),change7d:d.change_7d==null?null:Math.round(num(d.change_7d)),deltaUsd:Math.round(delta)});
 }
 return [...new Map(out.sort((a,b)=>b.deltaUsd-a.deltaUsd).map(v=>[v.handle.toLowerCase(),v])).values()].slice(0,max);
}
// Facts about the three big networks (the price of their coin, the trading volume and the fees on them, the next change of the Bitcoin mining difficulty): a fact only when it moved enough to be news.
const CHAINS=[['bitcoin','Bitcoin','BTC','coingecko:bitcoin','Bitcoin'],['ethereum','Ethereum','ETH','coingecko:ethereum','Ethereum'],['solana','Solana','SOL','coingecko:solana','Solana']];
// the big layer 2 networks: their DEX volume and fees (the price of their coin is not asked: most have none)
const L2_CHAINS=[['arbitrum','Arbitrum'],['base','Base'],['optimism','Optimism'],['zksync','zkSync Era'],['linea','Linea'],['scroll','Scroll'],['starknet','Starknet'],['blast','Blast'],['mantle','Mantle']];
const r1=n=>Math.round(num(n)*10)/10;
export function buildChainFacts({price={},pct1={},pct7={},dexs={},fees={},difficulty=null}={}){
 const out=[];
 for(const [key,name,symbol,coin,chain] of CHAINS){
  const p=num(price[coin]?.price),c1=pct1[coin],c7=pct7[coin];
  if(p>0&&(Math.abs(num(c1))>=3||Math.abs(num(c7))>=8))out.push({id:'px:'+key,chain:key,kind:'price',name:name+' price',symbol,price:Math.round(p*100)/100,change1d:c1==null?null:r1(c1),change7d:c7==null?null:r1(c7)});
  const d=dexs[chain];if(d&&num(d.total24h)>=100e6&&d.change_1d!=null&&(Math.abs(num(d.change_1d))>=20||Math.abs(num(d.change_7d))>=30))out.push({id:'cv:'+key,chain:key,kind:'volume',name:name+' DEX volume',value:Math.round(num(d.total24h)),change1d:r1(d.change_1d),change7d:d.change_7d==null?null:r1(d.change_7d)});
  const f=fees[chain];if(f&&num(f.total24h)>=1e6&&f.change_1d!=null&&(Math.abs(num(f.change_1d))>=25||Math.abs(num(f.change_7d))>=40))out.push({id:'cf:'+key,chain:key,kind:'fees',name:name+' fees',value:Math.round(num(f.total24h)),change1d:r1(f.change_1d),change7d:f.change_7d==null?null:r1(f.change_7d)});
 }
 for(const [key,chain] of L2_CHAINS){
  const d=dexs[chain],f=fees[chain],name=chain==='zkSync Era'?'zkSync':chain;
  if(d&&num(d.total24h)>=30e6&&d.change_1d!=null&&(Math.abs(num(d.change_1d))>=25||Math.abs(num(d.change_7d))>=40))out.push({id:'cv:'+key,chain:key,kind:'volume',name:name+' DEX volume',value:Math.round(num(d.total24h)),change1d:r1(d.change_1d),change7d:d.change_7d==null?null:r1(d.change_7d)});
  if(f&&num(f.total24h)>=300e3&&f.change_1d!=null&&(Math.abs(num(f.change_1d))>=30||Math.abs(num(f.change_7d))>=50))out.push({id:'cf:'+key,chain:key,kind:'fees',name:name+' fees',value:Math.round(num(f.total24h)),change1d:r1(f.change_1d),change7d:f.change_7d==null?null:r1(f.change_7d)});
 }
 if(difficulty&&Math.abs(num(difficulty.difficultyChange))>=3&&num(difficulty.remainingTime)>0&&num(difficulty.remainingTime)<=5*86400000)out.push({id:'nw:btcdifficulty',chain:'bitcoin',kind:'network',name:'Bitcoin mining difficulty',change:r1(difficulty.difficultyChange),hours:Math.round(num(difficulty.remainingTime)/3600000)});
 return out;
}
// A big stablecoin whose supply moved: the supply now and the change over a week (a mint or a burn of that size is news).
export function buildSupplyFacts(stablecoins=[]){
 return stablecoins.filter(s=>s&&s.pegType==='peggedUSD'&&num(s.circulating?.peggedUSD)>=1e9&&num(s.circulatingPrevWeek?.peggedUSD)>0)
  .map(s=>{const now=num(s.circulating.peggedUSD),before=num(s.circulatingPrevWeek.peggedUSD),delta=now-before,pct=delta/before*100;return {s,now,delta,pct};})
  .filter(x=>Math.abs(x.pct)>=4&&Math.abs(x.delta)>=300e6)
  .sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).slice(0,4)
  .map(x=>({id:'sp:'+norm(x.s.symbol||x.s.name),chain:'stablecoins',kind:'supply',name:text(x.s.symbol||x.s.name,12)+' supply',symbol:text(x.s.symbol,12),value:Math.round(x.now),delta7d:Math.round(x.delta),change7d:r1(x.pct)}));
}
export const buildDefi=(protocols,hacks,stablecoins,{now=Date.now(),dexs=[],chainInputs={}}={})=>({version:1,generated:new Date(now).toISOString(),incidents:buildIncidents(hacks,protocols,{now}),movers:buildMovers(protocols),volumes:buildVolumes(dexs,protocols),depegs:buildDepegs(stablecoins?.peggedAssets||stablecoins),chains:[...buildChainFacts(chainInputs),...buildSupplyFacts(stablecoins?.peggedAssets||stablecoins||[])]});
// a collection that came back empty or malformed is not published
export function checkDefi(file){
 if(!file||file.version!==1||![file.incidents,file.movers,file.depegs].every(Array.isArray)||(file.volumes!==undefined&&!Array.isArray(file.volumes)))return 'shape';
 if(!file.movers.length&&!file.incidents.length&&!(file.volumes||[]).length&&!(file.chains||[]).length)return 'nothing found';
 return '';
}
async function getJson(url,fetcher=fetch){const res=await fetcher(url,{headers:{accept:'application/json','user-agent':'folkloop-defi/1.0'},signal:AbortSignal.timeout(90000)});if(!res.ok)throw Error('HTTP '+res.status+' '+url.split('?')[0]);return res.json();}
// every source of the chain facts is optional: one that does not answer only leaves its facts out
export async function fetchChainInputs(fetcher){
 const ids=CHAINS.map(c=>c[3]).join(','),soft=p=>p.then(x=>x,()=>null);
 const [price,pct1,pct7,difficulty,...rest]=await Promise.all([soft(getJson('https://coins.llama.fi/prices/current/'+ids,fetcher)),soft(getJson('https://coins.llama.fi/percentage/'+ids+'?period=1d',fetcher)),soft(getJson('https://coins.llama.fi/percentage/'+ids+'?period=7d',fetcher)),soft(getJson('https://mempool.space/api/v1/difficulty-adjustment',fetcher)),
  ...[...CHAINS.map(c=>c[4]),...L2_CHAINS.map(c=>c[1])].flatMap(name=>[soft(getJson('https://api.llama.fi/overview/dexs/'+encodeURIComponent(name)+'?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true',fetcher)),soft(getJson('https://api.llama.fi/overview/fees/'+encodeURIComponent(name)+'?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true',fetcher))])]);
 const dexs={},fees={};[...CHAINS.map(c=>c[4]),...L2_CHAINS.map(c=>c[1])].forEach((name,i)=>{dexs[name]=rest[i*2];fees[name]=rest[i*2+1];});
 return {price:price?.coins||{},pct1:pct1?.coins||{},pct7:pct7?.coins||{},dexs,fees,difficulty};
}
export async function fetchDefi(fetcher){
 const [protocols,hacks,stable,dexs]=await Promise.all([getJson('https://api.llama.fi/protocols',fetcher),getJson('https://api.llama.fi/hacks',fetcher),getJson('https://stablecoins.llama.fi/stablecoins?includePrices=true',fetcher),getJson('https://api.llama.fi/overview/dexs?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true',fetcher).then(d=>d.protocols||[],()=>[])]);
 const chainInputs=await fetchChainInputs(fetcher);
 return {protocols,hacks,stable,dexs,chainInputs};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const out=process.argv[2]||'defi.json',{protocols,hacks,stable,dexs,chainInputs}=await fetchDefi();
 const file=buildDefi(protocols,hacks,stable,{dexs,chainInputs}),problem=checkDefi(file);
 if(problem){console.error('not written: '+problem);process.exit(1);}
 await writeFile(out,JSON.stringify(file)+'\n');
 console.log(`${file.incidents.length} incidents, ${file.movers.length} movers, ${file.volumes.length} volume jumps, ${file.depegs.length} depegs, ${file.chains.length} chain facts`);
}
