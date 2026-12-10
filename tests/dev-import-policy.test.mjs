import test from "node:test";
import assert from "node:assert/strict";
import {canUseDevImport} from "../app/modules/sync/dev-import-policy.mjs";

const env={NODE_ENV:"development",CODESPACES:"true",B2B_DEV_PRODUCT_IMPORT:"1",DATABASE_URL:"postgresql://b2b_dev:local_dev_only@postgres:5432/b2b_dev"};
const shop="codeshaper-b2b-dev.myshopify.com";
test("development import is opt-in and limited to one approved store",()=>{
 assert.equal(canUseDevImport(env,shop,"read_companies,read_products"),true);
 for (const overrides of [{NODE_ENV:"production"},{NODE_ENV:undefined},{CODESPACES:undefined},{B2B_DEV_PRODUCT_IMPORT:undefined},{B2B_DEV_PRODUCT_IMPORT:"0"},{DATABASE_URL:undefined},{DATABASE_URL:"postgresql://other@postgres/b2b_dev"},{DATABASE_URL:"postgresql://b2b_dev:local_dev_only@postgres:5432/b2b_test"}]) {
   assert.equal(canUseDevImport({...env,...overrides},shop,"read_products"),false);
 }
 assert.equal(canUseDevImport(env,"foreign.myshopify.com","read_products"),false);
 assert.equal(canUseDevImport(env,shop,"read_orders"),false);
 assert.equal(canUseDevImport(env,shop,"not_read_products"),false);
});

test("directory import requires its own opt-in and read_companies scope", () => {
  const directoryEnv = { ...env, B2B_DEV_PRODUCT_IMPORT: "0", B2B_DEV_DIRECTORY_IMPORT: "1" };
  for (const resource of ["companies", "locations"]) {
    assert.equal(canUseDevImport(directoryEnv, shop, "read_companies", resource), true);
    assert.equal(canUseDevImport(env, shop, "read_companies", resource), false);
    assert.equal(canUseDevImport(directoryEnv, shop, "read_products", resource), false);
    assert.equal(canUseDevImport(directoryEnv, shop, "read_customers", resource), false);
    assert.equal(canUseDevImport({ ...directoryEnv, NODE_ENV: "production" }, shop, "read_companies", resource), false);
    assert.equal(canUseDevImport(directoryEnv, "foreign.myshopify.com", "read_companies", resource), false);
  }
  assert.equal(canUseDevImport(directoryEnv, shop, "read_products"), false);
  assert.equal(canUseDevImport(directoryEnv, shop, "read_products", "variants"), false);
});

test("order import requires an independent opt-in and read_orders", () => {
  assert.equal(canUseDevImport(env, shop, "read_orders", "orders"), false);
  const orderEnv = { ...env, B2B_DEV_ORDER_IMPORT: "1" };
  assert.equal(canUseDevImport(orderEnv, shop, "read_orders", "orders"), true);
  assert.equal(canUseDevImport(orderEnv, shop, "read_products", "orders"), false);
  assert.equal(canUseDevImport(orderEnv, "other.myshopify.com", "read_orders", "orders"), false);
  assert.equal(canUseDevImport({ ...orderEnv, NODE_ENV: "production" }, shop, "read_orders", "orders"), false);
});
