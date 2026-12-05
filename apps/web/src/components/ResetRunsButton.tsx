import { useId } from "react";
import { IconButton } from "./IconButton";

export function ResetRunsButton({ onReset }: { onReset: () => void }) {
  const hintId = useId();
  return (
    <>
      <span id={hintId} className="projection-visually-hidden">
        Clears generated runs and results only; your plan, scenarios, base settings and preferences are kept.
      </span>
      <IconButton
        icon="refresh"
        label="Reset runs"
        className="icon-button-danger"
        aria-describedby={hintId}
        onClick={onReset}
      />
    </>
  );
}
