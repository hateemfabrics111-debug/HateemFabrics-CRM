import { DashboardView } from "./DashboardView";

// Gated client-side by AuthGate/ScopeProvider, so not prerendered for instant navigation.
export const instant = false;

export default function Page() {
  return <DashboardView />;
}
