import { useEffect } from "react";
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

/** Bell with an unread indicator and a panel of the user's notifications; updates in real time (OPS-2). */
export function NotificationsMenu() {
  const { current, userId } = useTenant();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const key = tenantKey("notifications", current!.id, userId);
  const { data = [] } = useQuery({
    queryKey: key,
    queryFn: () => fetchNotifications(),
    refetchInterval: 30_000,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  useEffect(() => subscribeNotifications(userId, () => void refresh()), [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  const read = useMutation({
    mutationFn: (ids: string[] | null) => markRead(ids),
    onSuccess: refresh,
  });
  const unread = unreadCount(data);
  const open = (n: NotificationRow) => {
    if (!n.read_at) read.mutate([n.id]);
    if (n.link) void navigate({ to: n.link } as never);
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
        {data.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">You're all caught up.</p>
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
