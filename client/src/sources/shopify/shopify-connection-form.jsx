import React, { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Button, buttonVariants, Description, FieldError, Input, Label, Link, ListBox, Radio, RadioGroup, Select, TextField } from "@heroui/react";
import { LuExternalLink } from "react-icons/lu";
import { Link as RouterLink } from "react-router";
import { useDispatch, useSelector } from "react-redux";

import { getAuthToken } from "../../modules/auth";
import { getProjects, selectProjects } from "../../slices/project";
import { selectTeam } from "../../slices/team";
import { API_HOST } from "../../config/settings";
import { useShopifyApp } from "./shopify-app";
import { parseShopifyStore } from "./shopify-store";
import ShopifyOrders from "./shopify-orders";

function ShopifyAppSetup({ store, setup, onChange, onEdit, saving }) {
  return (
    <>
      <div className="flex w-full items-center justify-between gap-3 border-b border-divider pb-4">
        <span className="wrap-anywhere text-sm font-medium">{store.domain}</span>
        <Button type="button" size="sm" variant="secondary" onPress={onEdit} isDisabled={saving}>
          Change store
        </Button>
      </div>
      <div className="flex flex-col items-start gap-2">
        <h3 className="font-semibold">Set up your Shopify app</h3>
        <p className="text-sm">
          Chartbrew needs an app to read your orders. Open your store’s app settings and select{" "}
          <strong>Build apps in Dev Dashboard</strong>. Check <strong>Apps</strong> in the organization that owns your store.
        </p>
        <a
          href={store.appsUrl}
          className={buttonVariants({ variant: "secondary" })}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open Shopify app settings
          <LuExternalLink aria-hidden size={16} />
        </a>
      </div>
      <RadioGroup variant="secondary" value={setup} onChange={onChange} isDisabled={saving}>
        <Label>Do you already have an app for this store?</Label>
        <Radio value="new">
          <Radio.Content>
            <Radio.Control>
              <Radio.Indicator />
            </Radio.Control>
            No, help me create one
          </Radio.Content>
        </Radio>
        <Radio value="existing">
          <Radio.Content>
            <Radio.Control>
              <Radio.Indicator />
            </Radio.Control>
            Yes, use an existing app
          </Radio.Content>
        </Radio>
      </RadioGroup>
      {setup && (
        <ol className="w-full list-decimal space-y-2 pl-5 text-sm leading-6 marker:text-muted">
          {setup === "new" ? (
            <>
              <li>
                Select <strong>Create app → Create app manually</strong>.
                Name the app <strong>Chartbrew</strong>. If you cannot create apps, ask the store owner for help.
              </li>
              <li>
                Set <strong>App URL</strong> to{" "}
                <code className="wrap-anywhere">https://shopify.dev/apps/default-app-home</code>.
                Clear <strong>Embed app in Shopify admin</strong> and leave the redirect URLs empty.
              </li>
              <li>
                Under <strong>API access → Scopes</strong>, add <code>read_orders</code>.
                Create the app and select <strong>Release</strong> if prompted.
              </li>
              <li>
                Select <strong>Install app</strong>, choose your store and confirm <strong>Install</strong>.
              </li>
            </>
          ) : (
            <>
              <li>
                Open the app and check <strong>Installs</strong>. If your store is missing,
                select <strong>Install app</strong> and choose your store.
              </li>
              <li>
                Under <strong>Versions</strong>, check that the active version has <code>read_orders</code>
                {" "}in <strong>Scopes</strong>. If you add this scope, release the version and approve the change in Shopify admin.
              </li>
            </>
          )}
          <li>
            In the app, open <strong>Settings → Credentials</strong>. Copy the client ID and
            client secret into the fields below.
          </li>
        </ol>
      )}
    </>
  );
}

ShopifyAppSetup.propTypes = {
  store: PropTypes.object.isRequired,
  onEdit: PropTypes.func.isRequired,
  saving: PropTypes.bool.isRequired,
  setup: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
};

function ShopifyConnectionForm({ editConnection, onComplete, hostedOnly = false }) {
  const dispatch = useDispatch();
  const team = useSelector(selectTeam);
  const projects = useSelector(selectProjects);
  const [projectId, setProjectId] = useState("");
  const [store, setStore] = useState(null);
  const [name, setName] = useState(editConnection?.name ?? null);
  const [host, setHost] = useState(editConnection?.host || "");
  const [username, setUsername] = useState(editConnection?.username || "");
  const [savedClientId, setSavedClientId] = useState(editConnection?.username);
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [setup, setSetup] = useState("");
  const [invalidDomain, setInvalidDomain] = useState(false);

  const hosted = editConnection?.authentication?.type === "shopify_installation";
  const appAvailable = useShopifyApp(hosted);
  const showSetup = !editConnection && !hostedOnly;
  const connectionName = name ?? store?.name ?? "Shopify";
  const needsSecret = !savedClientId || username.trim() !== savedClientId;
  const available = (projects || []).filter((item) => !item.ghost && item.team_id === team?.id);

  useEffect(() => {
    if (hostedOnly && team?.id) dispatch(getProjects({ team_id: team.id }));
  }, [hostedOnly, team?.id, dispatch]);

  async function connectInShopify(domain) {
    const response = await fetch(`${API_HOST}/team/${team.id}/shopify/intent`, {
      method: "POST",
      headers: { Authorization: `Bearer ${getAuthToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ domain, projectId: Number(projectId) }),
    });
    const result = await response.json();
    if (!response.ok) {
      setError(result.error || "Check your dashboard access and try again.");
      return;
    }

    window.localStorage.setItem("shopifyIntent", JSON.stringify({
      code: result.code, domain, teamId: team.id, projectId, expiresAt: result.expiresAt,
    }));
    window.location.assign(result.url);
  }

  async function save(event) {
    event.preventDefault();
    if (saving) return;
    setError("");
    const selectedStore = store || parseShopifyStore(host);
    if (!selectedStore) {
      setInvalidDomain(true);
      return;
    }

    if (showSetup && !store) {
      setStore(selectedStore);
      setHost(selectedStore.domain);
      return;
    }

    if (showSetup && !setup) return;
    const { domain } = selectedStore;
    setSaving(true);
    try {
      if (hostedOnly) {
        await connectInShopify(domain);
        return;
      }

      const result = await onComplete({
        id: editConnection?.id,
        type: "api",
        subType: "shopify",
        name: connectionName.trim() || "Shopify",
        host: domain,
        ...(!hosted && { username: username.trim() }),
        ...(password.trim() && { password: password.trim() }),
      });
      if (!result) throw new Error();
      setPassword("");
      setSavedClientId(username.trim());
      setUsername(username.trim());
    } catch {
      setError(hosted || hostedOnly
        ? "Could not save the Shopify connection. Try again."
        : "Check the store domain, app credentials and permission to read orders. Then try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={hostedOnly ? undefined : "rounded-3xl border border-divider bg-surface"}>
      <form onSubmit={save} className={`flex max-w-xl flex-col items-start gap-4 ${hostedOnly ? "" : "p-4 sm:p-6"}`}>
        <h2 className="text-xl font-semibold">
          {editConnection ? "Edit Shopify connection" : "Connect to Shopify"}
        </h2>
        {!store && (
          <TextField
            fullWidth
            isRequired
            isReadOnly={Boolean(editConnection)}
            isInvalid={invalidDomain}
            value={host}
            onChange={(value) => {
              setHost(value);
              setInvalidDomain(false);
            }}
          >
            <Label>{showSetup ? "Shopify store URL" : "Store domain"}</Label>
            <Input placeholder="my-store.myshopify.com" variant="secondary" autoCapitalize="none" autoCorrect="off" />
            {!editConnection && (
              <Description>Paste your Shopify admin URL or the myshopify.com domain from Settings → Domains.</Description>
            )}
            <FieldError>Enter your Shopify admin URL or a domain such as my-store.myshopify.com.</FieldError>
          </TextField>
        )}
        {showSetup && !store && (
          <Button type="submit">Continue</Button>
        )}
        {store && (
          <ShopifyAppSetup
            store={store}
            setup={setup}
            onChange={setSetup}
            saving={saving}
            onEdit={() => {
              setStore(null);
              setError("");
            }}
          />
        )}
        {(!showSetup || (store && setup)) && (
          <>
            {showSetup && (
              <h3 className="w-full border-t border-divider pt-4 font-semibold">Connect your store</h3>
            )}
            {!hostedOnly && (
              <TextField fullWidth isRequired value={connectionName} onChange={setName}>
                <Label>Connection name</Label>
                <Input maxLength={24} variant="secondary" />
              </TextField>
            )}
            {hostedOnly && (
              <Select value={projectId || null} onChange={setProjectId} placeholder="Choose a dashboard" variant="secondary" fullWidth isRequired>
                <Label>Dashboard to show in Shopify</Label>
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {available.map((item) => (
                      <ListBox.Item id={String(item.id)} key={item.id} textValue={item.name}>
                        {item.name}
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
                <Description>
                  {available.length
                    ? "The store owner chooses who can see this report in Shopify."
                    : "Select a team with a dashboard or create a dashboard first."}
                </Description>
              </Select>
            )}
            {!hostedOnly && !hosted && (
              <>
                <TextField fullWidth isRequired value={username} onChange={setUsername}>
                  <Label>App client ID</Label>
                  <Input variant="secondary" autoCapitalize="none" autoComplete="off" />
                  {editConnection && (
                    <Description>
                      Find the client ID and secret in the{" "}
                      <Link href="https://dev.shopify.com/dashboard" target="_blank" rel="noopener noreferrer" className="text-sm">
                        Shopify Dev Dashboard
                      </Link>
                      {" "}under Apps → your app → Settings → Credentials.
                    </Description>
                  )}
                </TextField>
                <TextField fullWidth isRequired={needsSecret} type="password" value={password} onChange={setPassword}>
                  <Label>App client secret</Label>
                  <Input variant="secondary" autoComplete="new-password" placeholder={needsSecret ? undefined : "Keep saved secret"} />
                </TextField>
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-4">
              <Button
                type="submit"
                isPending={saving}
                isDisabled={hostedOnly && !available.some((item) => String(item.id) === projectId)}
              >
                {hostedOnly ? "Connect in Shopify" : "Save connection"}
              </Button>
              {hosted && appAvailable && (
                <RouterLink to={`/integrations/shopify/${editConnection.id}`}>
                  Store integration settings
                </RouterLink>
              )}
              {editConnection && (
                <RouterLink to={`/datasets/new?connection_id=${editConnection.id}`}>
                  Explore orders
                </RouterLink>
              )}
            </div>
          </>
        )}
      </form>
      {editConnection && (
        <ShopifyOrders connectionId={editConnection.id} limit={3} />
      )}
    </section>
  );
}

ShopifyConnectionForm.propTypes = {
  editConnection: PropTypes.object,
  onComplete: PropTypes.func,
  hostedOnly: PropTypes.bool,
};

export default ShopifyConnectionForm;
