import { readFileSync } from "node:fs";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv, mergeConfig, type Plugin } from "vite";
import tsConfigPaths from "vite-tsconfig-paths";

export default defineConfig(({ command, mode }) => {
  // VITE_* variables are inlined at build time.
  const envDefine = Object.fromEntries(
    Object.entries(loadEnv(mode, process.cwd(), "VITE_")).map(([k, v]) => [
      `import.meta.env.${k}`,
      JSON.stringify(v),
    ]),
  );
  return mergeConfig(
    { server: { host: "::", port: 8080 } },
    {
      define: {
        ...envDefine,
        "import.meta.env.BABLEFY_NODE_RUNTIME": JSON.stringify(
          process.env["BABLEFY_BUILD_TARGET"] === "node",
        ),
      },
      css: { transformer: "lightningcss" },
      resolve: {
        alias: { "@": `${process.cwd()}/src` },
        dedupe: [
          "react",
          "react-dom",
          "react/jsx-runtime",
          "react/jsx-dev-runtime",
          "@tanstack/react-query",
          "@tanstack/query-core",
        ],
      },
      optimizeDeps: {
        include: [
          "react",
          "react-dom",
          "react-dom/client",
          "react/jsx-runtime",
          "react/jsx-dev-runtime",
        ],
        ignoreOutdatedRequests: true,
      },
      plugins: [
        {
          name: "bablefy-public-notices",
          apply: "build",
          generateBundle() {
            if (this.environment.name !== "client") return;
            for (const name of ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.txt"]) {
              this.emitFile({
                type: "asset",
                fileName: "licenses/" + (name.endsWith(".txt") ? name : name + ".txt"),
                source: readFileSync(name),
              });
            }
          },
        } satisfies Plugin,
        tailwindcss(),
        tsConfigPaths({ projects: ["./tsconfig.json"] }),
        tanstackStart({
          importProtection: {
            behavior: "error",
            client: { files: ["**/server/**"], specifiers: ["server-only"] },
          },
          // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper);
          // nitro builds from this.
          server: { entry: "server" },
        }),
        // Cloudflare Workers build (wrangler.json at the root configures the deployment).
        ...(command === "build"
          ? [
              nitro({
                defaultPreset:
                  process.env["BABLEFY_BUILD_TARGET"] === "node"
                    ? "node-server"
                    : "cloudflare-module",
              }),
            ]
          : []),
        viteReact(),
      ],
    },
  );
});
