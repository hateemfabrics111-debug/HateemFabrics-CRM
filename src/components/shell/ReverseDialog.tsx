"use client";

import { useState } from "react";
import { Alert, Button, Dialog, Field, inputClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";

/** Admin reversal with a required reason. */
export function ReverseDialog({ title, warning, onReverse, onClose }: {
  title: string;
  warning: string;
  onReverse: (reason: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            variant="danger"
            disabled={busy || !reason.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                await onReverse(reason);
                onClose();
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Reversing…" : "Reverse"}
          </Button>
        </>
      }
    >
      <div style={{ display: "grid", gap: 14 }}>
        <Alert>{warning}</Alert>
        <Field label="Reason *"><input className={inputClass()} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
        {error && <Alert tone="bad">{error}</Alert>}
      </div>
    </Dialog>
  );
}
