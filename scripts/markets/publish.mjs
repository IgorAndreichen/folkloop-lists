#!/usr/bin/env node
// Refreshes data/markets.signed.json (the prediction bets the Folkloop extension reads at /lists/markets.json). Runs in GitHub Actions (workflow "markets").
// The list is collected from the public lists of Polymarket and Kalshi, checked, signed with the key in the MARKETS_SIGNING_KEY secret (ECDSA P-256 / SHA-256, IEEE P1363),
// and written as the envelope {version:1, payload, sig}. A list that is still fresh, or a new one that looks wrong, leaves the published file untouched.
//   node scripts/markets/publish.mjs [--force]
import {readFile,writeFile} from 'node:fs/promises';
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {fetchPolymarket,fetchKalshi,buildMarkets,checkMarkets,checkAgainst} from './collect.mjs';
const FILE='data/markets.signed.json',FRESH_MS=7*3600000,force=process.argv.includes('--force');
const pem=process.env.MARKETS_SIGNING_KEY;
if(!pem){console.error('MARKETS_SIGNING_KEY is not set');process.exit(1);}
let previous=null;
try{const env=JSON.parse(await readFile(FILE,'utf8'));previous=JSON.parse(env.payload);}catch{}
const age=previous?.generated?Date.now()-Date.parse(previous.generated):Infinity;
if(!force&&age<FRESH_MS){console.log('the published list is '+Math.round(age/60000)+' minutes old: nothing to do');process.exit(0);}
const [poly,kalshi]=await Promise.all([fetchPolymarket(),fetchKalshi()]);
console.log('polymarket events',poly.length,'| kalshi events',kalshi.length);
const file=buildMarkets(poly,kalshi);
const problem=checkMarkets(file)||checkAgainst(previous,file);
if(problem){console.error('not published: '+problem);process.exit(1);}
const now=Date.now(),payload=JSON.stringify({...file,seq:Math.floor(now/1000),updatedAt:new Date(now).toISOString()});
const key=createPrivateKey(pem),sig=sign('sha256',Buffer.from(payload,'utf8'),{key,dsaEncoding:'ieee-p1363'}).toString('base64');
if(!verify('sha256',Buffer.from(payload,'utf8'),{key:createPublicKey(key),dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64'))){console.error('the signature does not verify');process.exit(1);}
await writeFile(FILE,JSON.stringify({version:1,payload,sig})+'\n');
console.log('published '+file.markets.length+' bets');
