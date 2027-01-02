"use client";

import { endpoints } from "@hireflow/shared";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/features/auth";
import { errorMessage } from "@/lib/use-api-data";

export function NoteForm({
  sessionId,
  questionId,
  label,
  about,
  onSaved,
}: {
  sessionId: string;
  questionId: string | null;
  label: string;
  /** The question, read out by screen readers so that the many note fields differ. */
  about?: string;
  onSaved: () => void;
}) {
  const { api } = useAuth();
  const id = useId();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api(endpoints.addNote, {
        params: { sessionId },
        body: { questionId, text: text.trim() },
      });
      setText("");
      onSaved();
    } catch (failure) {
      // The text stays in the field, so nothing typed during an interview is lost.
      setError(errorMessage(failure));
    }
    setPending(false);
  };

  return (
    <form onSubmit={(event) => void save(event)} className="max-w-prose space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        value={text}
        maxLength={10_000}
        aria-describedby={about ? `${id}-about` : undefined}
        onChange={(event) => setText(event.target.value)}
      />
      {about && (
        <span id={`${id}-about`} className="sr-only">
          Question: {about}
        </span>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" size="sm" variant="outline" disabled={pending || text.trim() === ""}>
        {pending ? "Saving…" : "Save note"}
      </Button>
    </form>
  );
}
