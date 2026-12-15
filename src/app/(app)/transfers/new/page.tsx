import { WriteGuard } from "@/components/shell/WriteGuard";
import { NewTransfer } from "./NewTransfer";

// Gated client-side by AuthGate/ScopeProvider, so not prerendered for instant navigation.
export const instant = false;

export default function Page() {
  return (
    <WriteGuard>
      <NewTransfer />
    </WriteGuard>
  );
}
