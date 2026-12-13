import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { request } from "./api";

export default function useOrganization(email = "", fallbackTeam) {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const invite = params.get("inviteToken") || params.get("token");
  const project = params.get("project");
  const team = params.get("recover") || params.get("team") || fallbackTeam;
  const domain = /^[^@\s]+@([^@\s]+\.[^@\s]+)$/.exec(email.trim())?.[1]?.toLowerCase();
  const key = JSON.stringify(invite ? { invite } : project ? { project } : team ? { team } : domain ? { domain } : null);
  const [resolved, setResolved] = useState(null);
  useEffect(() => {
    let active = true;
    const input = JSON.parse(key);
    if (!input) return undefined;
    const timer = setTimeout(() => {
      request("/context", "POST", input)
        .then((value) => { if (active) setResolved({ key, value }); })
        .catch(() => { if (active) setResolved({ key, value: null }); });
    }, input.domain ? 350 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [key]);
  if (!invite && !project && !team && !domain) return null;
  return resolved?.key === key ? resolved.value : undefined;
}
