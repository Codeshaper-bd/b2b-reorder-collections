import type { Config } from "@react-router/dev/config";

export function devImportActionOrigins(env: NodeJS.ProcessEnv): string[] {
  if (
    env.NODE_ENV !== "development" ||
    env.CODESPACES !== "true" ||
    (env.B2B_DEV_PRODUCT_IMPORT !== "1" && env.B2B_DEV_DIRECTORY_IMPORT !== "1")
  ) {
    return [];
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
