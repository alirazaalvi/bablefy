// Tiny argument parser: `command [positionals] --flag value --bool --flag=value`. No dependencies.
const BOOLEAN = new Set([
  "help",
  "version",
  "all",
  "overwrite",
  "translations",
  "dry-run",
  "force",
  "include-source",
  "json",
  "quiet",
  "strict",
  "pseudo",
  "no-cache",
  "include-outdated",
]);

export function parseArgs(argv) {
  const out = { command: null, positionals: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") out.flags.help = true;
    else if (a === "-v") out.flags.version = true;
    else if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = (eq < 0 ? a.slice(2) : a.slice(2, eq)).trim();
      if (!name) throw new UsageError("Unexpected --");
      if (eq >= 0) out.flags[name] = a.slice(eq + 1);
      else if (BOOLEAN.has(name)) out.flags[name] = true;
      else {
        const next = argv[++i];
        if (next === undefined || next.startsWith("--"))
          throw new UsageError(`--${name} needs a value`);
        out.flags[name] = next;
      }
    } else if (out.command === null) out.command = a;
    else out.positionals.push(a);
  }
  return out;
}

export class UsageError extends Error {}
export class CliError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}
