import assert from "node:assert/strict";
import test from "node:test";
import { devImportActionOrigins } from "../react-router.config.ts";

const host = "synthetic-codespace-4040.app.github.dev";
const env = {
  NODE_ENV: "development",
  CODESPACES: "true",
  B2B_DEV_PRODUCT_IMPORT: "1",
  CODESPACE_NAME: "synthetic-codespace",
  GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: "app.github.dev",
  SHOPIFY_APP_URL: `https://${host}`,
};

test("only the Shopify proxy origin is accepted for the current opt-in Codespace", () => {
  assert.deepEqual(devImportActionOrigins(env), ["localhost:4040"]);
  assert.deepEqual(devImportActionOrigins({
    ...env, SHOPIFY_APP_URL: undefined, HOST: `https://${host}/`,
  }), ["localhost:4040"]);

  assert.deepEqual(devImportActionOrigins({
    ...env, B2B_DEV_PRODUCT_IMPORT: "0", B2B_DEV_DIRECTORY_IMPORT: "1",
  }), ["localhost:4040"]);

  for (const override of [
    { NODE_ENV: "production" },
    { CODESPACES: undefined },
    { B2B_DEV_PRODUCT_IMPORT: "0" },
    { CODESPACE_NAME: "*" },
    { CODESPACE_NAME: "foreign-codespace" },
    { GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: "example.com" },
    { SHOPIFY_APP_URL: `http://${host}` },
    { SHOPIFY_APP_URL: `https://${host}:444` },
    { SHOPIFY_APP_URL: `https://${host}/other` },
    { SHOPIFY_APP_URL: `https://${host}.example.com` },
    { SHOPIFY_APP_URL: undefined },
  ]) {
    assert.deepEqual(devImportActionOrigins({ ...env, ...override }), [], JSON.stringify(override));
  }
});

test("the opt-in tunnel accepts only its configured HTTPS hostname", () => {
  const tunnel = {
    ...env,
    B2B_DEV_SHOPIFY_TUNNEL: "1",
    SHOPIFY_APP_URL: "https://synthetic-preview.trycloudflare.com/",
  };
  assert.deepEqual(devImportActionOrigins(tunnel), ["synthetic-preview.trycloudflare.com"]);
  for (const override of [
    { NODE_ENV: "production" },
    { CODESPACES: undefined },
    { B2B_DEV_PRODUCT_IMPORT: "0" },
    { B2B_DEV_SHOPIFY_TUNNEL: "0" },
    { SHOPIFY_APP_URL: "http://synthetic-preview.trycloudflare.com" },
    { SHOPIFY_APP_URL: "https://synthetic-preview.trycloudflare.com:8443" },
    { SHOPIFY_APP_URL: "https://synthetic-preview.trycloudflare.com.example.com" },
  ]) {
    assert.deepEqual(devImportActionOrigins({ ...tunnel, ...override }), []);
  }
});
