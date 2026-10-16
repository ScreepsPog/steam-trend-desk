import Link from "next/link";
import UeLogTool from "@/components/UeLogTool";
import "../idea/idea.css";
import "./ue.css";

export const metadata = { title: "Unreal log helper · Steam Trend Desk" };

/** Unreal Engine log helper: highlights the lines that matter and looks up well-known errors. No AI calls. */
export default function UePage() {
  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>Unreal log helper</h1>
            <p className="muted">Paste a crash log or build output to find the lines that matter and the usual causes of well-known errors.</p>
          </div>
        </div>
        <Link className="nav-link" href="/">← Back to the report</Link>
      </header>
      <UeLogTool />
    </main>
  );
}
