// Development-only capability. Never derive the allowed shop or DB from request data.
export const DEV_IMPORT_KEY = "dev-product-import-v1";
export function canUseDevImport(env, domain, scope, resource = "products") {
  const directory = resource === "companies" || resource === "locations";
  const orders = resource === "orders";
  return env.NODE_ENV === "development" &&
    env.CODESPACES === "true" &&
    (orders ? env.B2B_DEV_ORDER_IMPORT : directory ? env.B2B_DEV_DIRECTORY_IMPORT : env.B2B_DEV_PRODUCT_IMPORT) === "1" &&
    env.DATABASE_URL === "postgresql://b2b_dev:local_dev_only@postgres:5432/b2b_dev" &&
    domain === "codeshaper-b2b-dev.myshopify.com" &&
    typeof scope === "string" && scope.split(",").map(s=>s.trim()).includes(orders ? "read_orders" : directory ? "read_companies" : "read_products");
}
