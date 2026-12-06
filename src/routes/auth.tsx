import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Globe2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import {
  lookupSso,
  requestPasswordReset,
  resendConfirmation,
  safeRedirect,
  signInWithPassword,
  completeMfaSignIn,
  signUpWithPassword,
} from "@/lib/auth/flows";

export const Route = createFileRoute("/auth")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { redirect?: string; email?: string; mode?: "up" } => ({
    ...(typeof search["redirect"] === "string" ? { redirect: search["redirect"] } : {}),
    ...(typeof search["email"] === "string" ? { email: search["email"] } : {}),
    ...(search["mode"] === "up" ? { mode: "up" as const } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Sign in · Bablefy Enterprise" },
      { name: "description", content: "Sign in to manage localization for your organizations." },
      { property: "og:title", content: "Sign in · Bablefy Enterprise" },
      {
        property: "og:description",
        content: "Sign in to manage localization for your organizations.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

type Mode = "in" | "up" | "forgot";

function AuthPage() {
  const navigate = useNavigate();
  const { redirect, email: prefill, mode: initialMode } = Route.useSearch();
  const target = safeRedirect(redirect);
  const [mode, setMode] = useState<Mode>(initialMode === "up" ? "up" : "in");
  const [email, setEmail] = useState(prefill ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [sent, setSent] = useState(false);
  const [recoveryUnavailable, setRecoveryUnavailable] = useState(false);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ to: target, replace: true });
    });
  }, [navigate, target]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setUnconfirmed(false);
    try {
      if (mode === "forgot") {
        const result = await requestPasswordReset(email);
        setRecoveryUnavailable(result === "unavailable");
        setSent(true);
        return;
      }
      if (mode === "in") {
        const found = await lookupSso(email);
        if (found?.requireSso) {
          toast.error(
            "Single sign-on is unavailable on this installation. Contact your administrator.",
          );
          return;
        }
        const r = await signInWithPassword(email, password);
        if (!r.ok) {
          if (r.reason === "mfa" && "mfaToken" in r) {
            setMfaToken(r.mfaToken);
            setMfaCode("");
            return;
          }
          if (r.reason === "unconfirmed") setUnconfirmed(true);
          if (r.reason === "sso_required") {
            toast.error(
              "Single sign-on is unavailable on this installation. Contact your administrator.",
            );
            return;
          }
          toast.error(r.message);
          return;
        }
        navigate({ to: target, replace: true });
      } else {
        const r = await signUpWithPassword(email, password);
        if (!r.ok) {
          toast.error(r.message);
          return;
        }
        if (r.signedIn) navigate({ to: target, replace: true });
        else toast.success("Account created. Sign in to continue.");
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitMfa(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await completeMfaSignIn(mfaToken!, mfaCode);
      if (!r.ok) {
        toast.error(r.message);
        if (/expired/i.test(r.message)) setMfaToken(null);
        return;
      }
      navigate({ to: target, replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    const r = await resendConfirmation(email);
    if (r.ok) toast.success("Confirmation email sent.");
    else toast.error(r.message);
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-background px-4">
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-8">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-md bg-primary text-primary-foreground">
            <Globe2 className="size-5" />
          </span>
          <div className="font-semibold">
            Bablefy{" "}
            <span className="block text-xs font-normal text-muted-foreground">Enterprise</span>
          </div>
        </div>
        <h1 className="text-2xl font-semibold">
          {mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Reset password"}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {mode === "forgot"
            ? "We'll email you a link to choose a new password."
            : "Access every organization you belong to."}
        </p>
        {mfaToken ? (
          <form onSubmit={submitMfa} className="mt-6 space-y-4">
            <p className="text-sm text-muted-foreground">
              Enter the 6-digit code from your authenticator app, or one of your recovery codes.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="mfa-code">Authentication code</Label>
              <Input
                id="mfa-code"
                autoComplete="one-time-code"
                autoFocus
                required
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy || !mfaCode.trim()}>
              Verify
            </Button>
            <button
              type="button"
              className="w-full text-center text-sm text-primary"
              onClick={() => setMfaToken(null)}
            >
              Back to sign in
            </button>
          </form>
        ) : mode === "forgot" && sent ? (
          <p role="status" className="mt-6 text-sm">
            {recoveryUnavailable
              ? "Password recovery is unavailable on this installation. Contact your administrator."
              : "If an account exists for that address, a reset link is on its way."}
          </p>
        ) : (
          <form onSubmit={submit} className={mode === "forgot" ? "mt-6 space-y-4" : "space-y-4"}>
            <div className="space-y-1.5">
              <Label htmlFor="email">Work email</Label>
              <Input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            {mode !== "forgot" && (
              <div className="space-y-1.5">
                <Label htmlFor="pw">Password</Label>
                <Input
                  id="pw"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            )}
            <Button type="submit" className="w-full" disabled={busy}>
              {mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Send reset link"}
            </Button>
          </form>
        )}
        {unconfirmed && (
          <button
            type="button"
            onClick={resend}
            className="mt-3 w-full text-center text-sm text-primary"
          >
            Resend confirmation email
          </button>
        )}
        {mode === "in" && (
          <div className="mt-4 flex justify-between text-sm">
            <button
              type="button"
              className="text-primary"
              onClick={() => {
                setMode("forgot");
                setSent(false);
              }}
            >
              Forgot password?
            </button>
          </div>
        )}
        <button
          className="mt-5 w-full text-center text-sm text-primary"
          onClick={() => {
            setMode(mode === "up" ? "in" : mode === "in" ? "up" : "in");
            setSent(false);
          }}
        >
          {mode === "in"
            ? "New here? Create an account"
            : mode === "up"
              ? "Already have an account? Sign in"
              : "Back to sign in"}
        </button>
      </div>
    </div>
  );
}
