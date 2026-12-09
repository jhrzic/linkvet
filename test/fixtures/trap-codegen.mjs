// Test preload: reports every construction or call of Function, which is runtime code generation.
const Original = globalThis.Function;
globalThis.Function = new Proxy(Original, {
  construct(target, args) { process.stderr.write("LINKVET_TEST_CODEGEN\n"); return Reflect.construct(target, args); },
  apply(target, self, args) { process.stderr.write("LINKVET_TEST_CODEGEN\n"); return Reflect.apply(target, self, args); },
});
