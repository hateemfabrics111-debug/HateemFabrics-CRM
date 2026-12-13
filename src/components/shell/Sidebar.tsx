"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { NAV } from "@/lib/nav";
import s from "./shell.module.css";

export function Sidebar() {
  const pathname = usePathname();
  const { user } = useAuth();
  const items = NAV.filter((n) => !n.adminOnly || user?.role === "admin");
  return (
    <aside className={s.sidebar}>
      <div className={s.brand}>
        <div className={s.mark} aria-hidden>HF</div>
        <div>
          <div className={s.brandName}>Hateem Fabrics</div>
          <div className={s.brandSub}>Inventory &amp; sales</div>
        </div>
      </div>
      <div className={s.navLabel}>Menu</div>
      <nav className={s.nav}>
        {items.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link key={item.href} href={item.href} className={`${s.link} ${active ? s.active : ""}`} aria-current={active ? "page" : undefined}>
              <span className={s.dot} aria-hidden />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
