import { Button } from "@/components/ui/button";

export function LoadingNote({ children }: { children: string }) {
  return (
    <p role="status" className="py-6 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4">
      <p className="text-sm text-destructive">{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
