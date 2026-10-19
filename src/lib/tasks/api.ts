import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/errors";
import type { Status } from "@/components/tms/status";
import type { EnvironmentName } from "@/lib/projects/api";

export type TaskKind = "translate" | "review";
export type TaskStatus = "open" | "closed";

export const KIND_LABELS: Record<TaskKind, string> = { translate: "Translate", review: "Review" };

async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(errorMessage(error));
  return data as T;
}

export interface Assignee {
  user_id: string;
  email: string;
  display_name: string | null;
}
export interface TaskRow {
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  kind: TaskKind;
  locale: string;
  status: TaskStatus;
  due_date: string | null;
  created_at: string;
  total: number | string;
  done: number | string;
  assignees: Assignee[];
}
export interface TaskItem {
  translation_id: string;
  key_id: string;
  key: string;
  source_text: string;
  value: string;
  status: Status;
  done: boolean;
}
export interface TaskDetail extends Omit<TaskRow, "created_at"> {
  org_id: string;
  environment: EnvironmentName;
  description: string;
  created_at: string;
  closed_at: string | null;
  items: TaskItem[];
}

export const progressOf = (t: { total: number | string; done: number | string }) => {
  const total = Number(t.total);
  return {
    total,
    done: Number(t.done),
    pct: total === 0 ? 0 : Math.round((Number(t.done) / total) * 100),
  };
};

/** A task is overdue when it is open, unfinished and past its due date (compared as plain dates). */
export function isOverdue(
  t: Pick<TaskRow, "due_date" | "status" | "total" | "done">,
  today = new Date(),
): boolean {
  if (!t.due_date || t.status !== "open") return false;
  const p = progressOf(t);
  if (p.total > 0 && p.done >= p.total) return false;
  return t.due_date < today.toISOString().slice(0, 10);
}

export async function listTasks(
  orgId: string,
  opts: { projectId?: string | null; status?: TaskStatus | null; mine?: boolean } = {},
): Promise<TaskRow[]> {
  return (
    (await rpc<TaskRow[]>("list_tasks", {
      _org: orgId,
      ...(opts.projectId ? { _project: opts.projectId } : {}),
      _status: opts.status === undefined ? "open" : opts.status,
      _mine: !!opts.mine,
    })) ?? []
  );
}

export const taskDetail = (id: string) => rpc<TaskDetail>("task_detail", { _task: id });

export interface NewTask {
  projectId: string;
  env: EnvironmentName;
  kind: TaskKind;
  locale: string;
  title: string;
  description: string;
  due: string | null;
  assignees: string[];
}
export const createTask = (t: NewTask) =>
  rpc<string>("create_task", {
    _project: t.projectId,
    _env: t.env,
    _kind: t.kind,
    _locale: t.locale,
    _title: t.title,
    _description: t.description,
    _due: t.due,
    _assignees: t.assignees,
  });

export const updateTask = (
  id: string,
  t: { title: string; description: string; due: string | null; assignees: string[] },
) =>
  rpc("update_task", {
    _task: id,
    _title: t.title,
    _description: t.description,
    _due: t.due,
    _assignees: t.assignees,
  });

export const setTaskStatus = (id: string, status: TaskStatus) =>
  rpc("set_task_status", { _task: id, _status: status });
