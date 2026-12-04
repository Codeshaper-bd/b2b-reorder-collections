import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectTask,mergeEligible} from './policy.mjs';
const cfg={"project":"B2B Reorder & Collections","repository":"Codeshaper-bd/b2b-reorder-collections","maxAttempts":2};
const cases=[["eligible",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],"B2B-001"],["unapproved",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":false,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],null],["backlog",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Backlog","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],null],["dependency missing",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":0,"deps":["DEV-006"],"priority":"P0","milestone":"M03"}],null],["dependency done",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":0,"deps":["DEV-006"],"priority":"P0","milestone":"M03"},{"id":"DEV-006","status":"Done"}],"B2B-001"],["retry cap",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":2,"deps":[],"priority":"P0","milestone":"M03"}],null],["active task",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"},{"id":"B2B-002","project":"B2B Reorder & Collections","repo":"","status":"In progress","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],null],["other repo",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"other/repo","status":"Ready","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],null],["other project",[{"id":"B2B-001","project":"DevOS","repo":"","status":"Ready","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],null]];
for(const [name,rows,expected] of cases)test(name,()=>assert.equal(selectTask(rows,cfg)?.id??null,expected));
const task={"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"},files=[{"filename":"docs/guide.md","status":"modified"}],checks=[{"name":"devos-ci","status":"completed","conclusion":"success"}],reviews=[{"state":"APPROVED","commit_id":"abc","independent":true}];
test('merge safety',()=>{assert.equal(mergeEligible(task,files,checks,reviews,'abc',true),true);assert.equal(mergeEligible(task,files,checks,reviews,'abc',false),false);assert.equal(mergeEligible(task,[{filename:'app/auth.ts',status:'modified'}],checks,reviews,'abc',true),false);assert.equal(mergeEligible(task,files,checks,reviews,'def',true),false);assert.equal(mergeEligible(task,files,[{...checks[0],conclusion:'failure'}],reviews,'abc',true),false);});
test('duplicate IDs fail closed',()=>assert.throws(()=>selectTask([task,task],cfg)));

import {dispatchPaused,protectionReady} from './policy.mjs';
test('global runner pause stops other tasks until operator clears marker',()=>{
 const cfg={project:'B2B Reorder & Collections',repository:'Codeshaper-bd/b2b-reorder-collections'};
 const row={project:cfg.project,status:'Blocked',log:'DEVOS_RUNNER_PAUSE: quota or runner failure'};
 assert.equal(dispatchPaused([row],cfg),true);
 assert.equal(dispatchPaused([{...row,status:'Ready'}],cfg),false);
 assert.equal(dispatchPaused([{...row,project:'DevOS'}],cfg),false);
 assert.equal(dispatchPaused([{...row,log:'Other blocker'}],cfg),false);
});
test('branch protection must enforce checks, independent latest review and no bypass',()=>{
 const p={required_status_checks:{strict:true,contexts:['devos-ci']},required_pull_request_reviews:{required_approving_review_count:1,dismiss_stale_reviews:true,require_last_push_approval:true},enforce_admins:{enabled:true},allow_force_pushes:{enabled:false},allow_deletions:{enabled:false},required_linear_history:{enabled:true}};
 assert.equal(protectionReady(p),true);
 assert.equal(protectionReady(null),false);
 assert.equal(protectionReady({...p,enforce_admins:{enabled:false}}),false);
 assert.equal(protectionReady({...p,required_status_checks:{strict:true,contexts:['other']}}),false);
 assert.equal(protectionReady({...p,required_pull_request_reviews:{...p.required_pull_request_reviews,require_last_push_approval:false}}),false);
});
