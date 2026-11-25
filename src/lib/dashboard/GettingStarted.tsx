import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setupProgress, type SetupStep } from "@/lib/dashboard/setup";
import { cn } from "@/lib/utils";

/** The path from an empty organization to a published translation, with a button for each next step. */
export function GettingStarted({
  steps,
  onDismiss,
}: {
  steps: SetupStep[];
  onDismiss?: (() => void) | undefined;
}) {
  const { done, total } = setupProgress(steps);
  const current = steps.find((s) => !s.done && !s.optional) ?? steps.find((s) => !s.done);
  return (
    <section aria-label="Getting started" className="panel p-5 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Get started with Bablefy</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Four steps from an empty workspace to translations your app can use.
          </p>
        </div>
        {onDismiss && (
          <Button variant="ghost" size="sm" onClick={onDismiss}>
            Hide for now
          </Button>
        )}
      </div>
      <div
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="mt-4 h-1.5 overflow-hidden rounded-full bg-secondary"
      >
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${(100 * done) / total}%` }}
        />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {done} of {total} done
      </p>
      <ol className="mt-4 space-y-2">
        {steps.map((s, n) => {
          const active = s.id === current?.id;
          return (
            <li
              key={s.id}
              aria-current={active ? "step" : undefined}
              className={cn(
                "flex gap-3 rounded-md border p-3",
                active ? "border-primary/40 bg-primary/5" : "border-border",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs font-medium",
                  s.done
                    ? "border-success bg-success text-success-foreground"
                    : "border-border text-muted-foreground",
                )}
              >
                {s.done ? <Check className="size-3.5" /> : n + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className={cn("text-sm font-medium", s.done && "text-muted-foreground")}>
                  {s.title}
                  {s.optional && <span className="ml-2 text-xs font-normal">(optional)</span>}
                  {s.done && <span className="sr-only"> (done)</span>}
                </p>
                {(active || !s.done) && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{s.detail}</p>
                )}
                {active && s.actions.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {s.actions.map((a, i) => (
                      <Button
                        key={a.label}
                        asChild
                        size="sm"
                        variant={i === 0 ? "default" : "outline"}
                      >
                        <Link to={a.to} {...(a.search ? { search: a.search as never } : {})}>
                          {a.label}
                        </Link>
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
