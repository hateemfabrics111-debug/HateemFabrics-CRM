import { ComingSoon } from "@/components/shell/ComingSoon";

// Gated client-side by AuthGate/ScopeProvider, so not prerendered for instant navigation.
export const instant = false;

export default function Page() {
  return <ComingSoon href="/cut-pieces" />;
}
