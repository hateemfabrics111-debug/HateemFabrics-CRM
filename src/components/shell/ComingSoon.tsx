import { Card, EmptyState, PageHeader } from "@/components/ui";
import { NAV } from "@/lib/nav";

export function ComingSoon({ href }: { href: string }) {
  const item = NAV.find((n) => n.href === href)!;
  return (
    <>
      <PageHeader title={item.label} description={item.description} />
      <Card>
        <EmptyState title={`Coming in Phase ${item.phase}`}>See docs/PLAN.md for scope.</EmptyState>
      </Card>
    </>
  );
}
