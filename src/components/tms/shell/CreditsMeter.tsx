import { useQuery } from "@tanstack/react-query";
import { tenantKey, useTenant } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { fetchCreditUsage } from "@/lib/platform/api";

/** Sidebar meter of MT credits used this month, from stored usage (AIW-8). */
export function CreditsMeter() {
  const { current } = useTenant();
  const { data } = useQuery({
    queryKey: tenantKey("credit-usage", current!.id),
    queryFn: () => fetchCreditUsage(current!.id),
    refetchInterval: 60_000,
  });
  const pct = data?.pct ?? 0;
  return (
    <div className="mx-4 mb-3 hidden rounded-lg border border-border bg-card p-4 lg:block">
      <div className="mb-2 flex justify-between text-xs font-medium text-muted-foreground">
        <span>MT credits</span>
        <span className={cn(pct > 90 ? "text-danger" : "text-primary")}>
          {data?.quota ? `${pct}%` : "—"}
        </span>
      </div>
      <div
        className="h-1.5 rounded-full bg-secondary"
        role="progressbar"
        aria-label="MT credits used"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={cn("h-1.5 rounded-full", pct > 90 ? "bg-danger" : "bg-primary")}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="mt-2 text-xs text-muted-foreground">
        {data
          ? `${data.used.toLocaleString()} / ${data.quota === null ? "unlimited" : data.quota.toLocaleString()} credits`
          : "Loading…"}
      </div>
    </div>
  );
}
