/** Option parsing for `npx` and `pnpx` that both the target extractor and the hook policy need. */
/** `npx -c cmd`, `--call cmd` or `--call=cmd` before the command name. */
export function npxCallsCommand(words) {
    for (let i = 0; i < words.length; i += 1) {
        const word = words[i];
        if (word === "--" || !word.startsWith("-"))
            return false;
        if (word === "-c" || word === "--call" || word.startsWith("--call="))
            return true;
        if (word === "-p" || word === "--package")
            i += 1;
    }
    return false;
}
/**
 * Values of npx's `--package`/`-p` options, read up to the command name (later words belong to the
 * command). Covers `--package=x`, `--package x`, `-p x` and `-px`, repeated any number of times.
 */
export function npxPackageOptions(words) {
    const out = [];
    for (let i = 0; i < words.length; i += 1) {
        const word = words[i];
        if (word === "--")
            break;
        if (!word.startsWith("-"))
            break;
        if (word.startsWith("--package=")) {
            if (word.length > "--package=".length)
                out.push(word.slice("--package=".length));
            continue;
        }
        if (word === "--package" || word === "-p") {
            const value = words[i + 1];
            if (value !== undefined && !value.startsWith("-"))
                out.push(value);
            i += 1;
            continue;
        }
        if (word.startsWith("-p") && !word.startsWith("--") && word.length > 2) {
            out.push(word.slice(2).replace(/^=/, ""));
        }
    }
    return out;
}
