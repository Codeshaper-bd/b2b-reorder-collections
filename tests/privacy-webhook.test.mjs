import "@shopify/shopify-app-react-router/adapters/node";
import {shopifyApp,ApiVersion,AppDistribution} from "@shopify/shopify-app-react-router/server";
import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {privacyWebhookAction} from "../app/modules/tenant/privacy-webhook.server.ts";
import {parsePrivacyEvent} from "../app/modules/tenant/privacy-event.mjs";

test("official Shopify authentication rejects invalid HMAC before privacy intake", async () => {
  const secret = "synthetic-privacy-webhook-secret";
  const app = shopifyApp({apiKey:"synthetic",apiSecretKey:secret,apiVersion:ApiVersion.October26,
    appUrl:"https://app.example.test",distribution:AppDistribution.AppStore,
    sessionStorage:{loadSession:async()=>undefined},future:{expiringOfflineAccessTokens:true}});
  const shop = "privacy-fixture.myshopify.com";
  const body = JSON.stringify({shop_id:1,shop_domain:shop});
  const record = [];
  const receive = privacyWebhookAction(app.authenticate.webhook,async(topic,domain,payload) => {
    record.push(parsePrivacyEvent(topic,domain,payload));
  });
  function request(signature) {
    return new Request("https://app.example.test/webhooks/privacy",{method:"POST",body,
      headers:{"X-Shopify-Hmac-Sha256":signature,"X-Shopify-Shop-Domain":shop,
        "X-Shopify-Topic":"shop/redact","X-Shopify-Api-Version":"2026-10","X-Shopify-Webhook-Id":"synthetic-1"}});
  }
  await assert.rejects(receive(request(createHmac("sha256","wrong-secret").update(body).digest("base64"))),e=>e.status===401);
  assert.equal(record.length,0);
  const success=await receive(request(createHmac("sha256",secret).update(body).digest("base64")));
  assert.equal(success.status,200);
  assert.equal(record.length,1);
  assert.equal(record[0].topic,"SHOP_REDACT");
});
