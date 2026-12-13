"use client";

import { useAuth } from "@/components/auth/AuthProvider";
import { useScope } from "@/components/auth/ScopeProvider";
import { Badge, Button, inputClass } from "@/components/ui";
import s from "./shell.module.css";

export function Header() {
  const { user, logout } = useAuth();
  const { outlets, outlet, isAdmin, isAll, setOutlet } = useScope();

  function switchTo(value: string) {
    const dirty = document.querySelector("[data-dirty='true']");
    if (dirty && !confirm("You have unsaved changes. Switch outlet and discard them?")) return;
    setOutlet(value as Parameters<typeof setOutlet>[0]);
  }

  return (
    <header className={s.header}>
      <div className={s.outlet}>
        <span className={s.outletLabel}>Outlet</span>
        {isAdmin ? (
          <select
            className={inputClass()}
            style={{ width: 220, height: 32 }}
            value={outlet?._id ?? "all"}
            onChange={(e) => switchTo(e.target.value)}
            aria-label="Switch outlet"
          >
            <option value="all">All outlets (view only)</option>
            {outlets.map((o) => (
              <option key={o._id} value={o._id}>
                {o.name} ({o.code}){o.status === "inactive" ? " · inactive" : ""}
              </option>
            ))}
          </select>
        ) : (
          <Badge tone="brand">{outlet?.name}</Badge>
        )}
        {isAll && <Badge tone="info">Read-only</Badge>}
      </div>
      {user && (
        <div className={s.user}>
          <span className={s.avatar} aria-hidden>{user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}</span>
          <span>{user.name}</span>
          <Badge tone={isAdmin ? "brand" : "neutral"}>{isAdmin ? "Admin" : "Operator"}</Badge>
          <Button variant="ghost" size="sm" onClick={() => void logout()}>Sign out</Button>
        </div>
      )}
    </header>
  );
}
