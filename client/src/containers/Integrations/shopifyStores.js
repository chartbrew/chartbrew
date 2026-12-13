import { useEffect, useState } from "react";
import { API_HOST } from "../../config/settings";
import { getAuthToken } from "../../modules/auth";

export async function requestStoreSettings(path, options = {}) {
  const response = await fetch(API_HOST + path, {
    ...options,
    headers: { Authorization: `Bearer ${getAuthToken()}`, ...(options.body && { "Content-Type": "application/json" }) },
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || "Could not load the Shopify settings. Try again.");
  return result;
}

export function useStoreSettings(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    requestStoreSettings(path, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [path, attempt]);
  return { data, setData, error, retry: () => setAttempt((value) => value + 1) };
}
