"use client";

import { useAction } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { StuckNotice, useSlow } from "@/components/auth/StuckNotice";
import { Button } from "@/components/ui";
import { uuid } from "@/lib/forms";
import { api } from "../../../convex/_generated/api";
import s from "./login.module.css";

const TIMEOUT_MS = 20_000;

function deviceId() {
  let id = localStorage.getItem("hf.device");
  if (!id) {
    id = uuid();
    localStorage.setItem("hf.device", id);
  }
  return id;
}

/** false during server render and hydration, true once React handles input. */
const useHydrated = () => useSyncExternalStore(() => () => {}, () => true, () => false);

/**
 * Next keeps a visited page's state when you come back to it (cacheComponents), so after sign-out the old
 * form would reappear filled in and stuck on "Opening…". Remount it whenever the session starts or ends.
 */
export function PinLogin() {
  const { token } = useAuth();
  return <PinForm key={token ? "signed-in" : "signed-out"} signedIn={!!token} />;
}

function PinForm({ signedIn }: { signedIn: boolean }) {
  const { user, setToken } = useAuth();
  const login = useAction(api.auth.login);
  const router = useRouter();
  const hydrated = useHydrated();
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  // "signing" = waiting for the server; "opening" = signed in, waiting for the session to load.
  const [phase, setPhase] = useState<"idle" | "signing" | "opening">(signedIn ? "opening" : "idle");
  const inFlight = useRef(false); // state updates are async; this blocks a double submit (autofill + 6th digit)
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (user) router.replace("/dashboard");
  }, [user, router]);

  // autoFocus is ignored while the input is disabled; focus once it is ready.
  useEffect(() => {
    if (hydrated) input.current?.focus();
  }, [hydrated]);

  async function submit(value: string) {
    if (inFlight.current || value.length !== 6) return;
    inFlight.current = true;
    setPhase("signing");
    setError("");
    let ok = false;
    try {
      // On mobile the connection can stall (tab woke up, network switched): never wait forever.
      const res = await Promise.race([
        login({ pin: value, deviceId: deviceId() }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS)),
      ]);
      if (res.ok) {
        ok = true;
        setToken(res.token);
        setPhase("opening");
      } else {
        setError(res.error);
      }
    } catch (e) {
      setError(e instanceof Error && e.message === "timeout"
        ? "The server is taking too long. Check your internet and try again."
        : "Could not sign in. Check your connection and try again.");
    } finally {
      inFlight.current = false;
      if (!ok) {
        setPhase("idle");
        setPin("");
        // Refocus after React re-enables the input.
        setTimeout(() => input.current?.focus(), 0);
      }
    }
  }

  function onChange(raw: string) {
    const next = raw.replace(/\D/g, "").slice(0, 6);
    setPin(next);
    if (next.length === 6) void submit(next);
  }

  const busy = phase !== "idle";
  const stuck = useSlow(phase === "opening" && !user);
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
          ref={input}
          className={s.pin}
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          aria-label="6-digit PIN"
          maxLength={6}
          value={pin}
          onChange={(e) => onChange(e.target.value)}
          // Typing before the page is ready would lose digits silently, so wait until it is.
          disabled={!hydrated || busy}
          placeholder={hydrated ? undefined : "Loading…"}
          autoFocus
        />
        <p className={s.count} aria-live="polite">{hydrated && !busy ? `${pin.length} of 6 digits` : " "}</p>
        <p className={s.error} role="alert">{error}</p>
        <Button type="submit" className={s.submit} disabled={!hydrated || busy || pin.length !== 6}>
          {phase === "signing" ? "Signing in…" : phase === "opening" ? "Opening…" : "Sign in"}
        </Button>
        {stuck && <StuckNotice />}
        <p className={s.foot}>Forgot your PIN? Ask the administrator.</p>
      </form>
    </main>
  );
}
