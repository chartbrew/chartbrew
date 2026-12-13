const request = require("../../modules/safeRequest");

function billingUnavailable() {
  const message = "Chartbrew could not verify the Shopify app plan. Try again or contact support.";
  return Object.assign(new Error(message), { status: 503, publicMessage: message });
}

async function partnerSubscription({ appId, shopId }, send = request) {
  const partner = process.env.CB_SHOPIFY_PARTNER_ID;
  const app = process.env.CB_SHOPIFY_PARTNER_APP_ID;
  const token = process.env.CB_SHOPIFY_PARTNER_TOKEN;
  if (!/^\d+$/.test(partner || "") || !/^\d+$/.test(app || "") || !token || appId !== process.env.CB_SHOPIFY_CLIENT_ID) {
    throw billingUnavailable();
  }
  const result = await send({
    url: `https://partners.shopify.com/${partner}/api/2026-10/graphql.json`,
    method: "POST", json: true, followRedirect: false, timeout: 10000,
    headers: { "X-Shopify-Access-Token": token },
    body: {
      query: `query StoreSubscription($appId: ID!, $shopId: ID!) {
        activeSubscription(appId: $appId, shopId: $shopId) {
          app { apiKey } shop { id } trialEndsAt currentBillingCycle { endTime } cancelAtEndOfCycle
        }
      }`,
      variables: { appId: `gid://shopify/App/${app}`, shopId },
    },
  }).catch(() => { throw billingUnavailable(); });
  if (result?.errors?.length || !Object.hasOwn(result?.data || {}, "activeSubscription")) throw billingUnavailable();
  const contract = result.data.activeSubscription;
  if (contract && (contract.app?.apiKey !== appId || contract.shop?.id !== shopId)) throw billingUnavailable();
  return contract;
}

let subscriptionReader = partnerSubscription;

function configureShopifyBilling(readSubscription) {
  if (typeof readSubscription !== "function") throw new TypeError("Supply a Shopify Partner subscription reader.");
  subscriptionReader = readSubscription;
}

async function accessForShop(staff, subscriptionFor = subscriptionReader, now = new Date()) {
  if (staff.development === true) return { allowed: true, state: "development" };
  const subscription = await subscriptionFor({ appId: staff.appId, shopId: staff.shopId });
  if (!subscription) return { allowed: false, state: "no_subscription" };
  const end = Date.parse(subscription.currentBillingCycle?.endTime);
  const trial = Date.parse(subscription.trialEndsAt);
  if (trial > now.getTime()) return { allowed: true, state: "trial", until: subscription.trialEndsAt };
  if (!(end > now.getTime())) return { allowed: false, state: "expired" };
  return { allowed: true, state: subscription.cancelAtEndOfCycle ? "ending" : "active", until: subscription.currentBillingCycle.endTime };
}

async function assertShopAccess(staff) {
  const access = await accessForShop(staff);
  if (!access.allowed) {
    const message = "Store reporting needs an active Shopify app plan. Contact Chartbrew support.";
    throw Object.assign(new Error(message), { status: 402, publicMessage: message });
  }
}

module.exports = { accessForShop, assertShopAccess, configureShopifyBilling, partnerSubscription };
