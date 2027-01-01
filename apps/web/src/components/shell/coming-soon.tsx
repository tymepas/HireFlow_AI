/** Temporary page body. Delete it once every screen is built. */
export function ComingSoon({ children }: { children: string }) {
  return (
    <section className="rounded-lg border bg-card p-5 shadow-xs">
      <h2 className="text-[17px] leading-6 font-semibold">Not built yet</h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">{children}</p>
    </section>
  );
}
