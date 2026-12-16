#!/usr/bin/env node
// What is happening with games right now, from open store and chart APIs: what is played, sold and streamed, what has just been released, what comes soon, free games and discounts, mobile charts.
// It runs in the cloud (the site's workflow "games"), not in the extension: the extension reads the small signed file and then looks on X for what people say about these names. Only facts (names, dates, ranks, numbers) are kept.
//   node scripts/games/collect.mjs [out.json]
// Sources without a key: Steam (charts, store lists, Browse items), Epic free games, Apple top charts (genre Games). Optional with keys in the environment: Twitch (TWITCH_CLIENT_ID + TWITCH_CLIENT_SECRET: top games by viewers, IGDB dates of consoles) and PandaScore (PANDASCORE_TOKEN: esports matches).
// Output: {version:1, generated, sources:[...], sections:{hot:[Item], sellers:[Item], upcoming:[Item], released:[Item], deals:[Item], mobile:[Item], watched:[Item], esports:[Event]}}
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
export const LIMITS={hot:30,sellers:20,upcoming:25,released:25,deals:20,mobile:30,watched:20,esports:20};
export const RELEASED_DAYS=45,UPCOMING_DAYS=120;
const UA='Mozilla/5.0 (compatible; FolkloopLists/1.0; +https://folkloop.app)';
const text=(v,max=80)=>String(v??'').replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const num=v=>{const n=Number(v);return Number.isFinite(n)?n:0;};
const day=sec=>new Date(num(sec)*1000).toISOString().slice(0,10);
// "Path of Exile 2®" -> "Path of Exile 2"; the name before a subtitle and without punctuation are the ways people write a game
export const cleanName=name=>text(String(name||'').replace(/[®™©℠]/g,'')).replace(/\s*[-–—]\s*(?:early access|pre-?order|deluxe edition|demo)$/i,'').trim();
export function aliasesOf(name){
 const out=new Set(),base=cleanName(name);
 const head=base.split(/\s*[:–—]\s+|\s+-\s+/)[0].trim();
 if(head&&head!==base&&head.length>=4)out.add(head);
 const plain=base.replace(/[^\p{L}\p{N} ]/gu,' ').replace(/\s+/g,' ').trim();
 if(plain&&plain!==base&&plain.length>=4)out.add(plain);
 return [...out].slice(0,3);
}
async function get(url,{headers={},retries=2}={}){
 for(let i=0;;i++){
  try{const res=await fetch(url,{headers:{'user-agent':UA,accept:'application/json',...headers},signal:AbortSignal.timeout(20000)});if(!res.ok)throw new Error('HTTP '+res.status);return await res.json();}
  catch(e){if(i>=retries)throw new Error(url.split('?')[0]+': '+(e?.message||e));await new Promise(r=>setTimeout(r,1500*(i+1)));}
 }
}
const settled=async(label,promise,notes)=>{try{return await promise;}catch(e){notes.push(label+': '+(e?.message||e));return null;}};
// ---- Steam
const STEAM_CTX={language:'english',country_code:'US'};
export async function steamItems(appids){
 const out=new Map(),ids=[...new Set(appids.filter(Boolean))];
 for(let i=0;i<ids.length;i+=40){
  const input={ids:ids.slice(i,i+40).map(appid=>({appid})),context:STEAM_CTX,data_request:{include_basic_info:true,include_release:true,include_platforms:true}};
  const d=await get('https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json='+encodeURIComponent(JSON.stringify(input)));
  for(const it of d?.response?.store_items||[])if(it?.appid&&it.name)out.set(it.appid,it);
 }
 return out;
}
const platformsOf=p=>[p?.windows||p?.mac||p?.steamos_linux?'pc':null].filter(Boolean);
const releaseOf=it=>{const s=num(it?.release?.steam_release_date);return s?day(s):null;};
function steamItem(appid,it,extra={}){
 const name=cleanName(it?.name);if(!name)return null;
 return {id:'st:'+appid,name,aliases:aliasesOf(name),releaseDate:releaseOf(it),platforms:platformsOf(it.platforms),url:'https://store.steampowered.com/app/'+appid,source:'steam',...extra};
}
const appidFromLogo=item=>{const m=/\/apps\/(\d+)\//.exec(item?.logo||'');return m?Number(m[1]):null;};
async function steamSearch(filter,count){
 const d=await get(`https://store.steampowered.com/search/results/?query&start=0&count=${count}&dynamic_data=&sort_by=_ASC&filter=${filter}&json=1&cc=us&l=english`);
 return (d?.items||[]).map(i=>({appid:appidFromLogo(i),name:i.name})).filter(i=>i.appid);
}
export async function collectSteam(notes,{now=Date.now()}={}){
 const [conc,most,sellers,soon,fresh,featured]=await Promise.all([
  settled('steam concurrent',get('https://api.steampowered.com/ISteamChartsService/GetGamesByConcurrentPlayers/v1/'),notes),
  settled('steam most played',get('https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/'),notes),
  settled('steam topsellers',steamSearch('topsellers',LIMITS.sellers+10),notes),
  settled('steam coming soon',steamSearch('popularcomingsoon',LIMITS.upcoming+15),notes),
  settled('steam popular new',steamSearch('popularnew',60),notes),
  settled('steam featured',get('https://store.steampowered.com/api/featuredcategories?cc=us&l=en'),notes)]);
 const rank=(conc?.response?.ranks||[]).slice(0,LIMITS.hot),lastWeek=new Map((most?.response?.ranks||[]).map(r=>[r.appid,{rank:r.rank,last:r.last_week_rank}]));
 const want=[...rank.map(r=>r.appid),...(sellers||[]).map(r=>r.appid),...(soon||[]).map(r=>r.appid),...(fresh||[]).map(r=>r.appid),...(featured?.new_releases?.items||[]).map(i=>i.id),...(featured?.coming_soon?.items||[]).map(i=>i.id)];
 const items=want.length?await settled('steam items',steamItems(want),notes):null;
 const info=items||new Map(),dayMs=86400000;
 const hot=rank.map((r,i)=>steamItem(r.appid,info.get(r.appid),{rank:i+1,players:r.concurrent_in_game,peak:r.peak_in_game,...(lastWeek.get(r.appid)?{weekRank:lastWeek.get(r.appid).rank,lastWeekRank:lastWeek.get(r.appid).last}:{})})).filter(Boolean);
 const sell=(sellers||[]).map((r,i)=>steamItem(r.appid,info.get(r.appid),{rank:i+1})).filter(Boolean).filter(x=>!/^steam (deck|frame|machine|controller)/i.test(x.name)).slice(0,LIMITS.sellers);
 const upcoming=[...(soon||[]),...(featured?.coming_soon?.items||[]).map(i=>({appid:i.id}))].map((r,i)=>steamItem(r.appid,info.get(r.appid),{rank:i+1})).filter(Boolean)
  .filter(x=>!x.releaseDate||Date.parse(x.releaseDate)>=now-86400000).filter(x=>!/\bdemo\b|\bplaytest\b/i.test(x.name))
  .filter((x,i,a)=>a.findIndex(y=>y.id===x.id)===i).slice(0,LIMITS.upcoming);
 const released=[...(fresh||[]),...(featured?.new_releases?.items||[]).map(i=>({appid:i.id}))].map(r=>steamItem(r.appid,info.get(r.appid))).filter(Boolean)
  .filter(x=>x.releaseDate&&Date.parse(x.releaseDate)<=now&&Date.parse(x.releaseDate)>=now-RELEASED_DAYS*dayMs).filter((x,i,a)=>a.findIndex(y=>y.id===x.id)===i)
  .map((x,i)=>({...x,rank:i+1})).slice(0,LIMITS.released);
 const deals=(featured?.specials?.items||[]).filter(i=>i?.discounted&&num(i.discount_percent)>=40&&i.name).map(i=>({id:'st:'+i.id,name:cleanName(i.name),aliases:aliasesOf(i.name),discountPercent:num(i.discount_percent),price:Math.round(num(i.final_price))/100,currency:text(i.currency,4),discountEnds:i.discount_expiration?day(i.discount_expiration):null,url:'https://store.steampowered.com/app/'+i.id,source:'steam'}));
 return {hot,sellers:sell,upcoming,released,deals};
}
// ---- Epic free games (now and next week)
export async function collectEpic(notes,{now=Date.now()}={}){
 const d=await settled('epic',get('https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US'),notes);
 const out=[];
 for(const e of d?.data?.Catalog?.searchStore?.elements||[]){
  const name=cleanName(e.title);if(!name||/mystery game/i.test(name))continue;
  const offers=[...(e.promotions?.promotionalOffers||[]),...(e.promotions?.upcomingPromotionalOffers||[])].flatMap(o=>o.promotionalOffers||[]);
  const free=offers.find(o=>o.discountSetting?.discountPercentage===0);if(!free)continue;
  const start=Date.parse(free.startDate),end=Date.parse(free.endDate);if(!(end>now))continue;
  out.push({id:'ep:'+text(e.id,40),name,aliases:aliasesOf(name),free:true,freeFrom:free.startDate?.slice(0,10)||null,freeUntil:free.endDate?.slice(0,10)||null,now:start<=now,url:e.productSlug||e.urlSlug?'https://store.epicgames.com/en-US/p/'+text(e.productSlug||e.urlSlug,80).replace(/\/home$/,''):null,source:'epic'});
 }
 return out.slice(0,LIMITS.deals);
}
// ---- Apple top charts (Games)
export async function collectApple(notes){
 const out=[];
 for(const [kind,label] of [['topgrossingapplications','grossing'],['topfreeapplications','free']]){
  const d=await settled('apple '+label,get(`https://itunes.apple.com/us/rss/${kind}/limit=30/genre=6014/json`),notes);
  (d?.feed?.entry||[]).forEach((e,i)=>{const name=cleanName(e?.['im:name']?.label);if(name)out.push({id:'ap:'+label+':'+text(e?.id?.attributes?.['im:id'],20),name,aliases:aliasesOf(name),rank:i+1,chart:label,maker:text(e?.['im:artist']?.label,60),url:text(e?.id?.label,200).replace(/\?.*$/,''),source:'apple'});});
 }
 return out;
}
// ---- Twitch (top games by viewers) and IGDB (dates of consoles), only with the keys
async function twitchToken(notes){
 const id=process.env.TWITCH_CLIENT_ID,secret=process.env.TWITCH_CLIENT_SECRET;if(!id||!secret)return null;
 try{const res=await fetch(`https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(secret)}&grant_type=client_credentials`,{method:'POST',signal:AbortSignal.timeout(15000)});if(!res.ok)throw new Error('HTTP '+res.status);return {id,token:(await res.json()).access_token};}
 catch(e){notes.push('twitch token: '+(e?.message||e));return null;}
}
// ---- IGDB (Twitch account): new and coming games on every platform, by hype and follows; platform names are short ("PS5", "XSX")
const PLATFORM_NAMES=new Map([['PC','pc'],['Mac','pc'],['Linux','pc'],['PS5','ps5'],['PS4','ps4'],['XSX|S','xbox'],['XSX','xbox'],['XONE','xbox'],['Series X','xbox'],['Switch','switch'],['Switch 2','switch'],['NSW2','switch'],['iOS','ios'],['Android','android'],['PS VR2','ps5']]);
const platformKey=a=>PLATFORM_NAMES.get(String(a||'').trim())||null;
async function igdbQuery(auth,body,notes,label){
 try{
  const res=await fetch('https://api.igdb.com/v4/games',{method:'POST',headers:{'client-id':auth.id,authorization:'Bearer '+auth.token,accept:'application/json','content-type':'text/plain','user-agent':UA},body,signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw new Error('HTTP '+res.status);const list=await res.json();return Array.isArray(list)?list:[];
 }catch(e){notes.push('igdb '+label+': '+(e?.message||e));return [];}
}
export function igdbItem(g,extra={}){
 const name=cleanName(g?.name);if(!name||!g?.id)return null;
 const platforms=[...new Set((g.platforms||[]).map(p=>platformKey(p?.abbreviation||p?.name)).filter(Boolean))];
 const aliases=[...new Set([...aliasesOf(name),...(g.alternative_names||[]).map(a=>cleanName(a?.name)).filter(a=>a&&a.length>=3&&a!==name)])].slice(0,4);
 return {id:'ig:'+g.id,name,aliases,releaseDate:g.first_release_date?day(g.first_release_date):null,platforms,hypes:num(g.hypes)||undefined,follows:num(g.follows)||undefined,url:/^https:\/\/www\.igdb\.com\//.test(g.url||'')?g.url:null,source:'igdb',...extra};
}
export async function collectIgdb(notes,auth,{now=Date.now()}={}){
 if(!auth)return {upcoming:[],released:[]};
 const sec=Math.floor(now/1000),fields='fields name,first_release_date,platforms.abbreviation,hypes,follows,alternative_names.name,url;';
 const [up,rec]=await Promise.all([
  igdbQuery(auth,`${fields} where first_release_date > ${sec} & first_release_date < ${sec+UPCOMING_DAYS*86400} & hypes > 2 & version_parent = null; sort hypes desc; limit 40;`,notes,'upcoming'),
  igdbQuery(auth,`${fields} where first_release_date > ${sec-RELEASED_DAYS*86400} & first_release_date <= ${sec} & (follows > 2 | hypes > 0 | total_rating_count > 1) & version_parent = null; sort follows desc; limit 40;`,notes,'released')]);
 return {upcoming:up.map(g=>igdbItem(g)).filter(Boolean),released:rec.map(g=>igdbItem(g)).filter(Boolean)};
}
const normKey=n=>String(n||'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
// the same game on Steam and in IGDB is one entry (platforms are joined, the Steam entry keeps its number); lists alternate between the two sources so that console games are not pushed out by small Steam titles
export function mergeLists(steamList=[],igdbList=[],limit=25){
 const out=[],seen=new Map();
 const add=item=>{
  const k=normKey(item.name),have=seen.get(k);
  if(have){have.platforms=[...new Set([...(have.platforms||[]),...(item.platforms||[])])];have.hypes??=item.hypes;have.follows??=item.follows;have.releaseDate??=item.releaseDate;for(const a of item.aliases||[])if(!have.aliases.includes(a)&&have.aliases.length<4)have.aliases.push(a);return;}
  const copy={...item,aliases:[...(item.aliases||[])]};seen.set(k,copy);out.push(copy);
 };
 const a=[...steamList],b=[...igdbList];
 while((a.length||b.length)&&out.length<limit*2){if(b.length)add(b.shift());if(a.length)add(a.shift());}
 return out.slice(0,limit).map((x,i)=>({...x,rank:i+1}));
}
export async function collectTwitch(notes,auth){
 if(!auth)return {watched:[],igdb:[]};
 const headers={'client-id':auth.id,authorization:'Bearer '+auth.token};
 const top=await settled('twitch top games',get('https://api.twitch.tv/helix/games/top?first=30',{headers}),notes);
 const games=top?.data||[],watched=[];
 for(const [i,g] of games.slice(0,LIMITS.watched).entries()){
  const s=await settled('twitch streams',get('https://api.twitch.tv/helix/streams?first=100&game_id='+encodeURIComponent(g.id),{headers}),notes);
  const viewers=(s?.data||[]).reduce((a,x)=>a+num(x.viewer_count),0),name=cleanName(g.name);
  if(name&&!/^(just chatting|music|art|irl|talk shows|sports|special events|slots|pools, hot tubs, and beaches|asmr|travel & outdoors|fitness & health|food & drink|science & technology|software and game development|games \+ demos)/i.test(name))watched.push({id:'tw:'+text(g.id,20),name,aliases:aliasesOf(name),rank:i+1,viewers,source:'twitch'});
 }
 return {watched,igdb:[]};
}
// ---- PandaScore (upcoming and running esports matches), only with the token
export async function collectEsports(notes){
 const token=process.env.PANDASCORE_TOKEN;if(!token)return [];
 const d=await settled('pandascore',get('https://api.pandascore.co/matches/upcoming?per_page=50&sort=begin_at',{headers:{authorization:'Bearer '+token}}),notes);
 return (Array.isArray(d)?d:[]).filter(m=>m?.begin_at&&m?.league?.name).map(m=>({id:'ps:'+text(m.id,20),game:text(m.videogame?.name,40),league:text(m.league?.name,60),serie:text(m.serie?.full_name,60),name:text(m.name,80),startsAt:m.begin_at,teams:(m.opponents||[]).map(o=>text(o?.opponent?.name,40)).filter(Boolean).slice(0,2),source:'pandascore'})).slice(0,LIMITS.esports);
}
export async function fetchGames({now=Date.now()}={}){
 const notes=[],auth=await twitchToken(notes);
 const [steam,epic,mobile,twitch,esports,igdb]=await Promise.all([collectSteam(notes,{now}),collectEpic(notes,{now}),collectApple(notes),collectTwitch(notes,auth),collectEsports(notes),collectIgdb(notes,auth,{now})]);
 const sources=['steam','epic','apple',...(auth?['twitch','igdb']:[]),...(process.env.PANDASCORE_TOKEN?['pandascore']:[])];
 return {steam,epic,mobile,twitch,esports,igdb,sources,notes};
}
export function buildGames(parts,{now=Date.now()}={}){
 const {steam,epic,mobile,twitch,esports,igdb,sources}=parts;
 const deals=[...epic,...steam.deals].slice(0,LIMITS.deals);
 return {version:1,generated:new Date(now).toISOString(),sources,sections:{hot:steam.hot,sellers:steam.sellers,upcoming:mergeLists(steam.upcoming,igdb?.upcoming||[],LIMITS.upcoming),released:mergeLists(steam.released,igdb?.released||[],LIMITS.released),deals,mobile:(mobile||[]).slice(0,LIMITS.mobile),watched:twitch?.watched||[],esports:esports||[]}};
}
// a new list that looks wrong is not published
export function checkGames(file){
 const s=file?.sections||{};
 if(!Array.isArray(s.hot)||s.hot.length<20)return 'Steam charts gave too few games ('+(s.hot?.length??0)+')';
 if((s.sellers?.length||0)<8)return 'Steam top sellers gave too few games ('+(s.sellers?.length??0)+')';
 if((s.upcoming?.length||0)<8)return 'upcoming list too short ('+(s.upcoming?.length??0)+')';
 if((s.released?.length||0)<5)return 'released list too short ('+(s.released?.length??0)+')';
 const size=JSON.stringify(file).length;if(size>150000)return 'file too large ('+size+' bytes)';
 for(const k of Object.keys(s))for(const it of s[k]||[])if(!it||!text(it.name||it.league))return 'an entry without a name in '+k;
 return null;
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 const parts=await fetchGames(),file=buildGames(parts),problem=checkGames(file);
 for(const n of parts.notes)console.error('note:',n);
 console.log(Object.entries(file.sections).map(([k,v])=>k+' '+v.length).join(' | '));
 if(problem)console.error('check: '+problem);
 if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(file,null,1)+'\n');
}
