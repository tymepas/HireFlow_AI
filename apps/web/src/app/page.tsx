"use client";

import { redirect } from "next/navigation";
import { RequireAuth } from "@/features/auth";

/** Has no content of its own: RequireAuth sends visitors to sign-in, and members go to the dashboard. */
export default function HomePage() {
  return <RequireAuth>{() => redirect("/dashboard")}</RequireAuth>;
}
