import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Globe2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { verifyEmailToken } from "@/lib/auth/flows";

export const Route = createFileRoute("/verify-email")({
  // The token comes from the route so the server and the browser render the same first frame.
  validateSearch: (search: Record<string, unknown>): { token?: string } =>
    typeof search["token"] === "string" ? { token: search["token"] } : {},
  head: () => ({
    meta: [
      { title: "Confirm your email · Bablefy Enterprise" },
      { name: "description", content: "Confirm your email address for your Bablefy account." },
    ],
  }),
  component: VerifyEmailPage,
});

// A link can be used once, and React may run an effect twice (development, remounts). Share one request per token.
const inFlight = new Map<string, ReturnType<typeof verifyEmailToken>>();
const verifyOnce = (token: string) => {
  if (!inFlight.has(token)) inFlight.set(token, verifyEmailToken(token));
  return inFlight.get(token)!;
};

function VerifyEmailPage() {
  const token = Route.useSearch().token ?? "";
  const [state, setState] = useState<"checking" | "ok" | "invalid">(token ? "checking" : "invalid");
  const [message, setMessage] = useState("This verification link is incomplete.");
  useEffect(() => {
    if (!token) return;
    let live = true;
    void verifyOnce(token).then((r) => {
      if (!live) return;
      if (r.ok) setState("ok");
      else {
        setMessage(r.message);
        setState("invalid");
      }
    });
    return () => {
      live = false;
    };
  }, [token]);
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
        <h1 className="text-2xl font-semibold">Confirm your email</h1>
        {state === "checking" && (
          <p role="status" className="mt-4 text-sm text-muted-foreground">
            Checking your link…
          </p>
        )}
        {state === "ok" && (
          <>
            <p role="status" className="mt-4 text-sm">
              Your email address is confirmed.
            </p>
            <Button asChild className="mt-6 w-full">
              <Link to="/">Continue to Bablefy</Link>
            </Button>
          </>
        )}
        {state === "invalid" && (
          <>
            <p role="alert" className="mt-4 text-sm text-danger">
              {message}
            </p>
            <Button asChild variant="outline" className="mt-6 w-full">
              <Link to="/">Back to Bablefy</Link>
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
