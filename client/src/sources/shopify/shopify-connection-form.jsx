import React, { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Button, Description, FieldError, Input, Label, Link, ListBox, Select, Spinner, TextField } from "@heroui/react";
import { Link as RouterLink } from "react-router";
import { useDispatch, useSelector } from "react-redux";

import { getAuthToken } from "../../modules/auth";
import { getProjects, selectProjects } from "../../slices/project";
import { selectTeam } from "../../slices/team";
import { API_HOST } from "../../config/settings";
import { useShopifyApp } from "./shopify-app";
import ShopifyOrders from "./shopify-orders";

function ShopifyConnectionForm({ editConnection, onComplete, hostedOnly = false }) {
  const dispatch = useDispatch();
  const team = useSelector(selectTeam);
  const projects = useSelector(selectProjects);
  const [projectId, setProjectId] = useState("");
  const [name, setName] = useState(editConnection?.name || "Shopify");
  const [host, setHost] = useState(editConnection?.host || "");
  const [username, setUsername] = useState(editConnection?.username || "");
  const [savedClientId, setSavedClientId] = useState(editConnection?.username);
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [ownApp, setOwnApp] = useState(false);
  const [invalidDomain, setInvalidDomain] = useState(false);

  const hosted = editConnection?.authentication?.type === "shopify_installation";
  const appAvailable = useShopifyApp(!hostedOnly && (!editConnection || hosted));
  const managedSetup = hostedOnly || (!editConnection && appAvailable && !ownApp);
  const needsSecret = !savedClientId || username.trim() !== savedClientId;
  const available = (projects || []).filter((item) => !item.ghost && item.team_id === team?.id);

  useEffect(() => {
    if (managedSetup && team?.id) dispatch(getProjects({ team_id: team.id }));
  }, [managedSetup, team?.id, dispatch]);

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
    const domain = host.trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/$/, "");
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(domain)) {
      setInvalidDomain(true);
      return;
    }

    setSaving(true);
    try {
      if (managedSetup) {
        await connectInShopify(domain);
        return;
      }

      const result = await onComplete({
        id: editConnection?.id,
        type: "api",
        subType: "shopify",
        name: name.trim() || "Shopify",
        host: domain,
        ...(!hosted && { username: username.trim() }),
        ...(password.trim() && { password: password.trim() }),
      });
      if (!result) throw new Error();
      setPassword("");
      setSavedClientId(username.trim());
      setUsername(username.trim());
    } catch {
      setError(hosted || managedSetup
        ? "Could not save the Shopify connection. Try again."
        : "Check the store domain, app credentials and permission to read orders. Then try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!editConnection && !hostedOnly && appAvailable === undefined) {
    return <Spinner aria-label="Loading Shopify" />;
  }

  return (
    <section className={hostedOnly ? undefined : "rounded-3xl border border-divider bg-surface"}>
      <form onSubmit={save} className={`flex max-w-xl flex-col items-start gap-4 ${hostedOnly ? "" : "p-4 sm:p-6"}`}>
        <h2 className="text-xl font-semibold">
          {editConnection ? "Edit Shopify connection" : "Connect to Shopify"}
        </h2>
        {!managedSetup && !hosted && (
          <p className="text-sm text-muted">
            Install an app with order access (<code>read_orders</code>) in the same Shopify organization as your store. Find its credentials in the{" "}
            <Link href="https://dev.shopify.com/dashboard" target="_blank" rel="noopener noreferrer" className="text-sm">
              Shopify Dev Dashboard
            </Link>
            {" "}under Settings → Credentials.
          </p>
        )}
        {!managedSetup && (
          <TextField fullWidth isRequired value={name} onChange={setName}>
            <Label>Connection name</Label>
            <Input maxLength={24} variant="secondary" />
          </TextField>
        )}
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
          <Label>Store domain</Label>
          <Input placeholder="my-store.myshopify.com" variant="secondary" autoCapitalize="none" />
          <FieldError>Enter your store domain, such as my-store.myshopify.com.</FieldError>
        </TextField>
        {managedSetup && (
          <Select value={projectId || null} onChange={setProjectId} placeholder="Choose a dashboard" variant="secondary" fullWidth isRequired>
            <Label>Chartbrew dashboard</Label>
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
        {!managedSetup && !hosted && (
          <>
            <TextField fullWidth isRequired value={username} onChange={setUsername}>
              <Label>App client ID</Label>
              <Input variant="secondary" autoCapitalize="none" autoComplete="off" />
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
            isDisabled={managedSetup && !available.some((item) => String(item.id) === projectId)}
          >
            {managedSetup ? "Connect in Shopify" : "Save connection"}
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
          {appAvailable && !editConnection && !hostedOnly && (
            <Button
              variant="ghost"
              isDisabled={saving}
              onPress={() => {
                setOwnApp(!ownApp);
                setError("");
                setPassword("");
              }}
            >
              {ownApp ? "Connect in Shopify instead" : "Use my own app"}
            </Button>
          )}
        </div>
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
