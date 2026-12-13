"use client";

import type { ReactNode } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import s from "./shell.module.css";

/** Remounts page content on outlet switch so outlet-specific form state and filters reset. */
export function ScopedMain({ children }: { children: ReactNode }) {
  const { outlet } = useScope();
  return (
    <main key={outlet?._id ?? "all"} className={s.content}>
      {children}
    </main>
  );
}
