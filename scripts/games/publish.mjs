#!/usr/bin/env node
// Refreshes data/games.signed.json (what is played, sold, watched and released in games right now; read from open store and chart APIs).
// The file the Folkloop extension reads at /lists/games.json. Runs in GitHub Actions (workflow "games"): collect, check, sign with the key in the MARKETS_SIGNING_KEY secret (ECDSA P-256 / SHA-256, IEEE P1363).
// A list that is still fresh, or a new one that looks wrong, leaves the published file untouched.
//   node scripts/games/publish.mjs [--force]
import {readFile,writeFile} from 'node:fs/promises';
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {fetchGames,buildGames,checkGames} from './collect.mjs';
const FILE='data/games.signed.json',FRESH_MS=3*3600000,force=process.argv.includes('--force');
const pem=process.env.MARKETS_SIGNING_KEY;
if(!pem){console.error('MARKETS_SIGNING_KEY is not set');process.exit(1);}
let previous=null;
try{previous=JSON.parse(JSON.parse(await readFile(FILE,'utf8')).payload);}catch{}
const age=previous?.generated?Date.now()-Date.parse(previous.generated):Infinity;
if(!force&&age<FRESH_MS){console.log('the published list is '+Math.round(age/60000)+' minutes old: nothing to do');process.exit(0);}
console.log('keys: twitch '+(process.env.TWITCH_CLIENT_ID&&process.env.TWITCH_CLIENT_SECRET?'present':'missing')+', pandascore '+(process.env.PANDASCORE_TOKEN?'present':'missing'));
const parts=await fetchGames();
for(const n of parts.notes)console.error('note:',n);
const file=buildGames(parts),problem=checkGames(file);
console.log('igdb: upcoming '+(parts.igdb?.upcoming?.length??0)+', released '+(parts.igdb?.released?.length??0)+' | twitch watched '+(parts.twitch?.watched?.length??0));
console.log(Object.entries(file.sections).map(([k,v])=>k+' '+v.length).join(' | ')+' | sources '+file.sources.join(','));
if(problem){console.error('not published: '+problem);process.exit(1);}
const now=Date.now(),payload=JSON.stringify({...file,seq:Math.floor(now/1000),updatedAt:new Date(now).toISOString()});
const key=createPrivateKey(pem),sig=sign('sha256',Buffer.from(payload,'utf8'),{key,dsaEncoding:'ieee-p1363'}).toString('base64');
if(!verify('sha256',Buffer.from(payload,'utf8'),{key:createPublicKey(key),dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64'))){console.error('the signature does not verify');process.exit(1);}
await writeFile(FILE,JSON.stringify({version:1,payload,sig})+'\n');
console.log('published '+payload.length+' bytes');
