// Preload for executable hook tests: every system DNS lookup hangs forever and
// is counted, so the test can show the hook answers at its deadline without
// waiting for a lookup that cannot be cancelled. No network is used.
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";

globalThis.__linkvetLookups = 0;
dns.promises.lookup = () => {
  globalThis.__linkvetLookups += 1;
  process.stderr.write("hang-dns: lookup started\n");
  return new Promise(() => undefined);
};
dns.lookup = () => {
  process.stderr.write("hang-dns: lookup started\n");
};
syncBuiltinESMExports();
