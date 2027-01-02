import { EVIDENCE_STATE_INFO, EvidenceStateSchema } from "@hireflow/shared";
import { FileSearch } from "lucide-react";
import Link from "next/link";
import { ApiStatus } from "@/components/api-status";
import { Button } from "@/components/ui/button";

export default function HomePage() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-4xl flex-col px-5 sm:px-8">
      <header className="flex items-center gap-2 py-6">
        <FileSearch aria-hidden className="size-5 text-accent-foreground" />
        <span className="font-semibold tracking-tight">HireFlow AI</span>
        <Button asChild variant="outline" size="sm" className="ml-auto">
          <Link href="/sign-in">Sign in</Link>
        </Button>
      </header>

      <main className="flex-1 space-y-14 py-10 sm:py-16">
        <section className="max-w-2xl space-y-4">
          <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            See what the evidence shows, and what to ask next
          </h1>
          <p className="text-muted-foreground sm:text-lg">
            HireFlow maps resumes and interview notes to job requirements, with a source for every
            claim. Recruiters make every hiring decision.
          </p>
        </section>

        <section aria-labelledby="states" className="space-y-4">
          <h2 id="states" className="text-lg font-semibold tracking-tight">
            How evidence is described
          </h2>
          <dl className="divide-y rounded-lg border bg-card">
            {EvidenceStateSchema.options.map((state) => (
              <div key={state} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[9rem_1fr]">
                <dt className="font-medium">{EVIDENCE_STATE_INFO[state].label}</dt>
                <dd className="text-muted-foreground">{EVIDENCE_STATE_INFO[state].meaning}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-muted-foreground">
            When sources disagree, HireFlow flags the conflict and shows both passages. Suggested
            changes take effect only after a recruiter approves them.
          </p>
        </section>

        <section aria-labelledby="development" className="space-y-4">
          <h2 id="development" className="text-lg font-semibold tracking-tight">
            Development status
          </h2>
          <p className="text-sm text-muted-foreground">
            This is the project foundation. You can sign in, but jobs, candidates and
            interviews are not available yet.
          </p>
          <ApiStatus />
        </section>
      </main>
    </div>
  );
}
