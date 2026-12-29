import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createTrackerIssueFn } from "@/lib/projects/tracker-issue.functions";
import { trackerIssueInput } from "@/lib/projects/tracker-issue";
import { errorMessage } from "@/lib/errors";

export function TrackerIssueForm({
  orgId,
  keyId,
  locale,
  onLinked,
}: {
  orgId: string;
  keyId: string;
  locale: string;
  onLinked: () => void;
}) {
  const [provider, setProvider] = useState<"jira" | "linear">("jira");
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ url: string; linked: boolean }>();
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setError("");
    setResult(undefined);
    const form = event.currentTarget;
    const data = new FormData(form);
    const parsed = trackerIssueInput.safeParse({
      orgId,
      keyId,
      locale,
      note: data.get("note"),
      target: { ...Object.fromEntries(data), provider },
    });
    if (!parsed.success) {
      setError("Check your tracker details and API credential.");
      return;
    }
    const tokenField = form.elements.namedItem("token");
    if (tokenField instanceof HTMLInputElement) tokenField.value = "";
    pendingRef.current = true;
    setPending(true);
    try {
      const created = await createTrackerIssueFn({ data: parsed.data });
      setResult(created);
      if (created.linked) onLinked();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <details className="space-y-2 border-t border-border pt-3">
      <summary className="cursor-pointer text-sm font-medium">Create in Jira or Linear</summary>
      <form
        className="space-y-2 text-sm"
        onSubmit={(event) => void submit(event)}
        autoComplete="off"
      >
        <fieldset className="space-y-2" disabled={pending}>
          <label className="block">
            Issue tracker
            <select
              className="mt-1 block w-full rounded border border-input bg-card p-1.5"
              value={provider}
              onChange={(event) => {
                setProvider(event.target.value === "linear" ? "linear" : "jira");
                const field = event.target.form?.elements.namedItem("token");
                if (field instanceof HTMLInputElement) field.value = "";
                setResult(undefined);
                setError("");
              }}
            >
              <option value="jira">Jira Cloud</option>
              <option value="linear">Linear</option>
            </select>
          </label>
          {provider === "jira" ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <label>
                Jira site name
                <Input name="site" placeholder="my-workspace" required maxLength={63} />
              </label>
              <label>
                Atlassian email
                <Input name="email" type="email" required maxLength={254} />
              </label>
              <label>
                Jira project key
                <Input name="projectKey" required maxLength={40} />
              </label>
              <label>
                Jira issue type ID
                <Input name="issueTypeId" inputMode="numeric" required maxLength={20} />
              </label>
            </div>
          ) : (
            <label className="block">
              Linear team UUID
              <Input name="teamId" required maxLength={36} />
            </label>
          )}
          <label className="block">
            {provider === "jira" ? "Atlassian API token" : "Linear API key"}
            <Input name="token" type="password" autoComplete="off" required maxLength={2048} />
          </label>
          <label className="block">
            Note for the tracker
            <textarea
              name="note"
              rows={2}
              maxLength={2000}
              className="block w-full resize-none rounded border border-input bg-card px-2.5 py-2"
            />
          </label>
          <p className="text-xs text-muted-foreground">
            This sends the string key, locale and note to your tracker. Bablefy uses your API
            credential for this request only.
          </p>
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            {pending
              ? "Creating issue…"
              : `Create issue in ${provider === "jira" ? "Jira" : "Linear"}`}
          </Button>
        </fieldset>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        {result && (
          <p role="status">
            {result.linked
              ? "Issue created and linked. "
              : "Issue created. Use its URL to link it manually. "}
            <a
              href={result.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline"
            >
              Open created issue
            </a>
          </p>
        )}
      </form>
    </details>
  );
}
