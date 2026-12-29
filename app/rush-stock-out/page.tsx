"use client";

import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { RushStockOutPanel } from "@/components/scan/RushStockOutPanel";
import { ScanSoundToggle } from "@/components/scan/ScanSoundToggle";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { isSupabaseConfigured } from "@/lib/supabase/client";

export default function RushStockOutPage() {
  if (!isSupabaseConfigured()) {
    return (
      <DashboardLayout title="Rush Out" subtitle="Quick mobile bale scan">
        <AlertBanner
          alert={{
            type: "info",
            message:
              "Supabase is not configured. Add your keys to .env.local before using rush stock out.",
          }}
        />
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout
      title="Rush Out"
      subtitle="Quick retail bale scan — reconcile bill & open-bale qty later"
      actions={<ScanSoundToggle />}
    >
      <RushStockOutPanel />
    </DashboardLayout>
  );
}
