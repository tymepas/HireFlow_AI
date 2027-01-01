"use client";

import { endpoints, type HealthResponse } from "@hireflow/shared";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { API_URL, apiRequest } from "@/lib/api-client";
import { cn } from "@/lib/utils";

type Status = { state: "checking" } | { state: "offline" } | { state: "online"; health: HealthResponse };

/** Development check that the browser can reach the API and agrees on its contract. */
export function ApiStatus() {
  const [status, setStatus] = useState<Status>({ state: "checking" });

  const check = useCallback(
    (signal?: AbortSignal) =>
      apiRequest(endpoints.getHealth, { signal })
        .then((health) => setStatus({ state: "online", health }))
        .catch(() => {
          if (!signal?.aborted) setStatus({ state: "offline" });
        }),
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void check(controller.signal);
    return () => controller.abort();
  }, [check]);

  const label = {
    checking: "Checking the API",
    online: "API connected",
    offline: "API not reachable",
  }[status.state];

  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border bg-card px-4 py-3">
      <div className="flex min-w-0 items-start gap-3" role="status">
        <span
          aria-hidden
          className={cn("mt-1.5 size-2 shrink-0 rounded-full", {
            "bg-muted-foreground/40": status.state === "checking",
            "bg-success": status.state === "online",
            "bg-destructive": status.state === "offline",
          })}
        />
        <div className="min-w-0 text-sm">
          <p className="font-medium">{label}</p>
          <p className="break-words text-muted-foreground">
            {status.state === "online"
              ? `AI mode: ${status.health.aiMode}. Database ${status.health.databaseConfigured ? "configured" : "not configured"}.`
              : API_URL}
          </p>
        </div>
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={status.state === "checking"}
        onClick={() => {
          setStatus({ state: "checking" });
          void check();
        }}
      >
        <RefreshCw aria-hidden />
        Check again
      </Button>
    </div>
  );
}
