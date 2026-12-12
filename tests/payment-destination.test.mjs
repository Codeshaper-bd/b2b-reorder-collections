import assert from "node:assert/strict";
import test from "node:test";
import { customerAccountDestination } from "../app/modules/receivables/payment-destination.mjs";

const identity = { shopifyShopId: "gid://shopify/Shop/42", domain: "demo.myshopify.com" };
const account = url => ({ customerAccountsVersion: "NEW_CUSTOMER_ACCOUNTS", url });

test("accepts only the account entry for this verified Shopify shop", () => {
  assert.equal(customerAccountDestination(account("https://shopify.com/42/account/"), identity), "https://shopify.com/42/account");
  assert.equal(customerAccountDestination(account("https://demo.myshopify.com/account"), identity), "https://demo.myshopify.com/account");
  for (const url of [
    "https://shopify.com/43/account", "https://other.myshopify.com/account",
    "https://demo.myshopify.com/account?return_url=https://example.com",
    "https://demo.myshopify.com/account#checkout",
    "https://demo.myshopify.com@example.com/account",
    "http://demo.myshopify.com/account", "https://demo.myshopify.com:444/account",
  ]) assert.equal(customerAccountDestination(account(url), identity), null);
  assert.equal(customerAccountDestination({ ...account("https://shopify.com/42/account"), customerAccountsVersion: "CLASSIC" }, identity), null);
});
