export function isConnectionPath(pathname) {
  return /^\/(?:connections\/[1-9]\d*(?:\/templates)?|integrations\/shopify\/[1-9]\d*)$/.test(pathname);
}

export function linkedTeamId({ pathname, search }) {
  if (!isConnectionPath(pathname) && !/^\/dashboard\/[1-9]\d*$/.test(pathname)) return null;
  const team = new URLSearchParams(search).get("team");
  return /^[1-9]\d*$/.test(team || "") ? team : null;
}

export function oauthReturnPath(search) {
  if (new URLSearchParams(search).get("shopifyLink") === "1") return "/integrations/shopify/link";
  const dashboard = new URLSearchParams(search).get("returnTo");
  if (/^\/integrations\/shopify\/[1-9]\d*(?:\?team=[1-9]\d*)?$/.test(dashboard || "")) return dashboard;
  if (/^\/connections\/[1-9]\d*(?:\/templates)?(?:\?[^#]*)?$/.test(dashboard || "")) return dashboard;
  if (/^\/(?:dashboard|project)\/\d+(?:[/?#]|$)/.test(dashboard || "")) return dashboard;
  const slackLink = new URLSearchParams(search).get("slackLink");
  if (/^[a-f0-9]{64}$/.test(slackLink || "")) return `/integrations/slack/account?token=${slackLink}`;
  const preview = new URLSearchParams(search).get("preview");
  if (/^[1-9]\d*$/.test(preview || "")) return `/previews/${preview}`;
  const id = new URLSearchParams(search).get("oauthRequest");
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id || "")
    ? `/oauth/consent?request=${id}`
    : "/";
}
