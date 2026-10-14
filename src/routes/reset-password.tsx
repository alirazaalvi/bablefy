import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Globe2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { completePasswordReset } from "@/lib/auth/flows";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Reset password · Lokalize Enterprise" },
      { name: "description", content: "Choose a new password for your Lokalize account." },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const navigate = useNavigate();
  const [ready, setReady] = useState<"checking" | "ok" | "invalid">("checking");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (hash.get("error") || hash.get("error_code")) {
      setReady("invalid");
      return;
    }
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setReady("ok");
    });
    supabase.auth
      .getSession()
      .then(({ data: s }) =>
        setReady((r) => (s.session ? "ok" : r === "checking" ? "invalid" : r)),
      );
    return () => data.subscription.unsubscribe();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setProblem("Passwords do not match.");
      return;
    }
    setBusy(true);
    setProblem(null);
    const r = await completePasswordReset(password);
    setBusy(false);
    if (!r.ok) {
      setProblem(r.message);
      if (/expired|invalid/i.test(r.message)) setReady("invalid");
      return;
    }
    toast.success("Password updated. Sign in with your new password.");
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-background px-4">
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-8">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-md bg-primary text-primary-foreground">
            <Globe2 className="size-5" />
          </span>
          <div className="font-semibold">
            Lokalize{" "}
            <span className="block text-xs font-normal text-muted-foreground">Enterprise</span>
          </div>
        </div>
        <h1 className="text-2xl font-semibold">Choose a new password</h1>
        {ready === "checking" && (
          <p role="status" className="mt-4 text-sm text-muted-foreground">
            Checking your link…
          </p>
        )}
        {ready === "invalid" && (
          <div role="alert" className="mt-4 space-y-3 text-sm">
            <p>{problem ?? "This reset link is invalid or has expired."}</p>
            <Link to="/auth" className="text-primary">
              Request a new link
            </Link>
          </div>
        )}
        {ready === "ok" && (
          <form onSubmit={submit} noValidate className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-pw">New password</Label>
              <Input
                id="new-pw"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-pw">Confirm password</Label>
              <Input
                id="confirm-pw"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
            {problem && (
              <p role="alert" className="text-xs text-danger">
                {problem}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={busy}>
              Update password
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
