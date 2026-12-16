#!/usr/bin/env node
// Refreshes data/defi.signed.json (what is moving in DeFi: hacks of the last days, protocols whose TVL moved against the market, stablecoins off their peg; read from the open DeFiLlama API).
// The file the Folkloop extension reads at /lists/defi.json. Runs in GitHub Actions (workflow "defi"): collect, check, sign with the key in the MARKETS_SIGNING_KEY secret (ECDSA P-256 / SHA-256, IEEE P1363).
// A list that is still fresh, or a new one that looks wrong, leaves the published file untouched.
//   node scripts/defi/publish.mjs [--force]
import {readFile,writeFile} from 'node:fs/promises';
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {fetchDefi,buildDefi,checkDefi} from './collect.mjs';
const FILE='data/defi.signed.json',FRESH_MS=3*3600000,force=process.argv.includes('--force');
const pem=process.env.MARKETS_SIGNING_KEY;
if(!pem){console.error('MARKETS_SIGNING_KEY is not set');process.exit(1);}
let previous=null;
try{previous=JSON.parse(JSON.parse(await readFile(FILE,'utf8')).payload);}catch{}
const age=previous?.generated?Date.now()-Date.parse(previous.generated):Infinity;
if(!force&&age<FRESH_MS){console.log('the published list is '+Math.round(age/60000)+' minutes old: nothing to do');process.exit(0);}
const {protocols,hacks,stable,dexs,chainInputs}=await fetchDefi();
console.log('protocols',protocols.length,'| hacks',hacks.length,'| stablecoins',(stable.peggedAssets||[]).length,'| dexs',dexs.length);
if(protocols.length<1000||hacks.length<100){console.error('not published: DeFiLlama answered with too little data');process.exit(1);}
const file=buildDefi(protocols,hacks,stable,{dexs,chainInputs}),problem=checkDefi(file);
if(problem){console.error('not published: '+problem);process.exit(1);}
const now=Date.now(),payload=JSON.stringify({...file,seq:Math.floor(now/1000),updatedAt:new Date(now).toISOString()});
const key=createPrivateKey(pem),sig=sign('sha256',Buffer.from(payload,'utf8'),{key,dsaEncoding:'ieee-p1363'}).toString('base64');
if(!verify('sha256',Buffer.from(payload,'utf8'),{key:createPublicKey(key),dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64'))){console.error('the signature does not verify');process.exit(1);}
await writeFile(FILE,JSON.stringify({version:1,payload,sig})+'\n');
console.log(`published ${file.incidents.length} incidents, ${file.movers.length} movers, ${file.volumes.length} volume jumps, ${file.depegs.length} depegs, ${file.chains.length} chain facts`);
