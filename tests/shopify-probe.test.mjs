import test from 'node:test';
import assert from 'node:assert/strict';
import { probeInstallation } from '../app/modules/tenant/shopify-probe.server.ts';
test('probe uses exact credential, rejects redirects and validates identity',async()=>{
 const shop='probe.myshopify.com';
 const result=await probeInstallation(shop,'synthetic',async(url,opts)=>{
  assert.equal(url,'https://probe.myshopify.com/admin/api/2026-10/graphql.json');
  assert.equal(opts.redirect,'error');assert.equal(opts.headers['X-Shopify-Access-Token'],'synthetic');
  return Response.json({data:{shop:{id:'gid://shopify/Shop/1',myshopifyDomain:shop},currentAppInstallation:{id:'gid://shopify/AppInstallation/1'}}});
 });
 assert.equal(result.kind,'active');
 assert.equal((await probeInstallation(shop,'synthetic',async()=>new Response(null,{status:401}))).kind,'unauthorized');
 assert.equal((await probeInstallation(shop,'synthetic',async()=>new Response(null,{status:429}))).kind,'indeterminate');
 assert.equal((await probeInstallation('evil.invalid','synthetic',async()=>{throw Error('must not call')})).kind,'indeterminate');
});
