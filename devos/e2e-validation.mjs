import fs from 'node:fs';
import assert from 'node:assert/strict';
import {selectTask} from './policy.mjs';
const repo='Codeshaper-bd/b2b-reorder-collections', base='devos/e2e-validation', id='E2E-001', page='42c88fbf-a5d5-8187-a832-eff582e5c716', ds='42c88fbf-a5d5-8165-a6bb-000b0c1ab15c';
assert.equal(process.env.GITHUB_REPOSITORY,repo);assert.equal(process.env.GITHUB_REF,'refs/heads/'+base);assert.notEqual(process.env.DEVOS_ENABLED,'true','Production switch must remain off');
const n=async(path,method='GET',body)=>req('https://api.notion.com/v1/'+path,process.env.NOTION_TOKEN,method,body,{'Notion-Version':'2025-09-03'});
const g=async(path,method='GET',body)=>req('https://api.github.com/repos/'+repo+'/'+path,process.env.DEVOS_GITHUB_TOKEN,method,body,{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'});
async function req(url,token,method,body,headers){assert(token);const r=await fetch(url,{method,headers:{...headers,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(method+' '+new URL(url).pathname+' HTTP '+r.status);return r.json();}
const rt=s=>({rich_text:[{text:{content:s}}]});
const read=async()=>{const p=(await n('pages/'+page)).properties;assert.equal(p['Task ID'].rich_text.map(x=>x.plain_text).join(''),id);assert.equal(p.Project.select.name,'DevOS');assert.equal(p.Milestone.rich_text.map(x=>x.plain_text).join(''),'E2E');return p;};
const update=async properties=>{await read();return n('pages/'+page,'PATCH',{properties});};
const mode=process.argv[2];
if(mode==='plan'){
 const q=await n('data_sources/'+ds+'/query','POST',{filter:{property:'Task ID',rich_text:{equals:id}}});assert.equal(q.results.length,1);assert.equal(q.results[0].id,page);assert.equal(q.has_more,false);
 const p=await read();assert.equal(p.Status.status.name,'Ready');assert.equal(p.Approved.checkbox,true);assert.equal(p.Attempts.number,0);
 assert.equal(selectTask([{id,project:'DevOS',status:'Ready',approved:true,attempts:0,deps:[],priority:'P2'}],{project:'B2B Reorder & Collections',repository:repo,maxAttempts:2}),null);
 const b=await n('blocks/'+page+'/children');const contract=b.results.flatMap(x=>x[x.type]?.rich_text||[]).map(x=>x.plain_text).join('\n');assert(contract.includes('DEVOS_E2E_OK'));assert(contract.includes('devos-e2e/fixture.txt'));
 const issue=await g('issues','POST',{title:'[E2E-001] Isolated DevOS validation',body:'Synthetic validation only. No production task. Notion: '+q.results[0].url+'\n<!-- devos-e2e:E2E-001 -->'});
 await update({Status:{status:{name:'In progress'}},Attempts:{number:1},'GitHub Issue':{url:issue.html_url},'Execution Log':rt('Isolated test run '+process.env.GITHUB_RUN_ID)});
 fs.appendFileSync(process.env.GITHUB_OUTPUT,'issue='+issue.number+'\n');console.log('Selected E2E-001, production resolver excludes it; issue '+issue.number);
}else if(mode==='reconcile'){
 const p=await read();assert.equal(p.Status.status.name,'In progress');const prs=await g('pulls?state=open&base='+base+'&head=Codeshaper-bd:devos/e2e-candidate-'+process.env.GITHUB_RUN_ID);assert.equal(prs.length,1);const pr=prs[0];assert(pr.draft);assert.equal(pr.base.ref,base);assert.equal(pr.head.repo.full_name,repo);
 const files=await g('pulls/'+pr.number+'/files');assert.equal(files.length,1);assert.equal(files[0].filename,'devos-e2e/fixture.txt');
 const f=await g('contents/devos-e2e/fixture.txt?ref='+pr.head.sha);assert.equal(Buffer.from(f.content,'base64').toString(),'DEVOS_E2E_OK\n');
 const checks=await g('commits/'+pr.head.sha+'/check-runs');const ci=checks.check_runs.filter(x=>x.name==='isolated-ci');assert(ci.length>0&&ci.every(x=>x.conclusion==='success'),'Isolated CI has not passed');
 await update({Status:{status:{name:'PR review'}},Approved:{checkbox:false},'Pull Request':{url:pr.html_url},'CI Status':{select:{name:'Passed'}},'Execution Log':rt('Synthetic fixture verified, isolated CI passed, draft PR '+pr.number+'; no merge. Run '+process.env.GITHUB_RUN_ID)});
 const after=await read();assert.equal(after.Status.status.name,'PR review');assert.equal(after['CI Status'].select.name,'Passed');assert.equal(after['Pull Request'].url,pr.html_url);console.log('Reconciled '+pr.html_url+'; no merge');
}else throw Error('Unknown mode');
