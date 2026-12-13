import React, { useEffect, useState } from "react";
import { Button, Label, Link, ListBox, Select, Spinner } from "@heroui/react";
import { useDispatch, useSelector } from "react-redux";
import { API_HOST } from "../../config/settings";
import { getAuthToken } from "../../modules/auth";
import { getTeams, selectTeams } from "../../slices/team";
import { selectUser } from "../../slices/user";
import OrganizationLogo from "../../containers/TeamSso/OrganizationLogo";

function savedIntent() {
  const domain = new URLSearchParams(window.location.hash.slice(1)).get("shop") || window.sessionStorage.getItem("shopifyDomain");
  try {
    const intent = JSON.parse(window.localStorage.getItem("shopifyIntent"));
    if (intent?.domain === domain && Date.parse(intent.expiresAt) > Date.now()) return intent;
  } catch { /* A connection can also start in Shopify. */ }
  return null;
}

function SetupPage({ shop, title = "Choose a dashboard for Shopify", children }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 bg-surface-secondary px-4 py-8">
      <OrganizationLogo />
      <section className="flex w-full max-w-lg flex-col gap-5 rounded-3xl border border-divider bg-surface p-6 sm:p-8">
        <header className="space-y-2">
          <h1 className="text-xl font-semibold">
            {title}
          </h1>
          <p className="text-sm text-muted">{shop}</p>
        </header>
        {children}
      </section>
    </main>
  );
}

function ShopifyLink() {
  const dispatch = useDispatch();
  const teams = useSelector(selectTeams);
  const user = useSelector(selectUser);
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const [reportTeam] = useState(() => fragment.has("shopifyLink") ? fragment.get("reportTeam") : window.sessionStorage.getItem("shopifyReportTeam"));
  const [shop] = useState(() => fragment.get("shop") || window.sessionStorage.getItem("shopifyDomain"));
  const [intent] = useState(() => reportTeam ? null : savedIntent());
  const [chosenTeam, setChosenTeam] = useState("");
  const [projectId, setProjectId] = useState(String(intent?.projectId || ""));
  const [projects, setProjects] = useState(null);
  const [useExisting, setUseExisting] = useState(Boolean(intent || reportTeam));
  const [loadingTeams, setLoadingTeams] = useState(!teams.length);
  const [saving, setSaving] = useState(false);
  const [selection, setSelection] = useState(null);
  const [error, setError] = useState("");
  const eligible = (Array.isArray(teams) ? teams : []).filter((team) => team.TeamRoles?.some((role) =>
    role.user_id === user.id && ["teamOwner", "teamAdmin"].includes(role.role)));
  const [code] = useState(() => fragment.get("shopifyLink") || window.sessionStorage.getItem("shopifyLink"));
  const teamId = String(reportTeam || intent?.teamId || chosenTeam || (eligible.length === 1 ? eligible[0].id : ""));
  const selected = projects?.find((project) => String(project.id) === projectId);
  const team = eligible.find((item) => String(item.id) === teamId);
  const authorized = Boolean(team);
  const onlyDashboard = projects?.length === 1 ? projects[0] : null;
  const emptyDashboard = onlyDashboard?.public === false && onlyDashboard.Charts?.length === 0 ? onlyDashboard : null;

  useEffect(() => {
    if (!code || !user.id || !loadingTeams) return;
    dispatch(getTeams()).then((result) => {
      if (!Array.isArray(result.payload)) setError("Could not load your teams.");
      setLoadingTeams(false);
    });
  }, [code, dispatch, user.id, loadingTeams]);

  useEffect(() => {
    if (!code || !authorized) return undefined;
    const controller = new AbortController();
    setProjects(null);
    setError("");
    fetch(API_HOST + "/project/team/" + teamId, {
      headers: { Authorization: "Bearer " + getAuthToken() }, signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error();
      const items = await response.json();
      if (controller.signal.aborted) return;
      const dashboards = items.filter((p) => !p.ghost && String(p.team_id) === teamId);
      setProjects(dashboards);
      if (!intent && !reportTeam && dashboards.length === 1) setProjectId(String(dashboards[0].id));
    }).catch(() => {
      if (!controller.signal.aborted) setError("Could not load your dashboards.");
    });
    return () => controller.abort();
  }, [code, authorized, teamId, intent, reportTeam]);

  async function choose(starter) {
    setSaving(true);
    setError("");
    try {
      const action = reportTeam ? "share-report" : "link";
      const destination = starter ? emptyDashboard : selected;
      const response = await fetch(`${API_HOST}/team/${teamId}/shopify/${action}`, {
        method: "POST", headers: { Authorization: "Bearer " + getAuthToken(), "Content-Type": "application/json" },
        body: JSON.stringify({ code, projectId: destination?.id ?? null, intent: intent?.code, starter }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || "Return to Shopify and restart the connection.");
        return;
      }
      setSelection(result);
      window.sessionStorage.removeItem("shopifyReportTeam");
      window.sessionStorage.removeItem("shopifyLink");
      window.sessionStorage.removeItem("shopifyDomain");
      if (intent) window.localStorage.removeItem("shopifyIntent");
      if (!reportTeam) window.location.replace(result.returnUrl);
    } catch {
      setError("Could not save your selection. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  if (selection) {
    return (
      <SetupPage shop={shop} title={reportTeam ? "Dashboard selected" : "Returning to Shopify…"}>
        <p>
          {reportTeam
            ? "Return to Shopify and select Review report to finish sharing."
            : "Return to Shopify to confirm the connection and choose who can see the report."}
        </p>
        {!reportTeam && (
          <Link className="font-semibold" href={selection.returnUrl}>
            Return to Shopify
          </Link>
        )}
      </SetupPage>
    );
  }

  if (!code) {
    return (
      <SetupPage shop={shop}>
        <p role="alert">Open Chartbrew in Shopify and start the connection again.</p>
      </SetupPage>
    );
  }

  if (loadingTeams || !user.id) {
    return (
      <SetupPage shop={shop}>
        <Spinner aria-label="Loading teams" />
      </SetupPage>
    );
  }

  if (error && !projects) {
    return (
      <SetupPage shop={shop}>
        <p role="alert" className="text-danger">{error}</p>
        <Button variant="secondary" onPress={() => window.location.reload()}>
          Try again
        </Button>
      </SetupPage>
    );
  }

  if (!eligible.length || ((intent || reportTeam) && !authorized)) {
    return (
      <SetupPage shop={shop}>
        <p role="alert">Ask a Chartbrew team admin to connect this store.</p>
      </SetupPage>
    );
  }

  const canSwitch = !intent && !reportTeam && projects?.length > 0;
  const ready = authorized && projects && (!useExisting || selected);
  let submitLabel = emptyDashboard ? "Set up Shopify dashboard" : "Create a Shopify dashboard";
  if (useExisting) submitLabel = reportTeam ? "Select report" : "Use this dashboard";

  return (
    <SetupPage shop={shop} title={useExisting ? "Choose a dashboard" : "Set up your store report"}>
      {eligible.length === 1 || intent || reportTeam ? (
        <p className="text-sm">
          Chartbrew team · <strong className="wrap-anywhere">{team.name}</strong>
        </p>
      ) : (
        <Select
          variant="secondary"
          placeholder="Choose a team"
          isDisabled={saving}
          value={teamId || null}
          onChange={(id) => {
            if (String(id) === teamId) return;
            setChosenTeam(String(id));
            setProjectId("");
            setProjects(null);
            setUseExisting(false);
            setError("");
          }}
        >
          <Label>Chartbrew team</Label>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {eligible.map((item) => (
                <ListBox.Item key={item.id} id={String(item.id)} textValue={item.name}>
                  {item.name}
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      )}
      {teamId && !projects && <Spinner aria-label="Loading dashboards" />}
      {projects && !useExisting && (
        <p className="wrap-anywhere text-sm">
          {emptyDashboard
            ? `Add sales, order and shipping charts to “${emptyDashboard.name}”.`
            : "Start with a new private dashboard for sales, orders and shipping."}
        </p>
      )}
      {useExisting && projects?.length > 0 && (
        <Select
          variant="secondary"
          placeholder="Choose a dashboard"
          isDisabled={Boolean(intent || saving)}
          value={projectId || null}
          onChange={setProjectId}
        >
          <Label>Dashboard</Label>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {projects.map((project) => (
                <ListBox.Item key={project.id} id={String(project.id)} textValue={project.name}>
                  {project.name}
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      )}
      {projects?.length === 0 && useExisting && <p>Create a dashboard in the connected team first.</p>}
      <p className="text-sm text-muted">
        {reportTeam
          ? "Staff with access to the Shopify app will be able to view this report."
          : "You’ll return to Shopify to confirm and choose who can see the report."}
      </p>
      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="flex flex-col gap-2">
        <Button className="w-full" variant="primary" isDisabled={!ready || saving} isPending={saving} onPress={() => choose(!useExisting)}>
          {submitLabel}
        </Button>
        {canSwitch && emptyDashboard && (
          <Button className="w-full" variant="ghost" isDisabled={saving} onPress={() => choose(false)}>
            Connect without adding charts
          </Button>
        )}
        {canSwitch && !emptyDashboard && (
          <Button
            className="w-full"
            variant="ghost"
            isDisabled={saving}
            onPress={() => {
              setUseExisting(!useExisting);
              setError("");
            }}
          >
            {useExisting ? "Use the Shopify template" : "Use an existing dashboard"}
          </Button>
        )}
      </div>
    </SetupPage>
  );
}

export default ShopifyLink;
