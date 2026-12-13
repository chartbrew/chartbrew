import React, { useEffect, useState } from "react";
import { Spinner } from "@heroui/react";
import { Navigate, Outlet } from "react-router";
import { API_HOST } from "../../config/settings";

export function useShopifyApp(check = true) {
  const [available, setAvailable] = useState();

  useEffect(() => {
    if (!check) return undefined;
    const controller = new AbortController();

    fetch(API_HOST + "/apps/shopify/config", { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((config) => {
        if (!controller.signal.aborted) setAvailable(Boolean(config?.clientId));
      })
      .catch(() => {
        if (!controller.signal.aborted) setAvailable(false);
      });

    return () => controller.abort();
  }, [check]);

  return available;
}

export function ShopifyAppRoute() {
  const available = useShopifyApp();
  if (available === undefined) return <Spinner aria-label="Loading Shopify" />;
  return available ? <Outlet /> : <Navigate to="/integrations" replace />;
}
