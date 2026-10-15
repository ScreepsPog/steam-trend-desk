"use client";

import { useRouter } from "next/navigation";
import type { ReportSummary } from "@/lib/types";
import { fmtDate } from "@/lib/format";

const LABEL: Record<ReportSummary["origin"], string> = {
  seed: "initial",
  manual: "manual",
  scheduled: "daily",
};

export default function HistoryPicker({ reports, selected, latestId }: { reports: ReportSummary[]; selected: string; latestId: string }) {
  const router = useRouter();
  return (
    <label className="history">
      <span>Report</span>
      <select
        value={selected}
        onChange={(e) => router.push(e.target.value === latestId ? "/" : `/?run=${encodeURIComponent(e.target.value)}`)}
      >
        {reports.map((r) => (
          <option key={r.id} value={r.id}>
            {fmtDate(r.generatedAt)} · {LABEL[r.origin]}
            {r.id === latestId ? " (latest)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
