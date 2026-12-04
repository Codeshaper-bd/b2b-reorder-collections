export function selectTask(rows,cfg){
 const ids=new Map(); for(const t of rows){if(!t.id||ids.has(t.id))throw Error("Missing or duplicate task ID");ids.set(t.id,t);}
 const scoped=rows.filter(t=>t.project===cfg.project&&(!t.repo||t.repo===cfg.repository));
 if(scoped.some(t=>["Queued","In progress","PR review"].includes(t.status)))return null;
 return scoped.filter(t=>/^B2B-\d{3}$/.test(t.id)&&t.status==="Ready"&&t.approved===true&&t.attempts<cfg.maxAttempts&&t.deps.every(d=>ids.get(d)?.status==="Done")).sort((a,b)=>a.priority.localeCompare(b.priority)||a.id.localeCompare(b.id))[0]??null;
}
export function mergeEligible(task,files,checks,reviews,head,enabled){
 return enabled===true&&task.approved===true&&!["M00","M01","M04","M05","M07"].includes(task.milestone)&&files.length>0&&files.every(f=>f.status==="modified"&&/^docs\/[a-zA-Z0-9/_-]+\.md$/.test(f.filename)&&!f.previous_filename)&&checks.some(c=>c.name==="devos-ci")&&checks.every(c=>c.status==="completed"&&c.conclusion==="success")&&reviews.some(r=>r.state==="APPROVED"&&r.commit_id===head&&r.independent===true)&&!reviews.some(r=>r.state==="CHANGES_REQUESTED");
}
