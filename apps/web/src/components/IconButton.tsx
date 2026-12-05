import type { ButtonHTMLAttributes, Ref } from "react";
import "./iconButton.css";

const PATHS = {
  plus: "M8 3v10M3 8h10",
  trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8h5.8l.6-8M7 7v3.5M9 7v3.5",
  close: "M4 4l8 8M12 4l-8 8",
  pencil: "M10.5 3.5l2 2M3 13l.6-2.6 7-7 2 2-7 7L3 13z",
};

export function IconButton({
  icon,
  label,
  className = "",
  ref,
  ...rest
}: { icon: keyof typeof PATHS; label: string; ref?: Ref<HTMLButtonElement> } & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "aria-label" | "title"
>) {
  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      className={`icon-button ${className}`.trim()}
      aria-label={label}
      data-tooltip={label}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        <path
          d={PATHS[icon]}
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
    </button>
  );
}
