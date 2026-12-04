import { evaluate } from "./index";

const mode = process.argv[2] ?? "offline";
if (mode !== "offline" && mode !== "live") {
  console.error("Usage: bun run src/server/ai/evaluation/cli.ts [offline|live]");
  process.exitCode = 1;
} else {
  try {
    const report = await evaluate({
      mode,
      apiKey: process.env["AI_LIVE_KEY"] ?? "",
      model: process.env["AI_LIVE_MODEL"] ?? "",
    });
    console.log(JSON.stringify(report, null, 2));
    if (!report.success) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Evaluation failed");
    process.exitCode = 1;
  }
}
