import { PRODUCT_NAME } from "./brand.js";
import { packageArgs, shellWords } from "./parse.js";

/** Split a shell command on `&&`, `||`, `;`, and newlines. Pipes stay in one segment. */
export function shellSegments(command: string): string[] {
  return command.split(/\s*(?:&&|\|\||;)\s*|\n/).map((segment) => segment.trim()).filter(Boolean);
}

/** Pull clone, install, and piped-shell targets out of a shell command. Returns strings `parseTarget` understands. */
export function extractTargetsFromShell(command: string): string[] {
  const targets: string[] = [];
  for (const trimmed of shellSegments(command)) {
    if (/\b(curl|wget)\b/i.test(trimmed) && /\|\s*(?:ba|z)?sh\b/i.test(trimmed)) {
      targets.push(trimmed);
      continue;
    }
    const words = shellWords(trimmed);
    while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift();
    if (words[0] === "sudo") words.shift();
    const bin = words[0];
    const sub = words[1];
    if (!bin) continue;
    if (bin === "git" && sub === "clone") {
      const url = firstRepoArg(words.slice(2));
      if (url) targets.push(url);
      continue;
    }
    if ((bin === "npm" || bin === "pnpm" || bin === "yarn") && sub && ["install", "i", "add"].includes(sub)) {
      const specs = packageArgs(words.slice(2));
      if (specs.length > 0) targets.push(`${bin} ${sub} ${specs.join(" ")}`);
      continue;
    }
    if ((bin === "npx" || bin === "pnpx") && words.length > 1) {
      const specs = packageArgs(words.slice(1)).filter((spec) => spec !== PRODUCT_NAME);
      if (specs[0]) targets.push(`npx ${specs[0]}`);
      continue;
    }
    if ((bin === "pip" || bin === "pip3") && sub === "install") {
      const specs = packageArgs(words.slice(2));
      if (specs.length > 0) targets.push(`${bin} install ${specs.join(" ")}`);
    }
  }
  return [...new Set(targets)];
}

function firstRepoArg(words: string[]): string | null {
  const args: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    if (word.startsWith("-")) {
      if (["--branch", "-b", "--depth", "--origin"].includes(word)) i += 1;
      continue;
    }
    args.push(word);
  }
  return args[0] ?? null;
}
