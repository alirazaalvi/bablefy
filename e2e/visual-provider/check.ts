import { chromium } from "@playwright/test";
import { createTranslator, ProviderCallError } from "../../src/server/ai/providers";
import { supportsScreenshot } from "../../src/server/ai/screenshots";

// Keep the source and prompt identical. Only the screenshot identifies the intended meaning.
const samples = [
  { title: "Bird guide", detail: "Wetlands  /  Long-legged birds", answer: "Kranich" },
  { title: "Equipment rental", detail: "Construction  /  Heavy lifting", answer: "Kran" },
];

async function main() {
  const [mode = "offline", name, ...extra] = process.argv.slice(2);
  const live = mode === "live";
  if (
    extra.length ||
    (live ? name !== "anthropic" && name !== "openai" : mode !== "offline" || name)
  ) {
    throw new Error("Use offline, live anthropic or live openai");
  }
  const providers =
    name === "anthropic" || name === "openai"
      ? ([name] as const)
      : (["anthropic", "openai"] as const);
  const model = live ? process.env["VISUAL_MODEL"]?.trim() : undefined;
  const apiKey = live
    ? process.env[name === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"]?.trim()
    : "fixture";
  if (!apiKey || (live && (!model || !supportsScreenshot(name!, model)))) {
    throw new Error(
      "Set VISUAL_MODEL to a supported vision model and provide the selected provider key.",
    );
  }
  // Never pass provider credentials or the database connection to Chromium.
  const browser = await chromium.launch({
    env: { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "" },
  });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 280 }, offline: true });
    const images: string[] = [];
    for (const sample of samples) {
      await page.setContent(`<body style="font:24px sans-serif;color:#142133;background:#f0f5ff;margin:32px">
        <b>${sample.title}</b><p>${sample.detail}</p><h1>Crane</h1></body>`);
      images.push((await page.screenshot({ type: "png" })).toString("base64"));
    }
    if (new Set(images).size !== 2) throw new Error("Screenshots must differ");
    for (const provider of providers) {
      for (const [i, sample] of samples.entries()) {
        const translator = createTranslator(async (url, init) => {
          const content = JSON.parse(String(init?.body)).messages[provider === "anthropic" ? 0 : 1]
            .content;
          const part = content.find(
            (p: { type: string }) => p.type === "image" || p.type === "image_url",
          );
          const encoded = part?.source?.data ?? part?.image_url?.url?.split(",")[1];
          if (!encoded || encoded !== images[i]) throw new Error("Missing or incorrect screenshot");
          if (live) return fetch(url, { ...init, redirect: "error" });
          return Response.json(
            provider === "anthropic"
              ? { content: [{ type: "text", text: sample.answer }] }
              : { choices: [{ message: { content: sample.answer } }] },
          );
        });
        const translation = await translator.translate({
          provider,
          model: model ?? (provider === "openai" ? "gpt-4o" : "claude-3-opus"),
          apiKey,
          sourceLocale: "en",
          targetLocale: "de",
          text: "Crane",
          context: "",
          glossaryBlock: "",
          maxLength: null,
          screenshot: { type: "image/png", data: images[i]! },
        });
        const pass = translation.trim().toLowerCase() === sample.answer.toLowerCase();
        console.log(mode, provider, sample.title, pass ? "PASS" : "CHECK TRANSLATION");
        if (!pass) process.exitCode = 1;
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch((err: unknown) => {
  // Suppress provider responses, headers, keys and screenshots.
  if (err instanceof ProviderCallError) console.error("Provider request failed", err.status);
  else if (
    err instanceof Error &&
    /^(Use offline|Set VISUAL_MODEL|Missing or incorrect|Screenshots must)/.test(err.message)
  )
    console.error(err.message);
  else console.error("Visual check failed. Check Chromium and provider connectivity.");
  process.exitCode = 1;
});
