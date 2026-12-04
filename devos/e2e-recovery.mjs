import assert from 'node:assert/strict';
import {ciResult} from './policy.mjs';
const repo='Codeshaper-bd/b2b-reorder-collections', page='42c88fbf-a5d5-8187-a832-eff582e5c716', head='7fff016cfa84599cf29a91d8c7b89fb95375dc00', runId=47283613251, workflowId=440561003;
assert.equal(process.env.GITHUB_REPOSITORY,repo);
assert.equal(process.env.GITHUB_REF,'refs/heads/devos/e2e-recovery');
assert.notEqual(process.env.DEVOS_ENABLED,'true');
async function req(url,token,method='GET',body,headers={}){assert(token);const r=await fetch(url,{method,headers:{...headers,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(method+' '+new URL(url).pathname+' HTTP '+r.status);return r.json();}
const g=(path)=>req('https://api.github.com/repos/'+repo+'/'+path,process.env.DEVOS_GITHUB_TOKEN,'GET',undefined,{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'});
const n=(method='GET',body)=>req('https://api.notion.com/v1/pages/'+page,process.env.NOTION_TOKEN,method,body,{'Notion-Version':'2025-09-03'});
const rt=s=>({rich_text:[{text:{content:s}}]});
function checkPage(p){const x=p.properties;assert.equal(x['Task ID'].rich_text.map(r=>r.plain_text).join(''),'E2E-001');assert.equal(x.Project.select.name,'DevOS');assert.equal(x.Milestone.rich_text.map(r=>r.plain_text).join(''),'E2E');assert.equal(x['GitHub Issue'].url,'https://github.com/'+repo+'/issues/2');assert.equal(x.Attempts.number,1);assert(['In progress','PR review','Blocked'].includes(x.Status.status.name));return x;}
checkPage(await n());
const pr=await g('pulls/3');assert.equal(pr.head.sha,head);assert.equal(pr.base.ref,'devos/e2e-validation');assert.equal(pr.head.repo.full_name,repo);assert.equal(pr.merged,true);assert.equal(pr.state,'closed');assert(pr.body.includes('Related issue #2'));
const files=await g('pulls/3/files');assert.equal(files.length,1);assert.equal(files[0].filename,'devos-e2e/fixture.txt');
const f=await g('contents/devos-e2e/fixture.txt?ref='+head);assert.equal(Buffer.from(f.content,'base64').toString(),'DEVOS_E2E_OK\n');
const run=await g('actions/runs/'+runId);assert.equal(run.id,runId);const jobs=await g('actions/runs/'+runId+'/jobs?per_page=100');assert(jobs.total_count<=100);
assert.equal(ciResult([run],jobs.jobs,head,workflowId,'isolated-ci'),'Passed');
console.log('Verified historical isolated CI at exact candidate SHA, PR merged into test base only');
const p=checkPage(await n());
const properties={Status:{status:{name:'PR review'}},Approved:{checkbox:false},'Pull Request':{url:pr.html_url},'CI Status':{select:{name:'Passed'}},'Execution Log':rt('Recovered via Actions API; historical isolated CI '+runId+' passed at '+head+'. PR #3 was merged externally into isolated test base; no production merge. Independent review not verified. Recovery run '+process.env.GITHUB_RUN_ID)};
if(p.Status.status.name==='PR review'&&p.Approved.checkbox===false&&p['Pull Request'].url===pr.html_url&&p['CI Status'].select.name==='Passed'){console.log('Already reconciled; no write needed');}else{await n('PATCH',{properties});}
const after=checkPage(await n());assert.equal(after.Status.status.name,'PR review');assert.equal(after.Approved.checkbox,false);assert.equal(after['Pull Request'].url,pr.html_url);assert.equal(after['CI Status'].select.name,'Passed');console.log('Notion read-back verified; only E2E-001 updated; no production changes');
