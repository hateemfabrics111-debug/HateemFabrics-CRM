import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "no-restricted-syntax": ["error", {
        selector: "CallExpression[optional=true] AwaitExpression",
        message: "fn?.(await x()) skips x() entirely when fn is undefined. Await first, then call fn?.(result).",
      }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    "convex/_generated/**",
    "relay/**", // Cloudflare Worker, deployed separately
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
