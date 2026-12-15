"use client";

import { Fragment, useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import s from "./ui.module.css";

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  size?: "md" | "sm";
};
export function Button({ variant = "primary", size = "md", className, type = "button", ...rest }: ButtonProps) {
  return <button type={type} className={cx(s.btn, s[variant], size === "sm" && s.sm, className)} {...rest} />;
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx(s.card, className)}>{children}</section>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className={s.pageHeader}>
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className={s.actions}>{actions}</div>}
    </header>
  );
}

export type Column<T> = {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  align?: "left" | "right";
};
export function DataTable<T>({ columns, rows, rowKey, empty = "No records yet.", onRowClick, renderExpanded, footer }: {
  columns: Column<T>[];
  rows: T[] | undefined; // undefined = loading (Convex useQuery)
  rowKey: (row: T) => string;
  empty?: string;
  onRowClick?: (row: T) => void;
  /** Extra full-width row under a row (return null to skip). */
  renderExpanded?: (row: T) => ReactNode | null;
  /** Totals row cells keyed by column key. */
  footer?: Record<string, ReactNode>;
}) {
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead>
          <tr>{columns.map((c) => <th key={c.key} className={cx(c.align === "right" && s.right)}>{c.header}</th>)}</tr>
        </thead>
        <tbody>
          {rows?.map((r) => {
            const extra = renderExpanded?.(r);
            return (
              <Fragment key={rowKey(r)}>
                <tr onClick={onRowClick && (() => onRowClick(r))} className={cx(onRowClick && s.clickable)}>
                  {columns.map((c) => <td key={c.key} className={cx(c.align === "right" && s.right, c.align === "right" && "num")}>{c.render(r)}</td>)}
                </tr>
                {extra && <tr className={s.expanded}><td colSpan={columns.length}>{extra}</td></tr>}
              </Fragment>
            );
          })}
        </tbody>
        {footer && rows && rows.length > 0 && (
          <tfoot>
            <tr>{columns.map((c) => <td key={c.key} className={cx(c.align === "right" && s.right, c.align === "right" && "num")}>{footer[c.key]}</td>)}</tr>
          </tfoot>
        )}
      </table>
      {rows === undefined && <div className={s.tableNote}>Loading…</div>}
      {rows?.length === 0 && <div className={s.tableNote}>{empty}</div>}
    </div>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className={s.field}>
      <span className={s.label}>{label}</span>
      {children}
      {error ? <span className={s.error}>{error}</span> : hint && <span className={s.hint}>{hint}</span>}
    </label>
  );
}

/** Class for <input>, <select>, <textarea>. */
export const inputClass = (invalid?: boolean) => cx(s.input, invalid && s.invalid);

type Tone = "neutral" | "brand" | "gold" | "info" | "success" | "warn" | "bad";
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx(s.badge, s[tone])}>{children}</span>;
}

export function Dialog({ open, onClose, title, children, footer, wide }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className={cx(s.dialog, wide && s.wide)} onClose={onClose}>
      <div className={s.dialogHead}><h2>{title}</h2></div>
      <div className={s.dialogBody}>{children}</div>
      {footer && <div className={s.dialogFoot}>{footer}</div>}
    </dialog>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={s.empty}>
      <div className={s.swatch} aria-hidden />
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Toolbar({ children }: { children: ReactNode }) {
  return <div className={s.toolbar}>{children}</div>;
}

export function FormGrid({ children }: { children: ReactNode }) {
  return <div className={s.formGrid}>{children}</div>;
}

/** Spans both FormGrid columns. */
export function Full({ children }: { children: ReactNode }) {
  return <div className={s.full}>{children}</div>;
}

export function Alert({ tone = "warn", children }: { tone?: "warn" | "bad" | "info"; children: ReactNode }) {
  return <div className={cx(s.alert, s[tone])} role={tone === "bad" ? "alert" : undefined}>{children}</div>;
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className={s.check}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

export const mutedClass = s.muted;

export function Stats({ items }: { items: { label: string; value: ReactNode; hint?: ReactNode }[] }) {
  return (
    <div className={s.stats}>
      {items.map((i) => (
        <div key={i.label} className={s.stat}>
          <div className={s.statLabel}>{i.label}</div>
          <div className={s.statValue}>{i.value}</div>
          {i.hint && <div className={s.statHint}>{i.hint}</div>}
        </div>
      ))}
    </div>
  );
}

/** Small section heading inside a page. */
export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.section}>
      <div className={s.sectionHead}><h2>{title}</h2>{actions}</div>
      {children}
    </section>
  );
}

export const linesClass = s.lines;
