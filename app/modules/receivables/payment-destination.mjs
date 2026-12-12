export function customerAccountDestination(account, identity) {
  if (account?.customerAccountsVersion !== "NEW_CUSTOMER_ACCOUNTS" ||
      typeof account.url !== "string" || account.url.length > 512) return null;
  const shopNumber = /^gid:\/\/shopify\/Shop\/(\d+)$/.exec(identity.shopifyShopId)?.[1];
  if (!shopNumber || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(identity.domain)) return null;

  const candidates = [
    `https://${identity.domain}/account`,
    `https://shopify.com/${shopNumber}/account`,
  ];
  return candidates.find(url => account.url === url || account.url === `${url}/`) ?? null;
}
