import type { ReactNode } from "react";

export function ViewHeader({
  eyebrow,
  title,
  description,
  headingId,
  meta,
}: {
  eyebrow: string;
  title: string;
  description: string;
  headingId?: string;
  meta?: ReactNode;
}) {
  return (
    <header className="view-header">
      <span className="eyebrow">{eyebrow}</span>
      <h1 id={headingId}>{title}</h1>
      <p>{description}</p>
      {meta && <p>{meta}</p>}
    </header>
  );
}
