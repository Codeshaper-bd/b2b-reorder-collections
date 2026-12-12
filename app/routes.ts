import { type RouteConfig, route, index } from "@react-router/dev/routes";

export default [
  index("routes/_index/route.tsx"),
  route("auth/login", "routes/auth.login/route.tsx"),
  route("auth/*", "routes/auth.$.tsx"),
  route("app", "routes/app.tsx", [
    index("routes/app._index.tsx"),
    route("products", "routes/app.products.tsx"),
    route("accounts", "routes/app.accounts.tsx"),
    route("variants", "routes/app.variants.tsx"),
    route("companies", "routes/app.companies.tsx"),
    route("order-sync", "routes/app.order-sync.tsx"),
    route("orders", "routes/app.orders.tsx"),
    route("reorder-cadence", "routes/app.reorder-cadence.tsx"),
  ]),
  route("reminders/:purpose", "routes/reminders.$purpose.tsx"),
  route("webhooks/app/uninstalled", "routes/webhooks.app.uninstalled.tsx"),
  route("webhooks/app/scopes_update", "routes/webhooks.app.scopes_update.tsx"),
] satisfies RouteConfig;
