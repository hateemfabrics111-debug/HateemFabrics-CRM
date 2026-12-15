import { WriteGuard } from "@/components/shell/WriteGuard";
import { NewOrder } from "./NewOrder";

// Gated client-side by AuthGate/ScopeProvider, so not prerendered for instant navigation.
export const instant = false;

export default function Page() {
  return (
    <WriteGuard>
      <NewOrder />
    </WriteGuard>
  );
}
