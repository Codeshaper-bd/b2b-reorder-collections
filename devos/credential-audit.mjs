import assert from 'node:assert/strict';
const repo='Codeshaper-bd/b2b-reorder-collections';
assert.equal(process.env.GITHUB_REPOSITORY,repo);assert.notEqual(process.env.DEVOS_ENABLED,'true');
async function read(url,token,headers={}){assert(token);const r=await fetch(url,{headers:{...headers,Authorization:'Bearer '+token},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(new URL(url).pathname+' HTTP '+r.status);return r.json();}
const g=p=>read('https://api.github.com/repos/'+repo+(p?'/'+p:''),process.env.DEVOS_GITHUB_TOKEN,{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'});
const n=p=>read('https://api.notion.com/v1/'+p,process.env.NOTION_TOKEN,{'Notion-Version':'2025-09-03'});
const info=await g('');assert.equal(info.full_name,repo);assert.equal(info.private,true);assert.equal(info.allow_auto_merge,false);
const issue=await g('issues/2');assert.equal(issue.number,2);
const pr=await g('pulls/3');assert.equal(pr.head.sha,'7fff016cfa84599cf29a91d8c7b89fb95375dc00');
const reviews=await g('pulls/3/reviews');assert(Array.isArray(reviews));
const run=await g('actions/runs/47283613251');assert.equal(run.conclusion,'success');
const jobs=await g('actions/runs/47283613251/jobs');assert(jobs.jobs.some(j=>j.name==='isolated-ci'&&j.conclusion==='success'));
const page=await n('pages/42c88fbf-a5d5-8187-a832-eff582e5c716');assert.equal(page.properties['CI Status'].select.name,'Passed');
const contract=await n('blocks/42c88fbf-a5d5-8167-9291-f35bf216ebc4/children');assert(contract.results.length>0);
assert(process.env.CLAUDE_CODE_OAUTH_TOKEN);
console.log('Required read capabilities verified: repository, issues, PRs, reviews, Actions runs/jobs, Notion task and blocks. OAuth secret present; prior smoke proves execution. Token maximum granted scope requires owner inspection.');
