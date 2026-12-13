// Only the Shopify app holds the store session. A self-hosted viewer requests its selected report through the parent.
export function readShopifyReport(charts) {
  if (window.parent === window) throw new Error("Open this report in Shopify.");
  if (window.location.pathname !== "/apps/shopify/viewer/instance") {
    return window.parent.readSharedReport(window, charts);
  }
  const parent = new URLSearchParams(window.location.search).get("parent");
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => {
      channel.port1.close();
      reject(new Error("The report took too long to load. Reopen it in Shopify."));
    }, 30000);
    channel.port1.onmessage = ({ data }) => {
      window.clearTimeout(timeout);
      channel.port1.close();
      if (data.error) reject(Object.assign(new Error(data.error), { code: data.code }));
      else resolve(data.data);
    };
    window.parent.postMessage({ type: "chartbrew-report", charts }, parent, [channel.port2]);
  });
}
