export type NavItem = { href: string; label: string; phase: number; description: string; adminOnly?: boolean };

export const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", phase: 4, description: "Sales, purchases, stock and transfers at a glance." },
  { href: "/suppliers", label: "Suppliers", phase: 1, description: "Shared supplier directory for all outlets." },
  { href: "/articles", label: "Articles", phase: 1, description: "Shared fabric article catalog." },
  { href: "/purchases", label: "Purchases", phase: 2, description: "Fabric received into this outlet." },
  { href: "/stock", label: "Stock", phase: 2, description: "Rolls and lots with movement history." },
  { href: "/sales", label: "Sales", phase: 2, description: "Regular and cut-piece sales." },
  { href: "/transfers", label: "Transfers", phase: 3, description: "Dispatch and receive stock between outlets." },
  { href: "/cut-pieces", label: "Cut Pieces", phase: 2, description: "Short remainders converted from rolls." },
  { href: "/tailors", label: "Tailors", phase: 2, description: "Shared tailor directory, workload and payables." },
  { href: "/garments", label: "Garments", phase: 2, description: "Garment types picked on stitching orders." },
  { href: "/stitching", label: "Stitching Orders", phase: 2, description: "Customer stitching orders, tailor assignment, delivery and payments." },
  { href: "/reports", label: "Reports", phase: 4, description: "Sales, purchase and stock reports with PDF export." },
  { href: "/imports", label: "Excel Import", phase: 4, description: "Excel bulk sales and purchase uploads." },
  { href: "/settings", label: "Settings", phase: 1, description: "Outlets, users and preferences.", adminOnly: true },
];
