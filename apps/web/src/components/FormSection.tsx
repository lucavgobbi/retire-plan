import type { ReactNode, Ref } from "react";
import "./formSection.css";

type FormSectionProps = {
  title: string;
  description: string;
  children: ReactNode;
  className?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  detailsRef?: Ref<HTMLDetailsElement>;
  onToggle?: () => void;
};

/** Shared card and disclosure framing for settings and scenario forms. */
export function FormSection({
  title,
  description,
  children,
  className = "",
  collapsible = false,
  defaultOpen = false,
  detailsRef,
  onToggle,
}: FormSectionProps) {
  const classes = `form-section${className ? ` ${className}` : ""}`;
  const heading = (
    <>
      <span className="form-section-title">{title}</span>
      <span className="form-section-description">{description}</span>
    </>
  );
  const content = <div className="form-section-content">{children}</div>;

  if (collapsible) {
    return (
      <details
        ref={detailsRef}
        className={`${classes} form-section-disclosure`}
        aria-label={title}
        open={defaultOpen ? true : undefined}
        onToggle={onToggle}
      >
        <summary className="disclosure-heading">
          {heading}
          <span className="disclosure-chevron" aria-hidden="true">
            ›
          </span>
        </summary>
        {content}
      </details>
    );
  }

  return (
    <section className={`${classes} item-surface`} aria-label={title}>
      <header className="section-heading">
        <div>
          <h3>{title}</h3>
          <p>{description}</p>
        </div>
      </header>
      {content}
    </section>
  );
}
