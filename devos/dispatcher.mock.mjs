import fs from 'node:fs';
const scenario=process.env.DEVOS_TEST_SCENARIO;
const store=process.env.DEVOS_TEST_STATE;
const state=JSON.parse(fs.readFileSync(store));
const cfg={repository:'Codeshaper-bd/b2b-reorder-collections',project:'B2B Reorder & Collections'};
const text=s=>({type:'rich_text',rich_text:s?[{plain_text:s}]:[]});
const page=(id,status,approved,deps,attempts=0)=>({id:id==='B2B-001'?'test-page':'dep-page',url:'https://example.invalid/'+id,last_edited_time:state.edited||'2026-12-04T00:00:00Z',properties:{'Task ID':text(id),Name:{type:'title',title:[{plain_text:id+' test'}]},Project:{select:{name:id==='B2B-001'?cfg.project:'DevOS'}},Status:{status:{name:status}},Approved:{checkbox:approved},Attempts:{number:attempts},Dependencies:text(deps),Priority:{select:{name:'P0'}},Milestone:text('M00'),Repository:text(''), 'GitHub Issue':{url:state.issueUrl||null},'Pull Request':{url:null},'Execution Log':text('')}});
const response=x=>new Response(JSON.stringify(x),{status:200,headers:{'Content-Type':'application/json'}});
globalThis.fetch=async(url,opts={})=>{
 const u=new URL(url),method=opts.method||'GET',p=u.pathname;
 const isNotion=u.hostname==='api.notion.com';
 if(!isNotion&&u.hostname!=='api.github.com')throw Error('Unexpected URL');
 const task=page('B2B-001',state.status,true,'DEV-006',state.attempts);
 const dep=page('DEV-006',scenario==='dependency'?'Blocked':'Done',false,'');
 if(isNotion&&p.includes('/data_sources/'))return response({results:[task,dep],has_more:false});
 if(isNotion&&p==='/v1/pages/test-page'&&method==='GET')return response(task);
 if(isNotion&&p==='/v1/blocks/test-page/children')return response({results:[{type:'paragraph',has_children:false,paragraph:{rich_text:[{plain_text:'Acceptance criteria: synthetic only'}]}}],has_more:false});
 if(isNotion&&p==='/v1/pages/test-page'&&method==='PATCH'){
  const props=JSON.parse(opts.body).properties;state.status=props.Status.status.name;state.attempts=props.Attempts?.number??state.attempts;state.issueUrl=props['GitHub Issue']?.url??state.issueUrl;state.edited=new Date().toISOString();state.writes++;fs.writeFileSync(store,JSON.stringify(state));return response(task);
 }
 if(!isNotion&&p==='/repos/'+cfg.repository)return response({full_name:cfg.repository,default_branch:'main',private:true,allow_auto_merge:false});
 if(p.endsWith('/pulls')&&method==='GET')return response([]);
 if(p.endsWith('/issues')&&method==='GET')return response(state.issues);
 if(p.endsWith('/issues')&&method==='POST'){
  const i={number:99,state:'open',html_url:'https://github.com/'+cfg.repository+'/issues/99',body:JSON.parse(opts.body).body};state.issues.push(i);state.creates++;fs.writeFileSync(store,JSON.stringify(state));return response(i);
 }
 throw Error('Unexpected mock request '+method+' '+p);
};
