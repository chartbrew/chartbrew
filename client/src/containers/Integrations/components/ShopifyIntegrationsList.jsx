import React from "react";
import { Button, Spinner } from "@heroui/react";
import { LuChevronRight, LuPlus, LuStore } from "react-icons/lu";
import { Link, useNavigate } from "react-router";
import { getSourceLogo, getSourcePlugin } from "../../../sources";
import { useStoreSettings } from "../shopifyStores";

export default function ShopifyIntegrationsList({ teamId }) {
  const navigate = useNavigate();
  const { data, error, retry } = useStoreSettings(`/team/${teamId}/shopify/stores`);

  if (data && !data.configured) return null;

  return (
    <section aria-labelledby="shopify-stores">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 id="shopify-stores" className="flex items-center gap-2 text-lg font-semibold">
            <img alt="" className="size-6" src={getSourceLogo(getSourcePlugin("shopify"))} />
            Shopify
          </h2>
          <p className="text-sm text-muted">Choose which Chartbrew reports each store can show in Shopify.</p>
        </div>
        {data?.configured && (
          <Button size="sm" onPress={() => navigate("/integrations/shopify/connect")}>
            <LuPlus />
            Connect store
          </Button>
        )}
      </div>
      {error && (
        <div role="alert" className="mt-4 flex items-center gap-3">
          {error}
          <Button size="sm" variant="secondary" onPress={retry}>Try again</Button>
        </div>
      )}
      {!error && !data && <Spinner className="mt-4" aria-label="Loading stores" />}
      {data?.stores.length > 0 && (
        <ul aria-label="Shopify stores" className="mt-4 grid gap-2">
          {data.stores.map((store) => (
            <li key={store.connectionId}>
              <Link
                to={`/integrations/shopify/${store.connectionId}`}
                className="group flex items-center gap-3 rounded-2xl bg-surface-secondary p-3 text-foreground transition-colors hover:bg-surface-tertiary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:px-4"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface">
                  <LuStore aria-hidden size={20} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block wrap-anywhere font-semibold">{store.domain}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-sm text-muted">
                    <span aria-hidden className={`size-1.5 rounded-full ${store.connected ? "bg-success" : "bg-muted"}`} />
                    {store.connected ? "Connected" : "Disconnected"}
                  </span>
                </span>
                <LuChevronRight aria-hidden size={18} className="shrink-0 text-muted group-hover:text-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data?.stores.length === 0 && (
        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-surface-secondary p-4 text-muted">
          <LuStore aria-hidden size={20} className="shrink-0" />
          <p className="text-sm">
            No stores connected to this team.
          </p>
        </div>
      )}
    </section>
  );
}
