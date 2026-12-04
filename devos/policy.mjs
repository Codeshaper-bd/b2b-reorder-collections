export function selectTask(rows,cfg){
 const ids=new Map(); for(const t of rows){if(!t.id||ids.has(t.id))throw Error("Missing or duplicate task ID");ids.set(t.id,t);}
 const scoped=rows.filter(t=>t.project===cfg.project&&(!t.repo||t.repo===cfg.repository));
 if(dispatchPaused(rows,cfg))return null;
 if(scoped.some(t=>["Queued","In progress","PR review"].includes(t.status)))return null;
 return scoped.filter(t=>/^B2B-\d{3}$/.test(t.id)&&t.status==="Ready"&&t.approved===true&&t.attempts<cfg.maxAttempts&&t.deps.every(d=>ids.get(d)?.status==="Done")).sort((a,b)=>a.priority.localeCompare(b.priority)||a.id.localeCompare(b.id))[0]??null;
}

export function dispatchPaused(rows,cfg){
 return rows.some(t=>t.project===cfg.project&&(!t.repo||t.repo===cfg.repository)&&t.status==='Blocked'&&String(t.log||'').startsWith('DEVOS_RUNNER_PAUSE:'));
}

export function reviewGate(pr,reviews,ci){
 const latest=new Map();for(const r of reviews)if(['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(r.state)&&r.user?.login)latest.set(r.user.login,r);
 const list=[...latest.values()];
 return ci==='Passed'&&list.some(r=>r.state==='APPROVED'&&r.commit_id===pr.head.sha&&r.user.login!==pr.user.login&&['OWNER','MEMBER','COLLABORATOR'].includes(r.author_association))&&!list.some(r=>r.state==='CHANGES_REQUESTED');
}
export function ciResult(runs,jobs,head,workflowId,jobName='devos-ci'){
 const matching=runs.filter(r=>r.head_sha===head&&r.workflow_id===workflowId&&r.event==='pull_request').sort((a,b)=>b.run_number-a.run_number);
 if(!matching.length)return 'Pending';
 const run=matching[0];if(run.status!=='completed')return 'Pending';
 if(run.conclusion!=='success')return 'Failed';
 const found=jobs.filter(j=>j.run_id===run.id&&j.name===jobName);
 return found.length===1&&found[0].status==='completed'&&found[0].conclusion==='success'?'Passed':'Failed';
}
