"use client";

import { RefreshCw, ServerCrash } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Empty className="mt-12 rounded-2xl border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ServerCrash />
        </EmptyMedia>
        <EmptyTitle>אירעה שגיאה</EmptyTitle>
        <EmptyDescription>
          לא הצלחנו לטעון את הנתונים. ייתכן שיש בעיה בחיבור למסד הנתונים.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={reset}>
          <RefreshCw />
          נסה שוב
        </Button>
        {error.digest && (
          <p className="text-xs text-muted-foreground" dir="ltr">
            {error.digest}
          </p>
        )}
      </EmptyContent>
    </Empty>
  );
}
