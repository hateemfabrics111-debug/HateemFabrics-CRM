"use client";

import { useAction } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui";
import { api } from "../../../convex/_generated/api";
import s from "./login.module.css";

function deviceId() {
  let id = localStorage.getItem("hf.device");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("hf.device", id);
  }
  return id;
}

export function PinLogin() {
  const { user, setToken } = useAuth();
  const login = useAction(api.auth.login);
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) router.replace("/dashboard");
  }, [user, router]);

  async function submit(value: string) {
    if (busy || value.length !== 6) return;
    setBusy(true);
    setError("");
    try {
      const res = await login({ pin: value, deviceId: deviceId() });
      if (res.ok) setToken(res.token);
      else {
        setError(res.error);
        setPin("");
      }
    } catch {
      setError("Could not sign in. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function onChange(raw: string) {
    const next = raw.replace(/\D/g, "").slice(0, 6);
    setPin(next);
    if (next.length === 6) void submit(next);
  }

  return (
    <main className={s.page}>
      <form
        className={s.card}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit(pin);
        }}
      >
        <div className={s.mark} aria-hidden>HF</div>
        <h1>Sign in to Hateem Fabrics</h1>
        <p className={s.sub}>Enter your 6-digit PIN</p>
        <input
          className={s.pin}
          type="password"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label="6-digit PIN"
          maxLength={6}
          value={pin}
          onChange={(e) => onChange(e.target.value)}
          disabled={busy}
          autoFocus
        />
        <p className={s.error} role="alert">{error}</p>
        <Button type="submit" className={s.submit} disabled={busy || pin.length !== 6}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <p className={s.foot}>Forgot your PIN? Ask the administrator.</p>
      </form>
    </main>
  );
}
