import type { Metadata } from "next";
import { RequireWorkspace } from "@/features/auth";
import { AuditScreen } from "@/features/audit/audit-screen";

export const metadata: Metadata = { title: "Reports and audit" };

export default function ReportsPage() {
  return (
    <RequireWorkspace>
      <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.015em]">
        Reports and audit
      </h1>
      <AuditScreen />
    </RequireWorkspace>
  );
}
