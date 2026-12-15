"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

function printRoot() {
  let el = document.getElementById("print-root");
  if (!el) {
    el = document.createElement("div");
    el.id = "print-root";
    document.body.appendChild(el);
  }
  return el;
}

/** Renders children into #print-root and opens the print dialog once. Mount only after a user action. */
export function PrintOnce({ children, onDone }: { children: ReactNode; onDone: () => void }) {
  const [root] = useState(printRoot);
  useEffect(() => {
    const done = () => onDone();
    window.addEventListener("afterprint", done, { once: true });
    const t = setTimeout(() => window.print(), 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener("afterprint", done);
    };
  }, [onDone]);
  return createPortal(children, root);
}
