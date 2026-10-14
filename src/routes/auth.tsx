import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Globe2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";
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
  signUpWithPassword,
  startSso,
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
      { title: "Sign in · Lokalize Enterprise" },
      { name: "description", content: "Sign in to manage localization for your organizations." },
      { property: "og:title", content: "Sign in · Lokalize Enterprise" },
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

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ to: target, replace: true });
    });
  }, [navigate, target]);

  async function sso() {
    const r = await startSso(email);
    if (!r.ok) {
      toast.error(r.message);
      return;
    }
    window.location.assign(r.url);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setUnconfirmed(false);
    try {
      if (mode === "forgot") {
        await requestPasswordReset(email);
        setSent(true);
        return;
      }
      if (mode === "in") {
        const found = await lookupSso(email);
        if (found?.requireSso) {
          await sso();
          return;
        }
        const r = await signInWithPassword(email, password);
        if (!r.ok) {
          if (r.reason === "unconfirmed") setUnconfirmed(true);
          if (r.reason === "sso_required") {
            await sso();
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
        toast.success("Check your email to confirm your account.");
      }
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

  async function google() {
    const r = await lovable.auth.signInWithOAuth("google", {
      redirect_uri: window.location.origin,
    });
    if (r.error) {
      toast.error("Google sign-in failed");
      return;
    }
    if (r.redirected) return;
    navigate({ to: target, replace: true });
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
        <h1 className="text-2xl font-semibold">
          {mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Reset password"}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {mode === "forgot"
            ? "We'll email you a link to choose a new password."
            : "Access every organization you belong to."}
        </p>
        {mode !== "forgot" && (
          <>
            <Button variant="outline" className="mt-6 w-full" onClick={google}>
              Continue with Google
            </Button>
            <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground">
              <div className="h-px flex-1 bg-border" />
              or
              <div className="h-px flex-1 bg-border" />
            </div>
          </>
        )}
        {mode === "forgot" && sent ? (
          <p role="status" className="mt-6 text-sm">
            If an account exists for that address, a reset link is on its way.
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
            <button type="button" className="text-primary" onClick={sso}>
              Sign in with SSO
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
