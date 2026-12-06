import { defineConfig, type Plugin } from "vite";
import { checkTemplate } from "./scripts/check-policy.mts";
import { restrictedBundle } from "./scripts/restricted-bundle.mts";

const restrictedGuest: Plugin = {
  name: "itonami-restricted-guest",
  apply: "build",
  buildStart() {
    checkTemplate();
  },
  generateBundle: {
    order: "post",
    async handler(_options, bundle) {
      const script = bundle["guest.js"];
      const style = bundle["guest.css"];
      if (Object.keys(bundle).length !== 2 || script?.type !== "chunk" || !script.isEntry
        || script.imports.length || script.dynamicImports.length || style?.type !== "asset"
        || typeof style.source !== "string") {
        throw new Error("Restricted guest requires exactly one self-contained JS and CSS pair");
      }

      const files = await restrictedBundle(script.code, style.source, Object.entries(script.modules)
        .filter(([, module]) => module.renderedLength > 0).map(([id]) => id));
      delete bundle["guest.js"];
      delete bundle["guest.css"];
      for (const [fileName, source] of Object.entries(files)) {
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  },
};

export default defineConfig({
  plugins: [restrictedGuest],
  publicDir: false,
  // Preview serves the finished artifact. An inherited development environment
  // must not introduce dev JSX calls or source paths into the embedded guest.
  esbuild: { jsx: "automatic", jsxDev: false },
  resolve: { conditions: ["module", "browser", "production"] },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    target: "es2022",
    lib: {
      entry: "src/main.tsx",
      name: "ItonamiGuest",
      formats: ["iife"],
      fileName: () => "guest.js",
      cssFileName: "guest",
    },
  },
});
