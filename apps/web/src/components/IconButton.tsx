import type { ButtonHTMLAttributes, Ref } from "react";
import { IconTooltip, useIconTooltip } from "./IconTooltip";
import "./iconButton.css";

const PATHS = {
  plus: "M8 3v10M3 8h10",
  trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8h5.8l.6-8M7 7v3.5M9 7v3.5",
  play: "M5 3l8 5-8 5V3z",
  stop: "M4 4h8v8H4V4z",
  copy: "M5.5 5.5h7v7h-7v-7zM3.5 10.5v-7h7",
  chevron: "M6 3.5L10.5 8 6 12.5",
  refresh: "M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3",
  close: "M4 4l8 8M12 4l-8 8",
  pencil: "M10.5 3.5l2 2M3 13l.6-2.6 7-7 2 2-7 7L3 13z",
  gear: "M6.7 2h2.6l.4 1.7 1.4.8 1.7-.5 1.3 2.2-1.2 1.3v1l1.2 1.3-1.3 2.2-1.7-.5-1.4.8-.4 1.7H6.7l-.4-1.7-1.4-.8-1.7.5-1.3-2.2 1.2-1.3v-1L1.9 6.2 3.2 4l1.7.5 1.4-.8L6.7 2zM10 8a2 2 0 1 0-4 0 2 2 0 0 0 4 0z",
};

function Icon({ icon }: { icon: keyof typeof PATHS }) {
  return (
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
  );
}

export function IconButton({
  icon,
  label,
  text,
  tooltipSuppressed = false,
  className = "",
  disabled,
  ref,
  ...rest
}: {
  icon: keyof typeof PATHS;
  label: string;
  text?: string;
  tooltipSuppressed?: boolean;
  ref?: Ref<HTMLButtonElement>;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "title" | "children">) {
  const tooltip = useIconTooltip<HTMLButtonElement>(disabled || tooltipSuppressed, rest);
  return (
    <>
      <button
        ref={ref}
        type="button"
        {...rest}
        {...tooltip.anchorEvents}
        disabled={disabled}
        className={`icon-button${text ? " icon-button-with-label" : ""}${icon === "chevron" ? " icon-button-chevron" : ""} ${className}`.trim()}
        aria-label={label}
        data-tooltip={label}
      >
        <span className="icon-button-glyph">
          <Icon icon={icon} />
        </span>
        {text && <span>{text}</span>}
      </button>
      {tooltip.anchor && (
        <IconTooltip
          anchor={tooltip.anchor}
          label={label}
          dismiss={tooltip.dismiss}
          onHoverChange={tooltip.onHoverChange}
        />
      )}
    </>
  );
}

export function IconSummary({ icon, label }: { icon: keyof typeof PATHS; label: string }) {
  const tooltip = useIconTooltip<HTMLElement>();
  return (
    <>
      <summary className="icon-button" aria-label={label} data-tooltip={label} {...tooltip.anchorEvents}>
        <span className="icon-button-glyph">
          <Icon icon={icon} />
        </span>
      </summary>
      {tooltip.anchor && (
        <IconTooltip
          anchor={tooltip.anchor}
          label={label}
          dismiss={tooltip.dismiss}
          onHoverChange={tooltip.onHoverChange}
        />
      )}
    </>
  );
}
