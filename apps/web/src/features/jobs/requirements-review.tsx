"use client";

import {
  RequirementCategorySchema,
  RequirementImportanceSchema,
  type ApproveRequirementsBody,
  type JobRequirement,
} from "@hireflow/shared";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  approvalRequest,
  isCorrected,
  isRemoved,
  missingText,
  wordingOf,
  type Decision,
  type Review,
  type Wording,
} from "./approve-job";
import { CATEGORY_LABEL, IMPORTANCE_LABEL } from "./job-detail";
import { Requirement } from "./requirement-item";

/**
 * Lets a recruiter correct or remove requirements, and then approve the rest. Nothing is
 * saved before that. Give it a `reviewKey`, so that other requirements start a new review.
 */
export function RequirementsReview({
  requirements,
  problems,
  isApproving,
  isBlocked,
  onApprove,
}: {
  /** In the order to show them. */
  requirements: readonly JobRequirement[];
  /** What the API said about single requirements, by their IDs. */
  problems: Readonly<Record<string, string>>;
  isApproving: boolean;
  /** True while something else is going on, or when the job must be read again first. */
  isBlocked: boolean;
  onApprove: (request: ApproveRequirementsBody) => void;
}) {
  const [review, setReview] = useState<Review>({});
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const [missing, setMissing] = useState<Readonly<Record<string, string>>>({});
  const isLocked = isApproving || isBlocked;

  const decide = (id: string, decision: Decision | null) =>
    setReview(({ [id]: _old, ...rest }) => (decision ? { ...rest, [id]: decision } : rest));
  const edit = (id: string, isOpen: boolean) =>
    setEditing((old) => new Set(isOpen ? [...old, id] : [...old].filter((other) => other !== id)));

  const kept = requirements.filter(({ id }) => !isRemoved(review, id));
  const removed = requirements.length - kept.length;
  const corrected = kept.filter((item) => isCorrected(review, item)).length;
  const approve = () => {
    const found = missingText(kept, review);
    setMissing(found);
    if (Object.keys(found).length === 0) onApprove(approvalRequest(requirements, review));
  };

  return (
    <>
      <ul className="divide-y">
        {requirements.map((requirement) => {
          const { id, label } = requirement;
          const actions = { name: label, isLocked };
          if (isRemoved(review, id)) {
            return (
              <li key={id} className="space-y-3 bg-muted px-4 py-4 [overflow-wrap:anywhere] sm:px-5">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-muted-foreground line-through">{label}</h3>
                  <p className="text-[13px] leading-[19px] text-muted-foreground">
                    Will be removed when you approve.
                  </p>
                </div>
                <Problem text={problems[id]} />
                <Actions {...actions} isRemoved onRemove={() => decide(id, null)} />
              </li>
            );
          }
          const wording = wordingOf(review, requirement);
          const isChanged = isCorrected(review, requirement);
          const problem = missing[id] ?? problems[id];
          const buttons = (
            <Actions
              {...actions}
              isEditing={editing.has(id)}
              onEdit={() => edit(id, !editing.has(id))}
              onRemove={() => {
                edit(id, false);
                decide(id, { removed: true });
              }}
              onUndo={isChanged ? () => decide(id, null) : undefined}
            />
          );
          return editing.has(id) ? (
            <li key={id} className="space-y-3 bg-row-selected px-4 py-4 sm:px-5">
              <WordingFields
                name={label}
                wording={wording}
                problem={problem}
                isLocked={isLocked}
                onChange={(changes) => decide(id, { removed: false, wording: { ...wording, ...changes } })}
              />
              {buttons}
            </li>
          ) : (
            <Requirement
              key={id}
              // The API writes the description again from the corrected passage.
              requirement={{ ...requirement, ...wording, description: isChanged ? null : requirement.description }}
            >
              {isChanged && (
                <p className="text-[13px] leading-[19px] font-medium text-accent-foreground">
                  Corrected by you. Not saved until you approve.
                </p>
              )}
              <Problem text={problem} />
              {buttons}
            </Requirement>
          );
        })}
      </ul>
      <div className="space-y-3 border-t px-4 py-4 sm:px-5">
        <p className="max-w-prose text-sm text-muted-foreground">
          {kept.length === 0 ? (
            "Keep at least one requirement to approve this job."
          ) : (
            <>
              <span className="font-medium text-foreground">
                {kept.length} to approve
                {corrected > 0 && `, ${corrected} corrected`}
                {removed > 0 && `, ${removed} to remove`}.
              </span>{" "}
              Compare the list with the job description first. After the approval it can no longer be
              changed here.
            </>
          )}
        </p>
        {/* Not `disabled`, which would take the keyboard focus away from the button. */}
        <Button
          type="button"
          aria-disabled={isLocked || kept.length === 0 ? true : undefined}
          className="h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          onKeyDown={(event) => {
            if (event.repeat && event.key === "Enter") event.preventDefault();
          }}
          onClick={(event) => {
            if (!isLocked && kept.length > 0 && event.detail <= 1) approve();
          }}
        >
          {isApproving
            ? "Approving…"
            : `Approve ${kept.length} ${kept.length === 1 ? "requirement" : "requirements"}`}
        </Button>
      </div>
    </>
  );
}

function Problem({ id, text }: { id?: string; text: string | undefined }) {
  return (
    text && (
      <p id={id} className="text-sm text-destructive">
        {text}
      </p>
    )
  );
}

/** Each button stays in place while its label changes, so that it keeps the keyboard focus. */
function Actions({
  name,
  isLocked,
  isRemoved = false,
  isEditing = false,
  onEdit,
  onRemove,
  onUndo,
}: {
  name: string;
  isLocked: boolean;
  isRemoved?: boolean;
  isEditing?: boolean;
  onEdit?: () => void;
  onRemove: () => void;
  onUndo?: (() => void) | undefined;
}) {
  const button = (text: string, onClick: () => void, variant: "outline" | "ghost" = "outline") => (
    <Button
      type="button"
      variant={variant}
      aria-label={`${text}: ${name}`}
      className="h-11"
      disabled={isLocked}
      onClick={onClick}
    >
      {text}
    </Button>
  );
  return (
    <div className="flex flex-wrap gap-2">
      {onEdit && button(isEditing ? "Done" : "Correct", onEdit)}
      {button(isRemoved ? "Keep" : "Remove", onRemove)}
      {onUndo && button("Undo changes", onUndo, "ghost")}
    </div>
  );
}

const SELECT = "h-11 w-full rounded-md border border-input bg-card px-3 text-sm disabled:opacity-50";

function WordingFields({
  name,
  wording,
  problem,
  isLocked,
  onChange,
}: {
  name: string;
  wording: Wording;
  problem: string | undefined;
  isLocked: boolean;
  onChange: (changes: Partial<Wording>) => void;
}) {
  const id = useId();
  const describedBy = (hint: string) => `${id}-${hint}${problem ? ` ${id}-problem` : ""}`;
  const hint = "text-[13px] leading-[19px] text-muted-foreground";
  return (
    <fieldset disabled={isLocked} className="space-y-4">
      <legend className="sr-only">Correct: {name}</legend>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-label`}>Requirement</Label>
        <Input
          id={`${id}-label`}
          value={wording.label}
          maxLength={200}
          aria-invalid={problem ? true : undefined}
          aria-describedby={describedBy("label-hint")}
          className="h-11 bg-card"
          onChange={(event) => onChange({ label: event.target.value })}
        />
        <p id={`${id}-label-hint`} className={hint}>
          Use the words of the passage below.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-importance`}>Importance</Label>
          <select
            id={`${id}-importance`}
            value={wording.importance}
            className={SELECT}
            onChange={(event) =>
              onChange({ importance: RequirementImportanceSchema.parse(event.target.value) })
            }
          >
            {RequirementImportanceSchema.options.map((value) => (
              <option key={value} value={value}>
                {IMPORTANCE_LABEL[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-category`}>Category</Label>
          <select
            id={`${id}-category`}
            value={wording.category}
            className={SELECT}
            onChange={(event) =>
              onChange({ category: RequirementCategorySchema.parse(event.target.value) })
            }
          >
            {RequirementCategorySchema.options.map((value) => (
              <option key={value} value={value}>
                {CATEGORY_LABEL[value]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-passage`}>Passage from the job description</Label>
        <Textarea
          id={`${id}-passage`}
          value={wording.sourceExcerpt}
          maxLength={2_000}
          aria-invalid={problem ? true : undefined}
          aria-describedby={describedBy("passage-hint")}
          className="font-serif md:text-base"
          onChange={(event) => onChange({ sourceExcerpt: event.target.value })}
        />
        <p id={`${id}-passage-hint`} className={hint}>
          Copy it from the description. The whole sentence or line around it is saved.
        </p>
      </div>
      <Problem id={`${id}-problem`} text={problem} />
    </fieldset>
  );
}
