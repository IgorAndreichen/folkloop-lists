#!/usr/bin/env node
// Looks at the three published lists. A list older than its limit opens (or updates) one issue "Signed lists are stale" (GitHub mails the owner); when every list is fresh again the issue is closed.
// Also turns back on any workflow that GitHub paused for inactivity. Needs GH_TOKEN (the workflow token) and the gh command.
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile),LIMITS={markets:12,defi:8,games:8};
const gh=(...a)=>run('gh',a,{maxBuffer:1<<22}).then(r=>r.stdout);
const TITLE='Signed lists are stale';
const stale=[];
for(const [name,hours] of Object.entries(LIMITS)){
 let line;
 try{const payload=JSON.parse(JSON.parse(await readFile(`data/${name}.signed.json`,'utf8')).payload),age=(Date.now()-Date.parse(payload.generated))/3600000;
  line=`${name}: ${Number.isFinite(age)?age.toFixed(1)+' h old':'no date'} (limit ${hours} h)`;if(!(age<=hours))stale.push(line);}
 catch(e){line=`${name}: unreadable (${e?.message})`;stale.push(line);}
 console.log(line);
}
try{
 const list=JSON.parse(await gh('workflow','list','--all','--json','name,state,id'));
 for(const w of list)if(w.state!=='active'&&w.name!=='watchdog'){console.log('enabling',w.name,'(was '+w.state+')');await gh('workflow','enable',String(w.id));}
}catch(e){console.error('workflow list failed:',e?.message||e);}
const found=JSON.parse(await gh('issue','list','--state','open','--search',TITLE+' in:title','--json','number,title').catch(()=>'[]')).find(i=>i.title===TITLE);
if(stale.length){
 const body='The signed lists below are older than they should be. Check the workflows (Actions) and the timer on cron-job.org (a token that expired answers 401).\n\n'+stale.map(s=>'- '+s).join('\n')+'\n\n'+new Date().toISOString();
 if(found)await gh('issue','comment',String(found.number),'--body',body);else await gh('issue','create','--title',TITLE,'--body',body);
 process.exitCode=0;
}else if(found){await gh('issue','close',String(found.number),'--comment','All lists are fresh again.');}
