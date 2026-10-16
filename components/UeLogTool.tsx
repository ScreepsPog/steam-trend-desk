"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { analyzeLog, emphasis, MAX_SHOWN, type IssueHit, type LogLine, type Severity } from "@/lib/ue-log";

/** Paste or open an Unreal log; everything runs in the browser, nothing is uploaded or sent to Claude. */

const MAX_FILE_MB = 50;
const SEV_LABEL: Record<Severity, string> = { fatal: "Crash", error: "Errors", warning: "Warnings", stack: "Callstack" };
type Filter = "problems" | Severity;

// A made-up log that shows each kind of line; not from a real project.
const SAMPLE = `Building MyGameEditor and ShaderCompileWorker...
[1/4] Compile [x64] MyCharacter.cpp
D:\\Projects\\MyGame\\Source\\MyGame\\MyCharacter.cpp(42): warning C4996: 'UObject::Example': This function is deprecated.
D:\\Projects\\MyGame\\Source\\MyGame\\MyHUD.cpp(17): error C2027: use of undefined type 'UUserWidget'
[3/4] Link [x64] UnrealEditor-MyGame.dll
MyHUD.cpp.obj : error LNK2019: unresolved external symbol "public: void __cdecl UUserWidget::AddToViewport(int)" referenced in function "public: virtual void __cdecl AMyHUD::BeginPlay(void)"
UnrealEditor-MyGame.dll : fatal error LNK1120: 1 unresolved externals
[2026.10.16-08.12.33:123][ 42]LogBlueprint: Warning: Node 'Set Health' has an unconnected pin
[2026.10.16-08.12.40:456][101]LogScript: Warning: Script Msg: Accessed None trying to read property HealthBar
[2026.10.16-08.12.41:002][105]LogWindows: Error: === Critical error: ===
[2026.10.16-08.12.41:002][105]LogWindows: Error: Unhandled Exception: EXCEPTION_ACCESS_VIOLATION reading address 0x0000000000000010
[2026.10.16-08.12.41:003][105]LogWindows: Error: [Callstack] 0x00007ffa12345678 UnrealEditor-MyGame.dll!AMyCharacter::TakeDamage() [D:\\Projects\\MyGame\\Source\\MyGame\\MyCharacter.cpp:88]
[2026.10.16-08.12.41:003][105]LogWindows: Error: [Callstack] 0x00007ffa23456789 UnrealEditor-Engine.dll!UnknownFunction []`;

function Line({ l, first }: { l: LogLine; first: boolean }) {
  return (
    <li className={`ue-line sev-${l.severity}${first ? " first" : ""}`} id={`L${l.n}`}>
      <span className="ue-n">{l.n}</span>
      <code className="ue-text">
        {l.stamp && <span className="ue-stamp">{l.stamp}</span>}
        {emphasis(l.text).map((p, i) => (p.em ? <b key={i} className={`em-${p.em}`}>{p.t}</b> : <span key={i}>{p.t}</span>))}
      </code>
    </li>
  );
}

function IssueCard({ h }: { h: IssueHit }) {
  return (
    <article className="ue-issue">
      <header>
        <span className="ue-code">{h.issue.code}</span>
        <h3>{h.issue.title}</h3>
        <a href={`#L${h.first}`} className="ue-jump">
          {h.count > 1 ? `${h.count}× · first ` : ""}line {h.first}
        </a>
      </header>
      {h.modules.length > 0 && (
        <p className="ue-modules">
          Likely missing from Build.cs: {h.modules.map((m, i) => (
            <span key={m}>
              {i > 0 && ", "}
              <code>&quot;{m}&quot;</code>
            </span>
          ))}
        </p>
      )}
      <div className="ue-issue-cols">
        <div>
          <h4>Common causes</h4>
          <ul>
            {h.issue.causes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
        <div>
          <h4>What to try</h4>
          <ul>
            {h.issue.tryThis.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
      </div>
    </article>
  );
}

export default function UeLogTool() {
  const [text, setText] = useState("");
  const [filter, setFilter] = useState<Filter>("problems");
  const [note, setNote] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const deferred = useDeferredValue(text);
  const a = useMemo(() => (deferred.trim() ? analyzeLog(deferred) : null), [deferred]);

  async function openFile(file?: File | null) {
    if (!file) return;
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      setNote(`That file is over ${MAX_FILE_MB} MB. Open the end of it in a text editor and paste the last few thousand lines.`);
      return;
    }
    setNote(null);
    setText(await file.text());
  }

  const shown = a ? a.lines.filter((l) => (filter === "problems" ? l.severity !== "warning" : l.severity === filter)) : [];
  const problems = a ? a.counts.fatal + a.counts.error : 0;

  return (
    <>
      <section className="panel ue-input">
        <div
          className={`ue-drop${dragging ? " on" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            openFile(e.dataTransfer.files[0]);
          }}
        >
          <label htmlFor="ue-log" className="sr-only">
            Unreal log or build output
          </label>
          <textarea
            id="ue-log"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"Paste a crash log, the IDE build output, or a packaging log here, or drop a .log file.\n\nCrash logs: <Project>/Saved/Crashes/<folder>/<Project>.log\nEditor log: <Project>/Saved/Logs/<Project>.log"}
            spellCheck={false}
            rows={10}
          />
        </div>
        <div className="ue-actions">
          <label className="nav-link ue-file">
            Open a log file…
            <input type="file" accept=".log,.txt,text/plain" onChange={(e) => openFile(e.target.files?.[0])} />
          </label>
          <button type="button" className="link-btn" onClick={() => setText(SAMPLE)}>
            Try a sample
          </button>
          {text && (
            <button type="button" className="link-btn" onClick={() => setText("")}>
              Clear
            </button>
          )}
          <span className="muted small-note">Runs in this window. Nothing is uploaded, and no Claude usage.</span>
        </div>
        {note && <p className="banner warn small-banner">{note}</p>}
      </section>

      {a && (
        <>
          <div className="tiles ue-tiles">
            <div className="tile">
              <span className="tile-label">Crash lines</span>
              <span className="tile-value num">{a.counts.fatal}</span>
              <span className="tile-sub">{a.counts.stack} callstack frames</span>
            </div>
            <div className="tile">
              <span className="tile-label">Errors</span>
              <span className="tile-value num">{a.counts.error}</span>
              <span className="tile-sub">
                {a.firstProblem ? <a href={`#L${a.firstProblem}`}>first on line {a.firstProblem}</a> : "none found"}
              </span>
            </div>
            <div className="tile">
              <span className="tile-label">Warnings</span>
              <span className="tile-value num">{a.counts.warning}</span>
              <span className="tile-sub">{a.totalLines.toLocaleString("en-US")} lines read</span>
            </div>
            <div className="tile">
              <span className="tile-label">Known issues</span>
              <span className="tile-value num">{a.hits.length}</span>
              <span className="tile-sub">from the built-in list</span>
            </div>
          </div>
          {a.truncated && <p className="banner small-banner">Only the first {a.totalLines.toLocaleString("en-US")} lines were read.</p>}

          {a.hits.length > 0 && (
            <section className="panel">
              <h2>What this probably is</h2>
              <p className="muted small">Matched against a built-in list of common Unreal errors, most serious first. Start with the first one.</p>
              <div className="ue-issues">
                {a.hits.map((h) => (
                  <IssueCard key={h.issue.id} h={h} />
                ))}
              </div>
            </section>
          )}

          <section className="panel">
            <h2>Lines that matter</h2>
            <nav className="chips" aria-label="Show">
              {(["problems", "fatal", "error", "stack", "warning"] as Filter[]).map((f) => {
                const n = f === "problems" ? problems + a.counts.stack : a.counts[f];
                return (
                  <button key={f} type="button" className={filter === f ? "chip on" : "chip"} disabled={!n} onClick={() => setFilter(f)}>
                    {f === "problems" ? "Crash, errors and stack" : SEV_LABEL[f]} <span>{n}</span>
                  </button>
                );
              })}
            </nav>
            {shown.length ? (
              <ol className="ue-lines">
                {shown.map((l) => (
                  <Line key={l.n} l={l} first={l.n === a.firstProblem} />
                ))}
              </ol>
            ) : (
              <p className="muted">
                {problems || a.counts.warning ? "Nothing in this view." : "No errors, warnings or crash lines found. If the build failed, paste the full output, not just the Error List."}
              </p>
            )}
            {(Object.keys(a.counts) as Severity[]).some((s) => a.counts[s] > MAX_SHOWN) && (
              <p className="muted small-note">Showing the first {MAX_SHOWN.toLocaleString("en-US")} lines of each kind (plus every known-issue line).</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
