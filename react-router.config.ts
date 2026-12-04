import type { Config } from "@react-router/dev/config";

export function devImportActionOrigins(env: NodeJS.ProcessEnv): string[] {
  if (
    env.NODE_ENV !== "development" ||
    env.CODESPACES !== "true" ||
    env.B2B_DEV_PRODUCT_IMPORT !== "1"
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

  return [host];
}

export default {
  allowedActionOrigins: devImportActionOrigins(process.env),
} satisfies Config;
