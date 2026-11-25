import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/lib/tenant";
import { deleteMyAccount, exportMyData, updateDisplayName } from "@/lib/auth/flows";
import { downloadText } from "@/lib/glossary/api";

/** Lets a user view their email and edit their display name (AUTH-6). */
export function ProfileDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { userId, email } = useTenant();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["profile", userId],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("display_name")
        .eq("id", userId)
        .single();
      if (error) throw error;
      return data;
    },
  });
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [password, setPassword] = useState("");
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data?.display_name != null) setName(data.display_name);
  }, [data]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await updateDisplayName(userId, name);
    if (!r.ok) {
      setProblem(r.message);
      return;
    }
    setProblem(null);
    await qc.invalidateQueries({ queryKey: ["profile", userId] });
    toast.success("Profile updated");
    onOpenChange(false);
  }

  async function download() {
    setBusy(true);
    const r = await exportMyData();
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message);
      return;
    }
    downloadText("bablefy-my-data.json", r.json, "application/json");
    toast.success("Your data was downloaded");
  }

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await deleteMyAccount(password);
    setBusy(false);
    if (!r.ok) {
      setDeleteProblem(r.message);
      return;
    }
    toast.success("Your account was deleted");
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setDeleting(false);
          setPassword("");
          setDeleteProblem(null);
        }
        onOpenChange(o);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Your profile</DialogTitle>
          <DialogDescription>{email}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="display-name">Display name</Label>
            <Input id="display-name" value={name} onChange={(e) => setName(e.target.value)} />
            {problem && (
              <p role="alert" className="text-xs text-danger">
                {problem}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
        <section aria-label="Your data" className="space-y-3 border-t border-border pt-4">
          <h3 className="text-sm font-medium">Your data</h3>
          <p className="text-xs text-muted-foreground">
            Download everything Bablefy holds about you as a JSON file, or delete your account.
          </p>
          <Button type="button" variant="outline" disabled={busy} onClick={download}>
            Download my data
          </Button>
          {!deleting ? (
            <Button
              type="button"
              variant="outline"
              className="ml-2 text-danger"
              onClick={() => setDeleting(true)}
            >
              Delete my account…
            </Button>
          ) : (
            <form
              onSubmit={remove}
              noValidate
              className="space-y-2 rounded border border-border p-3"
            >
              <p className="text-xs">
                This permanently deletes your account, and any organization you are the only member
                of. Organizations that have other members stay; if you are their only owner, make
                someone else an owner first. This cannot be undone.
              </p>
              <Label htmlFor="delete-password">Confirm your password</Label>
              <Input
                id="delete-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {deleteProblem && (
                <p role="alert" className="text-xs text-danger">
                  {deleteProblem}
                </p>
              )}
              <div className="flex gap-2">
                <Button type="submit" variant="destructive" disabled={busy || !password}>
                  Delete my account permanently
                </Button>
                <Button type="button" variant="ghost" onClick={() => setDeleting(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
