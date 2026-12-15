"use client";

import type { ReactNode } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Card, EmptyState } from "@/components/ui";

/** Blocks entry forms in All Outlets mode (read-only). */
export function WriteGuard({ children }: { children: ReactNode }) {
  const { canWrite } = useScope();
  if (canWrite) return children;
  return (
    <Card>
      <EmptyState title="Select an outlet">All Outlets view is read-only. Pick an outlet in the header to record entries.</EmptyState>
    </Card>
  );
}
