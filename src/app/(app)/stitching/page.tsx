import { Suspense } from "react";
import { StitchingView } from "./StitchingView";

// Gated client-side by AuthGate/ScopeProvider, so not prerendered for instant navigation.
export const instant = false;

export default function Page() {
  return (
    <Suspense>
      <StitchingView />
    </Suspense>
  );
}
