import { createFileRoute, Link } from "@tanstack/react-router";

// Public: what AI does in this product, for the people who use it and the people who read what it produces.
export const Route = createFileRoute("/ai-transparency")({
  head: () => ({ meta: [{ title: "How AI is used · Bablefy" }] }),
  component: Transparency,
});

const USES: [string, string][] = [
  [
    "Translation",
    "Translates strings, documents and comments. A person can edit or reject any of it.",
  ],
  [
    "Review and scores",
    "Scores translations and suggests fixes. A project may let high scores approve a translation without a person; that is off unless switched on.",
  ],
  [
    "Assistant",
    "A chat with an AI system. It answers and proposes changes; nothing changes until you apply it.",
  ],
  [
    "Summaries and digest",
    "Writes short summaries of progress figures. It is given no names or email addresses.",
  ],
  [
    "Helpers",
    "Suggests key descriptions, glossary terms, style rules and workflows for you to accept or discard.",
  ],
];

function Transparency() {
  return (
    <main className="mx-auto max-w-2xl space-y-6 p-6 lg:py-12">
      <h1 className="text-2xl font-semibold">How AI is used here</h1>
      <p className="text-sm text-muted-foreground">
        Bablefy uses general-purpose AI models from other companies. Which company receives your
        text depends on the provider your organization connects, or the platform's provider if it
        connects none. Screenshot sharing is off by default. If an owner or administrator enables
        it, the configured provider may also receive a screenshot attached to the key during
        translation, including automated runs. The AI review panel shows whether one was supplied.
      </p>
      <dl className="space-y-4">
        {USES.map(([title, text]) => (
          <div key={title}>
            <dt className="text-sm font-semibold">{title}</dt>
            <dd className="text-sm text-muted-foreground">{text}</dd>
          </div>
        ))}
      </dl>
      <section className="space-y-2 text-sm">
        <h2 className="font-semibold">What to expect</h2>
        <p className="text-muted-foreground">
          AI can be wrong, leave things out or invent them, and translations can miss tone or
          meaning. Check anything that matters, especially legal, medical, safety or public-sector
          text.
        </p>
        <p className="text-muted-foreground">
          If you publish AI-written text to inform the public on matters of public interest, EU law
          asks you to say so unless a person has reviewed it and takes editorial responsibility.
          Automatic approval is not that review.
        </p>
        <p className="text-muted-foreground">
          AI-written summaries, answers and explanations are marked as such. To check whether a
          passage came from this service, send it to <code>POST /api/public/ai-content/verify</code>{" "}
          as <code>{'{ "text": "…" }'}</code>. Only unchanged passages are recognised.
        </p>
      </section>
      <p className="text-sm">
        <Link to="/" className="text-primary hover:underline">
          Back to the app
        </Link>
      </p>
    </main>
  );
}
