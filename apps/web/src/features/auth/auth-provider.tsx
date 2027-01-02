"use client";

import {
  endpoints,
  type AuthUser,
  type CurrentUser,
  type EndpointContract,
  type Workspace,
} from "@hireflow/shared";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ApiRequestError,
  apiRequest,
  type ApiRequestOptions,
  type ApiResponse,
} from "@/lib/api-client";
import { signInErrorMessage } from "./sign-in-error";
import { getSupabase } from "./supabase";

export type AuthState =
  | { status: "loading" }
  /** This deployment has no Supabase settings. */
  | { status: "not_configured" }
  | { status: "signed_out"; expired: boolean }
  /** Signed in, but the API could not confirm who the user is. */
  | { status: "error"; message: string }
  /** `workspace` is null when nobody has given this user access yet. */
  | { status: "signed_in"; user: AuthUser; workspace: Workspace | null };

/** Calls the API as the signed-in user, in their current workspace. */
export type ApiCaller = <const C extends EndpointContract>(
  contract: C,
  options?: Omit<ApiRequestOptions<C>, "accessToken" | "workspaceId">,
) => Promise<ApiResponse<C>>;

export interface Auth {
  state: AuthState;
  api: ApiCaller;
  /** Resolves to a message to show, or null on success. */
  signIn: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<string | null>;
  /** Loads the user again after `status: "error"`. */
  retry: () => void;
}

const AuthContext = createContext<Auth | null>(null);

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth must be used inside <AuthProvider>");
  return auth;
}

type Session = { status: "loading" } | { status: "none"; expired: boolean } | { status: "active"; userId: string };
type Profile = { userId: string; attempt: number } & (
  | { data: CurrentUser }
  | { message: string }
);

const sessionEnded = () =>
  new ApiRequestError("UNAUTHENTICATED", "Your session has ended. Sign in again", 401);

/**
 * Sends the current access token. If the API refuses it, refreshes the session
 * once and retries. If that fails too, ends the session.
 */
async function callAsUser<const C extends EndpointContract>(
  contract: C,
  options: ApiRequestOptions<C>,
): Promise<ApiResponse<C>> {
  const supabase = getSupabase();
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
  if (!supabase || !data.session) throw sessionEnded();
  try {
    return await apiRequest(contract, { ...options, accessToken: data.session.access_token });
  } catch (error) {
    if (!(error instanceof ApiRequestError) || error.code !== "UNAUTHENTICATED") throw error;
  }

  const refreshed = await supabase.auth.refreshSession();
  if (refreshed.data.session) {
    const accessToken = refreshed.data.session.access_token;
    return apiRequest(contract, { ...options, accessToken });
  }
  // A network failure should not sign anyone out.
  if (refreshed.error?.name === "AuthRetryableFetchError") {
    throw new ApiRequestError("AUTH_UNAVAILABLE", "Could not renew your session. Try again");
  }
  await supabase.auth.signOut({ scope: "local" });
  throw sessionEnded();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const supabase = getSupabase();
  const [session, setSession] = useState<Session>({ status: "loading" });
  const [profile, setProfile] = useState<Profile | null>(null);
  const [attempt, setAttempt] = useState(0);
  const signingOut = useRef(false);

  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((event, current) => {
      if (current) {
        const userId = current.user.id;
        // Token refreshes keep the same user, so nothing needs to re-render.
        setSession((old) =>
          old.status === "active" && old.userId === userId ? old : { status: "active", userId },
        );
        return;
      }
      setSession({ status: "none", expired: event === "SIGNED_OUT" && !signingOut.current });
      setProfile(null);
      signingOut.current = false;
    });
    return () => data.subscription.unsubscribe();
  }, [supabase]);

  const userId = session.status === "active" ? session.userId : null;
  useEffect(() => {
    if (!userId) return;
    let current = true;
    const finish = (result: { data: CurrentUser } | { message: string }) => {
      if (current) setProfile({ userId, attempt, ...result });
    };
    callAsUser(endpoints.getCurrentUser, {})
      .then((data) => finish({ data }))
      .catch((error: unknown) =>
        finish({ message: error instanceof ApiRequestError ? error.message : "Something went wrong" }),
      );
    return () => {
      current = false;
    };
  }, [userId, attempt]);

  const state = useMemo<AuthState>(() => {
    if (!supabase) return { status: "not_configured" };
    if (session.status === "loading") return { status: "loading" };
    if (session.status === "none") return { status: "signed_out", expired: session.expired };
    // Ignore a result for an earlier user or attempt.
    if (profile?.userId !== session.userId || profile.attempt !== attempt) {
      return { status: "loading" };
    }
    if ("message" in profile) return { status: "error", message: profile.message };
    const { user, workspaces } = profile.data;
    return { status: "signed_in", user, workspace: workspaces[0] ?? null };
  }, [supabase, session, profile, attempt]);

  const workspaceId = state.status === "signed_in" ? state.workspace?.id : undefined;
  const api = useCallback<ApiCaller>(
    (contract, options) =>
      callAsUser(contract, { ...options, ...(workspaceId ? { workspaceId } : {}) }),
    [workspaceId],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (!supabase) return "Sign-in is not set up for this site.";
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      return error ? signInErrorMessage(error) : null;
    },
    [supabase],
  );

  const signOut = useCallback(async () => {
    signingOut.current = true;
    // "local" ends this browser's session only, not the user's other devices.
    const { error } = (await supabase?.auth.signOut({ scope: "local" })) ?? { error: null };
    if (!error) return null;
    signingOut.current = false;
    return "Could not sign out. Check your connection and try again.";
  }, [supabase]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);

  const auth = useMemo(
    () => ({ state, api, signIn, signOut, retry }),
    [state, api, signIn, signOut, retry],
  );
  return <AuthContext value={auth}>{children}</AuthContext>;
}
