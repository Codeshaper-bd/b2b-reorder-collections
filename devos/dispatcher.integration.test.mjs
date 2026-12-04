import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
function harness(scenario,initial={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'devos-test-')),state=path.join(dir,'state.json'),output=path.join(dir,'output');
 fs.writeFileSync(state,JSON.stringify({status:'Ready',attempts:0,issues:[],creates:0,writes:0,...initial}));
 return {run(mode,enabled){fs.writeFileSync(output,'');const r=spawnSync(process.execPath,['--import',path.join(here,'dispatcher.mock.mjs'),path.join(here,'dispatch.mjs'),mode],{env:{PATH:process.env.PATH,NOTION_TOKEN:'synthetic',DEVOS_GITHUB_TOKEN:'synthetic',GITHUB_REPOSITORY:'Codeshaper-bd/b2b-reorder-collections',GITHUB_OUTPUT:output,GITHUB_RUN_ID:'test',DEVOS_ENABLED:enabled,DEVOS_TEST_SCENARIO:scenario,DEVOS_TEST_STATE:state},encoding:'utf8',timeout:10000});assert.equal(r.status,0,r.stderr);return {state:JSON.parse(fs.readFileSync(state)),output:fs.readFileSync(output,'utf8')};},cleanup(){fs.rmSync(dir,{recursive:true,force:true});}};
}
for(const [name,mode,enabled,scenario] of [['dry run no writes','dry-run','true','normal'],['kill switch no writes','live','false','normal'],['dependency blocks writes','live','true','dependency']])test(name,()=>{const h=harness(scenario);try{const r=h.run(mode,enabled);assert.equal(r.state.writes,0);assert.equal(r.state.creates,0);assert.equal(r.output,'task=\n');}finally{h.cleanup();}});
test('dispatch replay does not create duplicate issue',()=>{const h=harness('normal');try{let r=h.run('live','true');assert.equal(r.state.creates,1);assert.equal(r.state.writes,1);assert.match(r.output,/task=B2B-001/);r=h.run('live','true');assert.equal(r.state.creates,1);assert.equal(r.state.writes,1);assert.equal(r.output,'task=\n');}finally{h.cleanup();}});
test('issue created before crash is reused',()=>{const h=harness('normal',{issues:[{number:99,state:'open',html_url:'https://github.com/Codeshaper-bd/b2b-reorder-collections/issues/99',body:'<!-- devos-task:B2B-001 -->'}]});try{const r=h.run('live','true');assert.equal(r.state.creates,0);assert.equal(r.state.writes,1);assert.match(r.output,/issue=99/);}finally{h.cleanup();}});
