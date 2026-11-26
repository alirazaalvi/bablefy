import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";

/** Says plainly that AI is at work, where it is (EU AI Act, Article 50(1) and (5)). */
export function AiNotice({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-xs text-muted-foreground" role="note">
      <Sparkles className="mt-0.5 size-3.5 shrink-0 text-ai" aria-hidden />
      <span>
        {children}{" "}
        <Link to="/ai-transparency" className="underline hover:text-foreground">
          How AI is used here
        </Link>
      </span>
    </p>
  );
}
