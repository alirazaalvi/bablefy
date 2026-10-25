// Deterministic stand-in for the model, used only by the development server and the browser tests (AI_FAKE=1 with
// `vite dev`). It is never bundled for production: callers import it behind `import.meta.env.DEV`.
import type { Llm } from "@/server/ai/llm";
import type { Translator } from "@/server/ai/providers";

const data = (user: string, label: RegExp): { label: string; body: string }[] =>
  [...user.matchAll(/<data label="([^"]*)">\n([\s\S]*?)\n<\/data>/g)]
    .filter((m) => label.test(m[1]!))
    .map((m) => ({ label: m[1]!, body: m[2]! }));

export function createFakeLlm(): Llm {
  return {
    async complete({ system, user }) {
      if (system.includes("senior localization reviewer")) {
        const t = data(user, /^translation$/)[0]?.body ?? "";
        const bad = /malo|BAD/i.test(t);
        const s = bad ? 55 : 95;
        return JSON.stringify({
          accuracy: s,
          fluency: s,
          terminology: s,
          tone: s,
          issues: bad
            ? [{ type: "accuracy", message: "Meaning drifts from the source", suggestion: "Hola" }]
            : [],
          summary: bad ? "Needs a closer look." : "Reads well.",
        });
      }
      if (system.includes("You fix localization problems")) {
        const t = data(user, /^translation$/)[0]?.body ?? "";
        return JSON.stringify({
          value: t.replace(/gratis/gi, "sin coste"),
          explanation: "Replaced the flagged word.",
        });
      }
      if (system.includes("before they are translated")) {
        const results = data(user, /^key:/).flatMap((k) =>
          /Post/.test(k.body)
            ? [
                {
                  key: k.label.slice(4),
                  issues: [{ type: "ambiguous", message: "Is 'Post' a verb or a noun?" }],
                  suggestion: k.body.replace("Post", "Publish"),
                  context: "Button that publishes an article.",
                },
              ]
            : [],
        );
        return JSON.stringify({ results });
      }
      if (system.includes("write short notes for translators")) {
        return JSON.stringify({
          results: data(user, /^key:/).map((k) => ({
            key: k.label.slice(4).split(" ")[0],
            context: `Shown in the UI as ${k.label.slice(4).split(" ")[0]}.`,
          })),
        });
      }
      if (system.includes("build a glossary")) {
        return JSON.stringify({
          terms: [
            {
              term: "Workspace",
              pos: "noun",
              doNotTranslate: false,
              notes: "Product term",
              translations: { es: "Espacio de trabajo" },
            },
          ],
        });
      }
      if (system.includes("You rewrite software translations")) {
        return JSON.stringify({
          results: [
            ...user.matchAll(/<data label="id:([0-9a-f-]+)[^"]*">\n([\s\S]*?)\n<\/data>/g),
          ].map((m) => ({ id: m[1], value: `${m[2]}!` })),
        });
      }
      if (system.includes("assistant for the localization project")) {
        const q = data(user, /^request$/)[0]?.body ?? "";
        if (/how many/i.test(q))
          return JSON.stringify({
            kind: "answer",
            answer: "See the statistics in the project overview.",
          });
        if (/rewrite/i.test(q))
          return JSON.stringify({
            kind: "rewrite",
            search: { status: "draft" },
            instruction: "Add an exclamation mark",
            answer: "Rewriting drafts.",
          });
        return JSON.stringify({
          kind: "search",
          search: { status: "draft" },
          answer: "Showing drafts.",
        });
      }
      if (system.includes("Translate the text inside"))
        return `[traducido] ${data(user, /^text$/)[0]?.body ?? ""}`;
      if (system.includes("localization program manager"))
        return "Progress is steady. Focus on the languages with the most untranslated strings.";
      if (system.includes("clean a translation memory")) {
        const groups = [...user.matchAll(/<data label="group:(\d+)[^"]*">\n([\s\S]*?)\n<\/data>/g)];
        return JSON.stringify({
          decisions: groups.map((g) => ({
            group: Number(g[1]),
            keepId: g[2]!.split(":")[0],
            reason: "First variant is the most natural.",
          })),
        });
      }
      return "{}";
    },
  };
}

export function createFakeTranslator(): Translator {
  return { translate: async (a) => `ES(${a.text})` };
}
