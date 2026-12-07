import type { Config } from "@react-router/dev/config";

export function shopifyDevTunnelOrigin(env: NodeJS.ProcessEnv): string | undefined {
  if (env.NODE_ENV !== "development" || env.CODESPACES !== "true" ||
      env.B2B_DEV_SHOPIFY_TUNNEL !== "1") {
    return undefined;
  }
  const appUrl = env.SHOPIFY_APP_URL || env.HOST || "";
  if (!/^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com\/?$/.test(appUrl)) {
    return undefined;
  }
  return new URL(appUrl).origin;
}

export function devImportActionOrigins(env: NodeJS.ProcessEnv): string[] {
  if (
    env.NODE_ENV !== "development" ||
    env.CODESPACES !== "true" ||
    (env.B2B_DEV_PRODUCT_IMPORT !== "1" && env.B2B_DEV_DIRECTORY_IMPORT !== "1")
  ) {
    return [];
  }

  const tunnelOrigin = shopifyDevTunnelOrigin(env);
  if (tunnelOrigin) {
    return [new URL(tunnelOrigin).host];
  }

  const name = env.CODESPACE_NAME ?? "";
  const domain = env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || domain !== "app.github.dev") {
    return [];
  }

  const host = `${name}-4040.${domain}`;
  const appUrl = env.SHOPIFY_APP_URL || env.HOST;
  if (appUrl !== `https://${host}` && appUrl !== `https://${host}/`) {
    return [];
  }

  // Shopify CLI rewrites the forwarded browser Origin to https://localhost:4040.
  // React Router sees the internal request as HTTP and matches this exact host and port.
  return ["localhost:4040"];
}

export default {
  allowedActionOrigins: devImportActionOrigins(process.env),
} satisfies Config;
