import { fixtureIds } from "@hireflow/shared/fixtures";
import type { FakeUser } from "./fake-supabase.js";

/** Test-only accounts that exist in the local stand-in and nowhere else. */
export const testUsers = {
  /** Member of the fixture workspace. */
  recruiter: {
    id: fixtureIds.reviewer,
    email: "recruiter@example.com",
    password: "test-recruiter-password",
  },
  /** Member of a different workspace only. */
  outsider: {
    id: "00000010-0000-4000-8000-000000000002",
    email: "outsider@example.com",
    password: "test-outsider-password",
  },
  /** Can sign in, but belongs to no workspace. */
  newcomer: {
    id: "00000010-0000-4000-8000-000000000003",
    email: "newcomer@example.com",
    password: "test-newcomer-password",
  },
} satisfies Record<string, FakeUser>;
