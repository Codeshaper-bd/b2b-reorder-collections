import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
test('fresh synthetic database preserves tenant boundaries and decimal values', async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.pathname, '/b2b_test');
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname));
  const db = new PrismaClient();
  try {
    await db.$transaction(async tx => {
      await tx.shop.create({data:{id:'test-a',domain:'a.invalid'}});
      await tx.shop.create({data:{id:'test-b',domain:'b.invalid'}});
      await tx.company.create({data:{shopId:'test-a',id:'company',name:'Synthetic'}});
      await tx.companyLocation.create({data:{shopId:'test-a',id:'loc',companyId:'company',name:'Synthetic'}});
      const order = await tx.order.create({data:{shopId:'test-a',id:'order',locationId:'loc',name:'test',orderedAt:new Date(),financialStatus:'PENDING',currency:'USD',total:'123.4567',outstanding:'0.1001'}});
      assert.equal(order.outstanding.toFixed(4),'0.1001');
      assert.equal(order.currency,'USD');
      assert.equal(await tx.order.findUnique({where:{shopId_id:{shopId:'test-b',id:'order'}}}),null);
      await assert.rejects(tx.companyLocation.create({data:{shopId:'test-b',id:'bad',companyId:'company',name:'Invalid'}}),{code:'P2003'});
      throw new Error('ROLLBACK_SYNTHETIC');
    }).catch(e=>{if(e.message!=='ROLLBACK_SYNTHETIC')throw e});
  } finally {await db.$disconnect()}
});
