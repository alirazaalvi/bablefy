import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LOCALE_RE, localeName } from "@/lib/locales";

/** An optional name of one's own for the language being added; the standard name, when there is one, is the default. */
export function LanguageNameField({
  code,
  value,
  onChange,
}: {
  code: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const typed = code.trim();
  if (!LOCALE_RE.test(typed)) return null;
  const standard = localeName(typed);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Language name (optional)</Label>
      <Input
        id={id}
        maxLength={60}
        placeholder={standard === typed ? "Give this language a name" : standard}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
