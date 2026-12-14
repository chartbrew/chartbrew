import React, { useEffect, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Button, Surface } from "@heroui/react";
import { useNavigate } from "react-router";
import { LuArrowRight } from "react-icons/lu";
import { VscMcp } from "react-icons/vsc";

import WebhookIntegrationsList from "./components/WebhookIntegrationsList";
import {
  getTeamIntegrations,
} from "../../slices/integration";
import { selectTeam } from "../../slices/team";
import { selectUser } from "../../slices/user";
import ShopifyIntegrationsList from "./components/ShopifyIntegrationsList";
import { getSourcePlugin } from "../../sources";
import { canCreateSourceConnections } from "../../sources/sourceAvailability";
import { useShopifyApp } from "../../sources/shopify/shopify-app";
import SlackIntegrationsList from "./components/SlackIntegrationsList";

const panelClassName = "min-w-0 rounded-3xl border border-divider p-4 sm:p-5";

function Integrations() {
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const team = useSelector(selectTeam);
  const user = useSelector(selectUser);
  const shopifyAvailable = useShopifyApp(canCreateSourceConnections(getSourcePlugin("shopify")));
  const initRef = useRef(false);

  useEffect(() => {
    if (team?.id && !initRef.current) {
      dispatch(getTeamIntegrations({ team_id: team?.id }));
      initRef.current = true;
    }
  }, [team]);

  if (!team?.TeamRoles?.some((role) => role.user_id === user.id && ["teamOwner", "teamAdmin"].includes(role.role))) {
    return <p>Only team owners and admins can manage integrations.</p>;
  }

  return (
    <div className="flex flex-col">
      <div className="flex flex-row items-center">
        <div className="flex flex-col gap-1">
          <div className="text-2xl font-semibold font-tight">
            Integrations
          </div>
          <div className="text-sm text-foreground-500">
            {"Create and manage your integrations with external services"}
          </div>
        </div>
      </div>

      <div className="h-4" />

      <div className="flex flex-col gap-4">
        <Surface className={`${panelClassName} flex flex-wrap items-center justify-between gap-4`}>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <VscMcp aria-hidden size={24} />
              Connect your AI app with MCP
            </h2>
            <p className="max-w-2xl text-sm text-muted">
              Use Chartbrew data in Codex, Claude, and other AI apps. Find setup guides and
              manage connected clients in MCP settings.
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            onPress={() => navigate("/settings/mcp")}
          >
            Open MCP settings
            <LuArrowRight aria-hidden />
          </Button>
        </Surface>

        <Surface className={panelClassName}>
          <WebhookIntegrationsList teamId={team.id} />
        </Surface>

        <Surface className={panelClassName}>
          <SlackIntegrationsList teamId={team.id} />
        </Surface>

        {shopifyAvailable && (
          <Surface className={panelClassName}>
            <ShopifyIntegrationsList key={team.id} teamId={team.id} />
          </Surface>
        )}
      </div>
    </div>
  );
}

export default Integrations;
