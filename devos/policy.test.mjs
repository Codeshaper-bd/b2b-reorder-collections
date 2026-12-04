import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectTask,reviewGate,ciResult} from './policy.mjs';
const cfg={"project":"B2B Reorder & Collections","repository":"Codeshaper-bd/b2b-reorder-collections","maxAttempts":2};
const cases=[["eligible",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],"B2B-001"],["unapproved",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":false,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],null],["backlog",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Backlog","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],null],["dependency missing",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":0,"deps":["DEV-006"],"priority":"P0","milestone":"M03"}],null],["dependency done",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":0,"deps":["DEV-006"],"priority":"P0","milestone":"M03"},{"id":"DEV-006","status":"Done"}],"B2B-001"],["retry cap",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":2,"deps":[],"priority":"P0","milestone":"M03"}],null],["active task",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"},{"id":"B2B-002","project":"B2B Reorder & Collections","repo":"","status":"In progress","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],null],["other repo",[{"id":"B2B-001","project":"B2B Reorder & Collections","repo":"other/repo","status":"Ready","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],null],["other project",[{"id":"B2B-001","project":"DevOS","repo":"","status":"Ready","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"}],null]];
for(const [name,rows,expected] of cases)test(name,()=>assert.equal(selectTask(rows,cfg)?.id??null,expected));
const task={"id":"B2B-001","project":"B2B Reorder & Collections","repo":"","status":"Ready","approved":true,"attempts":0,"deps":[],"priority":"P0","milestone":"M03"},files=[{"filename":"docs/guide.md","status":"modified"}],checks=[{"name":"devos-ci","status":"completed","conclusion":"success"}],reviews=[{"state":"APPROVED","commit_id":"abc","independent":true}];
test('duplicate IDs fail closed',()=>assert.throws(()=>selectTask([task,task],cfg)));

import {dispatchPaused} from './policy.mjs';
test('global runner pause stops other tasks until operator clears marker',()=>{
 const cfg={project:'B2B Reorder & Collections',repository:'Codeshaper-bd/b2b-reorder-collections'};
 const row={project:cfg.project,status:'Blocked',log:'DEVOS_RUNNER_PAUSE: quota or runner failure'};
 assert.equal(dispatchPaused([row],cfg),true);
 assert.equal(dispatchPaused([{...row,status:'Ready'}],cfg),false);
 assert.equal(dispatchPaused([{...row,project:'DevOS'}],cfg),false);
 assert.equal(dispatchPaused([{...row,log:'Other blocker'}],cfg),false);
});

test('manual review gate rejects self approval, stale SHA and failed CI',()=>{
 const pr={user:{login:'bot'},head:{sha:'abc'}};
 const r={user:{login:'reviewer'},state:'APPROVED',commit_id:'abc',author_association:'MEMBER'};
 assert.equal(reviewGate(pr,[r],'Passed'),true);
 assert.equal(reviewGate(pr,[{...r,user:{login:'bot'}}],'Passed'),false);
 assert.equal(reviewGate(pr,[{...r,commit_id:'old'}],'Passed'),false);
 assert.equal(reviewGate(pr,[r],'Failed'),false);
 assert.equal(reviewGate(pr,[r,{...r,state:'CHANGES_REQUESTED'}],'Passed'),false);
});
test('CI evidence tied to exact workflow, PR event, SHA and latest run',()=>{
 const r={id:1,head_sha:'abc',workflow_id:42,event:'pull_request',run_number:1,status:'completed',conclusion:'success'};
 const j={run_id:1,name:'devos-ci',status:'completed',conclusion:'success'};
 assert.equal(ciResult([r],[j],'abc',42),'Passed');
 assert.equal(ciResult([r],[j],'old',42),'Pending');
 assert.equal(ciResult([r],[j],'abc',43),'Pending');
 assert.equal(ciResult([r],[],'abc',42),'Failed');
 assert.equal(ciResult([r,{...r,id:2,run_number:2,status:'in_progress'}],[j],'abc',42),'Pending');
 assert.equal(ciResult([r],[{...j,conclusion:'failure'}],'abc',42),'Failed');
});
test('global pause actually prevents selection',()=>assert.equal(selectTask([task,{...task,id:'B2B-002',status:'Blocked',log:'DEVOS_RUNNER_PAUSE: quota'}],cfg),null));
