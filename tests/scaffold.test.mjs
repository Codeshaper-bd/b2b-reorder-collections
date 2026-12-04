import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('dashboard authenticates and does not expose mutations',()=>{
 const s=readFileSync('app/routes/app._index.tsx','utf8');
 assert.match(s,/authenticateTenant\(request\)/);
 const auth=readFileSync('app/modules/tenant/auth.server.ts','utf8');
 assert.match(auth,/authenticate\.admin\(request\)/);
 assert.match(auth,/scopedRepository\(db, session\.shop\)/);
 assert.doesNotMatch(s,/export const action|mutation\s|productCreate/);
});
test('official auth uses expiring offline tokens',()=>{
 const s=readFileSync('app/shopify.server.ts','utf8');
 assert.match(s,/expiringOfflineAccessTokens:\s*true/);
 assert.match(s,/ApiVersion\.October26/);
});
