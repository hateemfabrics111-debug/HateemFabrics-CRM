import { AuthGate } from "@/components/auth/AuthGate";
import { ScopeProvider } from "@/components/auth/ScopeProvider";
import { Header } from "@/components/shell/Header";
import { ScopedMain } from "@/components/shell/ScopedMain";
import { Sidebar } from "@/components/shell/Sidebar";
import s from "@/components/shell/shell.module.css";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <AuthGate>
      <ScopeProvider>
        <div className={s.shell}>
          <Sidebar />
          <div className={s.main}>
            <Header />
            <ScopedMain>{children}</ScopedMain>
          </div>
        </div>
      </ScopeProvider>
    </AuthGate>
  );
}
