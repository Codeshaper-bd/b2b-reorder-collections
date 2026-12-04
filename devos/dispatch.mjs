import fs from 'node:fs';
import {selectTask,mergeEligible} from './policy.mjs';
const cfg=JSON.parse(fs.readFileSync(new URL('./config.json',import.meta.url)));
const mode=process.argv[2]||'dry-run';
const live=['live','block-runner'].includes(mode)&&process.env.DEVOS_ENABLED==='true';
const nt=process.env.NOTION_TOKEN, gt=process.env.DEVOS_GITHUB_TOKEN;
if(!nt||!gt)throw Error('Missing integration secrets');
if(process.env.GITHUB_REPOSITORY!==cfg.repository)throw Error('Unexpected repository');
async function req(url,token,method='GET',body,notion=false){
 const res=await fetch(url,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(notion?{'Notion-Version':'2025-09-03'}:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
 if(!res.ok)throw Error(method+' '+new URL(url).pathname+' HTTP '+res.status);
 return res.status===204?null:res.json();
}
const n=(path,method,body)=>req('https://api.notion.com/v1/'+path,nt,method,body,true);
const g=(path,method,body)=>req('https://api.github.com/repos/'+cfg.repository+(path?'/'+path:''),gt,method,body);
const text=p=>(p?.[p.type]||[]).map(x=>x.plain_text??x.text?.content??'').join('');
function decode(page){const p=page.properties;return {page:page.id,url:page.url,id:text(p['Task ID']),name:text(p.Name),project:p.Project?.select?.name,status:p.Status?.status?.name,approved:p.Approved?.checkbox===true,attempts:p.Attempts?.number??0,deps:text(p.Dependencies).split(',').map(x=>x.trim()).filter(Boolean),priority:p.Priority?.select?.name||'P2',milestone:text(p.Milestone),repo:text(p.Repository),issue:p['GitHub Issue']?.url,pr:p['Pull Request']?.url,log:text(p['Execution Log']),edited:page.last_edited_time};}
async function rows(){let cursor,all=[];do{const r=await n('data_sources/'+cfg.notionDataSource+'/query','POST',{page_size:100,...(cursor?{start_cursor:cursor}:{})});all.push(...r.results.map(decode));cursor=r.has_more?r.next_cursor:null;}while(cursor);return all;}
const rt=s=>({rich_text:[{text:{content:String(s).slice(0,1900)}}]});
async function update(t,p){if(!live)throw Error('Write disabled');return n('pages/'+t.page,'PATCH',{properties:p});}
async function pages(path){let all=[];for(let i=1;i<=30;i++){const a=await g(path+(path.includes('?')?'&':'?')+'per_page=100&page='+i);if(!Array.isArray(a))throw Error('Unexpected paginated response');all.push(...a);if(a.length<100)return all;}throw Error('Pagination limit; manual review required');}
const marker=t=>'<!-- devos-task:'+t.id+' -->';
const output=(key,val)=>fs.appendFileSync(process.env.GITHUB_OUTPUT,key+'='+val+'\n');
async function taskBody(t){let cursor,lines=[];do{const r=await n('blocks/'+t.page+'/children?page_size=100'+(cursor?'&start_cursor='+encodeURIComponent(cursor):''));for(const b of r.results){if(b.has_children)throw Error('Nested task requirements require manual review');const q=b[b.type]?.rich_text;if(q)lines.push(q.map(x=>x.plain_text).join(''));}cursor=r.has_more?r.next_cursor:null;}while(cursor);const body=lines.join('\n');if(!body.includes('Acceptance criteria')||body.length>24000)throw Error('Task contract missing or too large');return body;}
const scoped=t=>t.project===cfg.project&&(!t.repo||t.repo===cfg.repository)&&/^B2B-\d{3}$/.test(t.id);
async function inspectPR(t){const match=t.pr?.match(/^https:\/\/github\.com\/Codeshaper-bd\/b2b-reorder-collections\/pull\/(\d+)$/i);if(!match)return null;return g('pulls/'+match[1]);}
async function reconcile(all){for(const t of all.filter(scoped)){if(!['Queued','In progress','PR review'].includes(t.status))continue;
 let pr=await inspectPR(t);
 if(!pr){const candidates=await pages('pulls?state=all&head='+encodeURIComponent(cfg.repository.split('/')[0]+':devos/'+t.id.toLowerCase()+'-'+t.attempts));if(candidates.length===1)pr=candidates[0];else if(candidates.length>1)throw Error('Ambiguous PR');}
 if(!pr){if(Date.now()-Date.parse(t.edited)>3600000)await update(t,{Status:{status:{name:'Blocked'}},'Execution Log':rt('Stale execution; inspect workflow before approved retry')});continue;}
 if(pr.base.ref!=='main'||pr.head.repo?.full_name!==cfg.repository||pr.head.ref!=='devos/'+t.id.toLowerCase()+'-'+t.attempts||!pr.body?.includes(marker(t)))throw Error('PR identity mismatch');
 const [checkData,revs]=await Promise.all([g('commits/'+pr.head.sha+'/check-runs?per_page=100'),pages('pulls/'+pr.number+'/reviews')]);
 const checks=checkData.check_runs||[];const ci=checks.filter(c=>c.name==='devos-ci');const passed=ci.length>0&&ci.every(c=>c.status==='completed'&&c.conclusion==='success');
 const failed=checks.some(c=>c.status==='completed'&&['failure','cancelled','timed_out'].includes(c.conclusion));
 const latest=new Map();for(const r of revs)if(['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(r.state))latest.set(r.user.login,r);
 const reviews=[...latest.values()].map(r=>({...r,independent:r.user.login!==pr.user.login&&['OWNER','MEMBER','COLLABORATOR'].includes(r.author_association)}));
 const reviewed=reviews.some(r=>r.independent&&r.state==='APPROVED'&&r.commit_id===pr.head.sha)&&!reviews.some(r=>r.state==='CHANGES_REQUESTED');
 if(pr.merged){await update(t,{Status:{status:{name:passed&&reviewed?'Done':'Blocked'}},'Pull Request':{url:pr.html_url},'CI Status':{select:{name:passed?'Passed':'Failed'}},'Execution Log':rt(passed&&reviewed?'Verified merge '+pr.merge_commit_sha:'Merged without verified CI/review; owner investigation required')});continue;}
 if(pr.state==='closed'){await update(t,{Status:{status:{name:'Blocked'}},'Execution Log':rt('PR closed without merge')});continue;}
 await update(t,{Status:{status:{name:'PR review'}},'Pull Request':{url:pr.html_url},'CI Status':{select:{name:passed?'Passed':failed?'Failed':'Pending'}}});
 if(process.env.DEVOS_AUTO_MERGE==='true'&&pr.labels.some(l=>l.name==='devos-auto-merge')&&pr.mergeable===true&&checkData.total_count===checks.length){
 const branch=await g('branches/main');const repository=await g('');if(!branch.protected||repository.allow_auto_merge!==true)continue;const files=await pages('pulls/'+pr.number+'/files');const fresh=decode(await n('pages/'+t.page));if(fresh.status==='PR review'&&mergeEligible(fresh,files,checks,reviews,pr.head.sha,true)){const result=await g('pulls/'+pr.number+'/merge','PUT',{sha:pr.head.sha,merge_method:'squash'});if(!result.merged)throw Error('Merge rejected');}}
 }}
if(mode==='block-runner'){
 if(!live)throw Error('Write disabled');
 const t=decode(await n('pages/'+process.env.DEVOS_TASK_PAGE));
 if(!scoped(t)||t.id!==process.env.DEVOS_TASK_ID||t.status!=='In progress'||t.attempts!==Number(process.env.DEVOS_ATTEMPT))throw Error('Task identity or state changed');
 await update(t,{Status:{status:{name:'Blocked'}},Approved:{checkbox:false},'Execution Log':rt('Claude runner did not succeed. Possible quota, authentication, timeout or execution failure. Inspect run '+process.env.GITHUB_RUN_ID+'; no API fallback. Owner must verify reset/credentials and explicitly approve retry.')});
 console.log('Runner failure blocked; approval cleared');process.exit(0);
}
if(mode==='verify-publish'){
 const t=decode(await n('pages/'+process.env.DEVOS_TASK_PAGE));
 if(!scoped(t)||t.id!==process.env.DEVOS_TASK_ID||t.status!=='In progress'||!t.approved||t.attempts!==Number(process.env.DEVOS_ATTEMPT))throw Error('Task authorization changed; publication blocked');
 const contract=Buffer.from(await taskBody(t)).toString('base64');
 if(contract!==process.env.DEVOS_CONTRACT)throw Error('Task requirements changed; publication blocked');
 const all=await rows();const byId=new Map(all.map(x=>[x.id,x]));
 if(byId.size!==all.length||!t.deps.every(d=>byId.get(d)?.status==='Done'))throw Error('Dependencies changed; publication blocked');
 console.log('Publication authorization verified');process.exit(0);
}
let all=await rows();const info=await g('');
if(info.full_name!==cfg.repository||info.default_branch!=='main'||!info.private)throw Error('Repository configuration mismatch');
console.log('Notion rows: '+all.length+'; repository read verified; mode: '+(live?'live':'dry-run'));
if(live){await reconcile(all);all=await rows();}
const t=selectTask(all,cfg);console.log('Eligible task: '+(t?.id||'none'));
if(!live||!t){output('task','');process.exit(0);}
const fresh=decode(await n('pages/'+t.page));if(JSON.stringify(fresh)!==JSON.stringify(t))throw Error('Task changed; retry next run');
const body=await taskBody(t);const after=decode(await n('pages/'+t.page));if(after.edited!==fresh.edited)throw Error('Task edited during read');
const issues=(await pages('issues?state=all')).filter(i=>!i.pull_request&&i.body?.includes(marker(t)));
if(issues.length>1)throw Error('Duplicate task issues');
if(t.issue&&issues[0]?.html_url!==t.issue)throw Error('Stored issue mismatch');
const issue=issues[0]||await g('issues','POST',{title:t.id+' | '+t.name.replace(/^B2B-\d+\s*\|\s*/,''),body:marker(t)+'\nNotion: '+t.url+'\n\n'+body});
if(issue.state!=='open')throw Error('Existing issue is closed; owner must reopen');
const attempt=t.attempts+1;await update(t,{Status:{status:{name:'In progress'}},Repository:rt(cfg.repository),'GitHub Issue':{url:issue.html_url},Attempts:{number:attempt},'Execution Log':rt('Dispatched run '+process.env.GITHUB_RUN_ID)});
output('task',t.id);output('page',t.page);output('attempt',attempt);output('issue',issue.number);output('contract',Buffer.from(body).toString('base64'));
