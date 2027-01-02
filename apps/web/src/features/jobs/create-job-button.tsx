"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { discardDraft } from "./create-job-draft";

/** Opens the create-job form: empty, unless an earlier request may have created a job. */
export function CreateJobButton() {
  return (
    <Button asChild className="h-11">
      <Link href="/jobs/new" onNavigate={() => discardDraft()}>
        <Plus aria-hidden />
        Create Job
      </Link>
    </Button>
  );
}
