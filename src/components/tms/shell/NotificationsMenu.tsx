import { linkTarget } from "@/lib/search";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { tenantKey, useTenant } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { relativeTime } from "@/lib/team/format";
import {
  fetchNotifications,
  markRead,
  subscribeNotifications,
  unreadCount,
  type NotificationRow,
} from "@/lib/platform/api";

const MUTE_KEY = "bablefy:muted-notifications";
const loadMuted = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(MUTE_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const kindLabel = (k: string) => k.replace(/[_.]/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Bell with an unread indicator and a panel of the user's notifications; updates in real time (OPS-2). */
export function NotificationsMenu() {
  const { current, userId } = useTenant();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const key = tenantKey("notifications", current!.id, userId);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [muted, setMuted] = useState<string[]>(loadMuted);
  const toggleMute = (kind: string) =>
    setMuted((m) => {
      const next = m.includes(kind) ? m.filter((k) => k !== kind) : [...m, kind];
      try {
        localStorage.setItem(MUTE_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable: the choice lasts for this visit */
      }
      return next;
    });
  const { data: all = [] } = useQuery({
    queryKey: key,
    queryFn: () => fetchNotifications(),
    refetchInterval: 30_000,
  });
  const kinds = useMemo(() => [...new Set(all.map((n) => n.kind))].sort(), [all]);
  const data = useMemo(
    () => all.filter((n) => !muted.includes(n.kind) && (!unreadOnly || !n.read_at)),
    [all, muted, unreadOnly],
  );
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  useEffect(() => subscribeNotifications(userId, () => void refresh()), [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  const read = useMutation({
    mutationFn: (ids: string[] | null) => markRead(ids),
    onSuccess: refresh,
  });
  const unread = unreadCount(all.filter((n) => !muted.includes(n.kind)));
  const open = (n: NotificationRow) => {
    if (!n.read_at) read.mutate([n.id]);
    if (n.link) void navigate(linkTarget(n.link) as never);
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
          title="Notifications"
          className="relative text-muted-foreground"
        >
          <Bell />
          {unread > 0 && (
            <span
              data-testid="unread-dot"
              className="absolute right-2 top-2 size-1.5 rounded-full bg-danger"
            />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="text-sm font-semibold">Notifications</span>
          <Button
            variant="ghost"
            size="sm"
            disabled={unread === 0 || read.isPending}
            onClick={() => read.mutate(null)}
          >
            Mark all read
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2 text-xs">
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={unreadOnly}
            onClick={() => setUnreadOnly((u) => !u)}
            className={cn(
              "h-6 rounded-full border border-border px-2.5",
              unreadOnly && "bg-accent",
            )}
          >
            Unread only
          </Button>
          {kinds.map((k) => (
            <Button
              key={k}
              variant="ghost"
              size="sm"
              aria-pressed={muted.includes(k)}
              title={muted.includes(k) ? `Show ${kindLabel(k)} again` : `Mute ${kindLabel(k)}`}
              onClick={() => toggleMute(k)}
              className={cn(
                "h-6 rounded-full border border-border px-2.5",
                muted.includes(k) && "text-muted-foreground line-through",
              )}
            >
              {kindLabel(k)}
            </Button>
          ))}
        </div>
        {data.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {all.length === 0 ? "You're all caught up." : "Nothing to show with these filters."}
          </p>
        ) : (
          <ul className="max-h-96 divide-y divide-border overflow-auto">
            {data.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => open(n)}
                  className={cn(
                    "flex w-full flex-col gap-0.5 px-4 py-3 text-left hover:bg-accent/50",
                    !n.read_at && "bg-primary/5",
                  )}
                >
                  <span className="flex items-center justify-between gap-2 text-sm font-medium">
                    {n.title}
                    {!n.read_at && (
                      <span
                        className="size-1.5 shrink-0 rounded-full bg-primary"
                        aria-label="Unread"
                      />
                    )}
                  </span>
                  {n.body && (
                    <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {relativeTime(n.created_at)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
