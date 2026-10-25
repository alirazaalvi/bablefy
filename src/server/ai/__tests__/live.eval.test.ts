// @vitest-environment node
// Live evaluation against a real model. Skipped unless AI_LIVE_KEY is set, so CI and normal runs never spend money:
//   AI_LIVE_KEY=sk-ant-... [AI_LIVE_MODEL=claude-sonnet-5-5] npx vitest run src/server/ai/__tests__/live.eval.test.ts
// It checks that review scores separate good translations from flawed ones and prints a table to tune thresholds with.
import { describe, expect, it } from "vitest";
import { completeJson, createLlm } from "@/server/ai/llm";
import { overallScore, reviewPrompt, reviewSchema } from "@/server/ai/features";

const key = process.env["AI_LIVE_KEY"];
const model = process.env["AI_LIVE_MODEL"] ?? "claude-sonnet-5-5";

const GOOD = [
  { source: "Save changes", locale: "es", translation: "Guardar cambios" },
  {
    source: "Your password must be at least 8 characters.",
    locale: "es",
    translation: "Tu contraseña debe tener al menos 8 caracteres.",
  },
  { source: "Delete project", locale: "de", translation: "Projekt löschen" },
  { source: "Welcome back, {name}!", locale: "fr", translation: "Bon retour, {name} !" },
  { source: "Sign out", locale: "de", translation: "Abmelden" },
];
const FLAWED = [
  { source: "Save changes", locale: "es", translation: "Guardar cambio de ropa" },
  {
    source: "Your password must be at least 8 characters.",
    locale: "es",
    translation: "Tu contraseña debe tener como máximo 8 caracteres.",
  },
  { source: "Delete project", locale: "de", translation: "Projekt erstellen" },
  { source: "Welcome back, {name}!", locale: "fr", translation: "Adieu, {name} !" },
  { source: "Sign out", locale: "de", translation: "Anmelden" },
];

describe.skipIf(!key)("live model evaluation", () => {
  const llm = createLlm({ provider: "anthropic", apiKey: key ?? "", model });
  const score = async (c: { source: string; locale: string; translation: string }) => {
    const { system, user } = reviewPrompt({
      sourceLocale: "en-US",
      locale: c.locale,
      source: c.source,
      translation: c.translation,
    });
    return overallScore(await completeJson(llm, { system, user, maxTokens: 700 }, reviewSchema));
  };

  it("scores good translations clearly above flawed ones", async () => {
    const good = await Promise.all(GOOD.map(score));
    const bad = await Promise.all(FLAWED.map(score));
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    console.table([
      ...GOOD.map((c, i) => ({
        kind: "good",
        source: c.source,
        translation: c.translation,
        score: good[i],
      })),
      ...FLAWED.map((c, i) => ({
        kind: "flawed",
        source: c.source,
        translation: c.translation,
        score: bad[i],
      })),
    ]);
    console.log(
      `model ${model}: good mean ${mean(good).toFixed(1)}, flawed mean ${mean(bad).toFixed(1)}`,
    );
    expect(mean(good) - mean(bad)).toBeGreaterThanOrEqual(25);
    expect(Math.min(...good)).toBeGreaterThan(Math.max(...bad));
  }, 120_000);
});
