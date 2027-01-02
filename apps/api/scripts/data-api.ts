export interface DataApiAnswer {
  status: number;
  body: unknown;
}

/**
 * What an answer from Supabase's Data API proves. It can prove that the API is on,
 * but never that it is off: Supabase does not document the answer for that. In January
 * 2027 it was PGRST002, which also means that the API cannot load its schema.
 */
export function readDataApi(answer: DataApiAnswer | null): { isOn: boolean; detail: string } {
  if (!answer) return { isOn: false, detail: "It did not answer" };
  const { status, body } = answer;
  const value = body && typeof body === "object" && "code" in body ? body.code : undefined;
  const code = typeof value === "string" && /^PGRST\w{3}$/.test(value) ? value : undefined;
  const detail = `It answered ${status}${code ? ` ${code}` : ""}`;
  // PGRST000 to PGRST003 are about its connection. Any other code comes from a working API.
  return { isOn: (status >= 200 && status < 300) || (!!code && !code.startsWith("PGRST00")), detail };
}
