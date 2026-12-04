export function selectTask(rows,cfg){
 const ids=new Map(); for(const t of rows){if(!t.id||ids.has(t.id))throw Error("Missing or duplicate task ID");ids.set(t.id,t);}
 const scoped=rows.filter(t=>t.project===cfg.project&&(!t.repo||t.repo===cfg.repository));
 if(scoped.some(t=>["Queued","In progress","PR review"].includes(t.status)))return null;
 return scoped.filter(t=>/^B2B-\d{3}$/.test(t.id)&&t.status==="Ready"&&t.approved===true&&t.attempts<cfg.maxAttempts&&t.deps.every(d=>ids.get(d)?.status==="Done")).sort((a,b)=>a.priority.localeCompare(b.priority)||a.id.localeCompare(b.id))[0]??null;
}
export function mergeEligible(task,files,checks,reviews,head,enabled){
 return enabled===true&&task.approved===true&&!["M00","M01","M04","M05","M07"].includes(task.milestone)&&files.length>0&&files.every(f=>f.status==="modified"&&/^docs\/[a-zA-Z0-9/_-]+\.md$/.test(f.filename)&&!f.previous_filename)&&checks.some(c=>c.name==="devos-ci")&&checks.every(c=>c.status==="completed"&&c.conclusion==="success")&&reviews.some(r=>r.state==="APPROVED"&&r.commit_id===head&&r.independent===true)&&!reviews.some(r=>r.state==="CHANGES_REQUESTED");
}

export function dispatchPaused(rows,cfg){
 return rows.some(t=>t.project===cfg.project&&(!t.repo||t.repo===cfg.repository)&&t.status==='Blocked'&&String(t.log||'').startsWith('DEVOS_RUNNER_PAUSE:'));
}
export function protectionReady(p){
 const checks=p?.required_status_checks,review=p?.required_pull_request_reviews;
 return checks?.strict===true&&((checks.contexts||[]).includes('devos-ci')||(checks.checks||[]).some(c=>c.context==='devos-ci'))&&review?.required_approving_review_count>=1&&review?.dismiss_stale_reviews===true&&review?.require_last_push_approval===true&&p?.enforce_admins?.enabled===true&&p?.allow_force_pushes?.enabled===false&&p?.allow_deletions?.enabled===false&&p?.required_linear_history?.enabled===true;
}
