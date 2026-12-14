import { API_HOST } from "../../config/settings";
import { getAuthToken } from "../../modules/auth";
import { isConnectionPath } from "../../modules/oauthReturn";

export async function request(path, method = "GET", data) {
  const headers = { "Content-Type": "application/json" };
  if (path.startsWith("/manage/") || path.endsWith("/session")) headers.Authorization = "Bearer " + getAuthToken();
  const response = await fetch(API_HOST + "/sso" + path, {
    method, headers, body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (response.status === 204) return null;
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || "Could not complete the request. Try again.");
  return result;
}

export async function begin(teamId, test = false, path = "/") {
  const proof = crypto.randomUUID() + crypto.randomUUID();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(proof));
  const browser = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const endpoint = test ? "/manage/" + teamId + "/test" : "/" + teamId + "/login";
  const { url } = await request(endpoint, "POST", { browser, path });
  sessionStorage.setItem("cbSsoProof", proof);
  sessionStorage.setItem("cbSsoTeam", String(teamId));
  window.location.assign(url);
}

export function dashboardLoginPath(pathname, search) {
  if (isConnectionPath(pathname)) {
    const query = new URLSearchParams({ returnTo: pathname + search });
    return "/login?" + query;
  }
  const project = pathname.match(/^\/(?:dashboard|project)\/(\d+)(?:\/|$)/);
  if (!project) return "/login";
  const query = new URLSearchParams({ project: project[1], returnTo: pathname + search });
  return "/login?" + query;
}

export async function needsDashboardSignIn(pathname, search) {
  const loginPath = dashboardLoginPath(pathname, search);
  if (loginPath === "/login") return false;
  const project = new URL(loginPath, window.location.origin).searchParams.get("project");
  if (!project) return false;
  const org = await request("/context", "POST", { project });
  if (!org?.required) return false;
  return !await hasOrganizationSession(org.teamId);
}

export async function hasOrganizationSession(teamId) {
  try {
    const session = await request("/" + teamId + "/session");
    return session.verified === true;
  } catch {
    return false;
  }
}
