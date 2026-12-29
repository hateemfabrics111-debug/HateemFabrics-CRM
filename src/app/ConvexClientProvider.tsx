"use client";

import { ConvexProvider, ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";
import { AuthProvider } from "@/components/auth/AuthProvider";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
if (!convexUrl) {
  throw new Error(
    "NEXT_PUBLIC_CONVEX_URL is not set. Run `npx convex dev` to create .env.local.",
  );
}

// Optional relay (relay/worker.js on Cloudflare Workers). Some internet providers reset Chrome's connections to
// *.convex.cloud because Cloudflare offers Encrypted Client Hello there; the relay's address has no ECH.
// Separate variable: `npx convex deploy` overwrites NEXT_PUBLIC_CONVEX_URL during the Vercel build.
const relayUrl = process.env.NEXT_PUBLIC_CONVEX_RELAY_URL;

const convex = relayUrl
  ? new ConvexReactClient(relayUrl, { skipConvexDeploymentUrlCheck: true })
  : new ConvexReactClient(convexUrl);

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  return (
    <ConvexProvider client={convex}>
      <AuthProvider>{children}</AuthProvider>
    </ConvexProvider>
  );
}
