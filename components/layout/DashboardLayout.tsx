"use client";

import { useState } from "react";
import { FlaskConical } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { SaleModeGuard } from "./SaleModeGuard";

interface DashboardLayoutProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export function DashboardLayout({
  title,
  subtitle,
  actions,
  children,
}: DashboardLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { isDeveloper } = useAuth();

  return (
    <div className="flex min-h-screen bg-surface">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex flex-1 flex-col overflow-hidden">
        {isDeveloper && (
          <div className="flex items-center justify-center gap-2 border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-center text-xs font-semibold text-amber-300">
            <FlaskConical className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              DEVELOPER TEST MODE — Viewing isolated DEMO data only. Changes do
              not affect production stock, bills, or other users.
            </span>
          </div>
        )}
        <Header
          title={title}
          subtitle={subtitle}
          onMenuClick={() => setSidebarOpen(true)}
          actions={actions}
        />
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <SaleModeGuard>{children}</SaleModeGuard>
        </main>
      </div>
    </div>
  );
}
