// Emits every generated SDK file. `run.ts` writes them; a unit test checks the committed files are current.
import { operations } from "./model";
import { csharp } from "./csharp";
import { go } from "./go";
import { java } from "./java";
import { php } from "./php";
import { python } from "./python";
import { ruby } from "./ruby";

/** Relative path (from the repository root) -> file contents. */
export function generateAll(): Record<string, string> {
  const ops = operations();
  return {
    "sdk/python/bablefy/client.py": python(ops),
    "sdk/ruby/lib/bablefy.rb": ruby(ops),
    "sdk/java/src/main/java/dev/bablefy/Bablefy.java": java(ops),
    "sdk/go/client.go": go(ops),
    "sdk/php/src/Client.php": php(ops),
    "sdk/dotnet/src/BablefyClient.cs": csharp(ops),
  };
}
