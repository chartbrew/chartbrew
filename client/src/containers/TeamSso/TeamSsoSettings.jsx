import React, { useEffect, useState } from "react";
import { useDispatch } from "react-redux";
import { getTeams, saveActiveTeam } from "../../slices/team";
import PropTypes from "prop-types";
import { Button, Checkbox, Input, Label, Link, Tabs, TextArea, TextField } from "@heroui/react";
import { LuCopy } from "react-icons/lu";
import toast from "react-hot-toast";
import { begin, request } from "./api";
import OrganizationLogo from "./OrganizationLogo";

const panelClass = "min-w-0 rounded-3xl border border-divider bg-surface p-4 sm:p-6";

function SetupValue({ label, value }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Select and copy the text.");
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm text-muted">{label}</span>
      <div className="flex items-center gap-2">
        <span className="min-w-0 select-all break-all text-sm">{value}</span>
        <Button isIconOnly size="sm" variant="ghost" aria-label={`Copy ${label}`} onPress={copy}>
          <LuCopy aria-hidden />
        </Button>
      </div>
    </div>
  );
}

SetupValue.propTypes = { label: PropTypes.string.isRequired, value: PropTypes.string.isRequired };

function TeamSsoSettings({ teamId }) {
  const dispatch = useDispatch();
  const base = "/manage/" + teamId;
  const [state, setState] = useState(null);
  const [protocol, setProtocol] = useState("oidc");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    request(base).then((value) => { if (active) setState(value); })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [base]);

  async function change(action, data, method = "POST") {
    setBusy(true);
    setError("");
    try {
      const result = await request(base + "/" + action, method, data);
      if (result?.codes) {
        setCodes(result.codes);
        setSaved(false);
      }
      setState(await request(base));
      if (action === "activate") {
        const teams = await dispatch(getTeams()).unwrap();
        const team = teams.find((entry) => String(entry.id) === String(teamId));
        if (team) dispatch(saveActiveTeam(team));
      }
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function saveDraft(event) {
    event.preventDefault();
    change("draft", { ...Object.fromEntries(new FormData(event.currentTarget)), protocol }, "PUT");
  }

  if (!state) return <p role="status">{error || "Loading sign-in settings…"}</p>;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <section className={panelClass}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Identity provider</h2>
          {state.active && <span className="text-sm text-muted">{state.active.toUpperCase()} is active</span>}
        </div>
        <form className="flex flex-col gap-4" onSubmit={saveDraft}>
          <Tabs selectedKey={protocol} onSelectionChange={setProtocol}>
            <Tabs.ListContainer className="w-fit">
              <Tabs.List aria-label="Connection type">
                {["oidc", "saml"].map((type) => (
                  <Tabs.Tab key={type} id={type} className="px-5">
                    {type.toUpperCase()}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                ))}
              </Tabs.List>
            </Tabs.ListContainer>
            <Tabs.Panel id="oidc" className="flex flex-col gap-4 px-0 pb-0 pt-4">
              <div className="border-b border-divider pb-3">
                <SetupValue label="Redirect URI" value={state.callbackUrl} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField name="issuer" type="url" isRequired className="sm:col-span-2">
                  <Label>Issuer URL</Label>
                  <Input variant="secondary" autoComplete="off" />
                </TextField>
                <TextField name="clientId" isRequired>
                  <Label>Client ID</Label>
                  <Input variant="secondary" autoComplete="off" />
                </TextField>
                <TextField name="secret" type="password" isRequired>
                  <Label>Client secret</Label>
                  <Input variant="secondary" autoComplete="off" />
                </TextField>
              </div>
            </Tabs.Panel>
            <Tabs.Panel id="saml" className="flex flex-col gap-4 px-0 pb-0 pt-4">
              <div className="grid gap-4 border-b border-divider pb-3 sm:grid-cols-2">
                <SetupValue label="Assertion consumer service URL" value={state.callbackUrl} />
                <SetupValue label="Entity ID" value={state.entityId} />
              </div>
              <TextField name="metadata" isRequired>
                <Label>Provider metadata XML</Label>
                <TextArea variant="secondary" rows={5} />
              </TextField>
              <TextField name="attribute">
                <Label>Subject attribute</Label>
                <Input variant="secondary" placeholder="Optional for a persistent NameID" />
              </TextField>
            </Tabs.Panel>
          </Tabs>
          <div>
            <Button type="submit" isDisabled={busy}>Save draft</Button>
          </div>
        </form>
        {state.draft && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-divider pt-4">
            <Button variant="secondary" onPress={() => begin(teamId, true).catch((e) => setError(e.message))}>
              Test {state.draft.toUpperCase()} connection
            </Button>
            {state.tested && <Button onPress={() => change("activate")} isDisabled={busy}>Activate tested connection</Button>}
          </div>
        )}
      </section>

      <div className={panelClass}>
        <section className="flex flex-col gap-4 border-b border-divider pb-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Sign-in branding</h2>
            <Link href="/settings/team/business-profile" className="text-sm">Edit business profile</Link>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 flex-wrap items-center gap-3 break-words">
              <OrganizationLogo brand={state.preview} />
              {state.preview.logo && <span className="font-medium">{state.preview.name}</span>}
            </div>
            <Button variant="secondary" isDisabled={busy} onPress={() => change("publish", { previewVersion: state.previewVersion })}>
              Publish branding
            </Button>
          </div>
        </section>

        <section className="flex flex-col gap-4 pt-6">
          <h2 className="text-lg font-semibold">Sign-in domain</h2>
          <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault();
            change("domain", Object.fromEntries(new FormData(event.currentTarget)));
          }}>
            <TextField name="domain" defaultValue={state.domain || ""} className="w-full sm:max-w-xs">
              <Label>Email domain</Label>
              <Input variant="secondary" placeholder="example.com" />
            </TextField>
            <Button type="submit" variant="secondary" isDisabled={busy}>Save domain</Button>
          </form>
          {state.domain && (
            <div className="flex flex-col items-start gap-3">
              <SetupValue label="DNS TXT record name" value={`_chartbrew-sso.${state.domain}`} />
              <SetupValue label="DNS TXT record value" value={state.challenge} />
              <Button variant="secondary" isDisabled={busy} onPress={() => change("verify-domain")}>
                {state.verified ? "Check domain again" : "Verify domain"}
              </Button>
            </div>
          )}
        </section>
      </div>

      {state.active && (
        <section className={`${panelClass} flex flex-col items-start gap-4`}>
          <h2 className="text-lg font-semibold">Team access</h2>
          <p>Use the team sign-in link before you require SSO. Save your recovery codes so you can restore access if the provider is unavailable.</p>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <Link href={"/login?team=" + teamId}>Team sign-in link</Link>
            <Link href={"/login?recover=" + teamId}>Owner recovery link</Link>
          </div>
          <p className="text-sm">Public shares and API keys use their own access settings.</p>
          <div>
            <Button variant="secondary" isDisabled={busy} onPress={() => change("codes")}>
              {state.hasRecovery ? "Replace recovery codes" : "Create recovery codes"}
            </Button>
          </div>
          {codes.length > 0 && <pre className="max-w-full overflow-x-auto select-all">{codes.join("\n")}</pre>}
          <Checkbox variant="secondary" isSelected={saved} onChange={setSaved}>
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              I saved my recovery codes
            </Checkbox.Content>
          </Checkbox>
          <div>
            <Button isDisabled={busy || !saved || !state.hasRecovery} onPress={() => change("enforcement", { saved, required: !state.required }, "PUT")}>
              {state.required ? "Make SSO optional" : "Require SSO"}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

TeamSsoSettings.propTypes = { teamId: PropTypes.number.isRequired };
export default TeamSsoSettings;
