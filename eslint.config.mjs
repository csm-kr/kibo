import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    // The voice relay E2E stack's dev build (scripts/e2e-relay-stack.ts).
    ".next-e2e-relay/**",
    // The open-microphone QA dev server's build (playwright.qa.config.ts, VOICE_INPUT=open).
    ".next-qa-open/**",
    ".next-qa-confirm-hold/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Prototypes and tooling live outside the app and are not linted as app code.
    "spikes/**",
    "design/**",
    "scripts/**",
    "videos/**",
    ".claude/**",
    // Generated kibo-voice bundle (npm run voice:build).
    "voice-relay/dist/**",
  ]),
]);

export default eslintConfig;
