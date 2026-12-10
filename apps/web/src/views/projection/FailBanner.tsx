import { fmtMoney } from "./fmt";

interface FailSummary {
  success: boolean;
  failureAge?: number;
  worstShortfallAge?: number;
  finalNetWorth?: number;
}

/**
 * Run-out banner (first-class outcome, spec §7): names the failure age and the worst
 * shortfall age, and anchors the browser to the failing year's table row.
 */
export function FailBanner({
  summary,
  terminalAge,
  onJump,
}: {
  summary: FailSummary;
  /** Last simulated age; used when the run failed only on negative final net worth. */
  terminalAge?: number;
  onJump?: (age: number) => void;
}) {
  const noShortfall = summary.failureAge === undefined;
  const failureAge = summary.failureAge ?? terminalAge;
  const worstAge = summary.worstShortfallAge;
  const jump = () => {
    if (failureAge === undefined) return;
    if (onJump) {
      onJump(failureAge);
      return;
    }
    const row = document.getElementById(`projection-year-${failureAge}`);
    if (row && typeof (row as { scrollIntoView?: () => void }).scrollIntoView === "function") {
      row.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };
  return (
    <p role="status" className="fail-banner">
      {noShortfall ? (
        <strong>
          Plan ends with negative net worth ({fmtMoney(summary.finalNetWorth)})
          {terminalAge !== undefined && <> at age {terminalAge}</>}
        </strong>
      ) : (
        <strong>Plan fails at age {failureAge ?? "unknown"}</strong>
      )}
      {worstAge !== undefined && <> — worst shortfall at age {worstAge}</>}{" "}
      <span className="hint">The remaining years still run.</span>
      {failureAge !== undefined && (
        <>
          {" "}
          <button type="button" onClick={jump}>
            {noShortfall ? "Jump to final year" : "Jump to failing year"}
          </button>
        </>
      )}
    </p>
  );
}
