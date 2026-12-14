export function parseShopifyStore(value) {
  const address = value.trim().toLowerCase().replace(/^https:\/\//, "");
  const admin = address.match(/^admin\.shopify\.com\/store\/([^/?#]+)(?:[/?#].*)?$/);
  const domain = admin ? `${admin[1]}.myshopify.com` : address.replace(/\/$/, "");
  const match = domain.match(/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.myshopify\.com$/);
  if (!match) return null;

  const handle = match[1];
  const name = handle.replace(/-+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  return {
    domain,
    name: name.slice(0, 24).trim(),
    appsUrl: `https://admin.shopify.com/store/${handle}/settings/apps/development`,
  };
}
