import type { JobRequirement } from "@hireflow/shared";
import type { ReactNode } from "react";
import { CATEGORY_LABEL, IMPORTANCE_LABEL } from "./job-detail";

/** One requirement with the passage it came from. `children` are the recruiter's actions. */
export function Requirement({
  requirement,
  children,
}: {
  requirement: Omit<JobRequirement, "description"> & { description: string | null };
  children?: ReactNode;
}) {
  const { label, description, category, importance, sourceExcerpt } = requirement;
  return (
    <li className="space-y-3 px-4 py-4 [overflow-wrap:anywhere] sm:px-5">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">{label}</h3>
        <p className="text-[13px] leading-[19px] text-muted-foreground">
          <span className="font-medium text-foreground">{IMPORTANCE_LABEL[importance]}</span>
          {" · "}
          {CATEGORY_LABEL[category]}
        </p>
        {description !== null && <p className="text-sm">{description}</p>}
      </div>
      <figure className="space-y-1 rounded-md border bg-muted px-3 py-2.5">
        <figcaption className="text-[13px] leading-[19px] text-muted-foreground">
          From the job description
        </figcaption>
        <blockquote className="font-serif text-base leading-[25px] whitespace-pre-line">
          {sourceExcerpt}
        </blockquote>
      </figure>
      {children}
    </li>
  );
}
