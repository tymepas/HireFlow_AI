"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "./auth-provider";

export function SignInForm({ returnPath, expired }: { returnPath: string; expired: boolean }) {
  const { state, signIn } = useAuth();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // The destination handles the "error" and "no workspace" cases.
  const hasSession = state.status === "signed_in" || state.status === "error";
  useEffect(() => {
    if (hasSession) router.replace(returnPath);
  }, [hasSession, returnPath, router]);

  if (state.status === "not_configured") {
    return <p className="text-sm">Sign-in is not set up for this site.</p>;
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setMessage(null);
    setMessage(await signIn(String(form.get("email")).trim(), String(form.get("password"))));
    setPending(false);
  };

  return (
    // method="post" keeps the password out of the address bar if JavaScript fails to load.
    <form method="post" onSubmit={submit} className="space-y-4">
      {expired && !message && (
        <p role="status" className="text-sm text-muted-foreground">
          Your session has ended. Sign in again to continue.
        </p>
      )}
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="username" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      <Button
        type="submit"
        className="w-full"
        disabled={pending || hasSession || state.status === "loading"}
      >
        {pending || hasSession ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
