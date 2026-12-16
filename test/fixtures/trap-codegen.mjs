// Test preload: reports runtime code generation. It wraps the Function constructor and the
// async, generator and async-generator function constructors (also reached as
// `(() => {}).constructor`), and global eval. Each hit prints a marker to stderr.
const mark = () => process.stderr.write("LINKVET_TEST_CODEGEN\n");
const trap = (Ctor) =>
  new Proxy(Ctor, {
    construct(target, args) { mark(); return Reflect.construct(target, args); },
    apply(target, self, args) { mark(); return Reflect.apply(target, self, args); },
  });
const kinds = [function () {}, async function () {}, function* () {}, async function* () {}];
for (const fn of kinds) {
  const proto = Object.getPrototypeOf(fn);
  const wrapped = trap(proto.constructor);
  Object.defineProperty(proto, "constructor", { value: wrapped, writable: true, configurable: true });
  if (proto.constructor.name === "Function" || fn === kinds[0]) globalThis.Function = wrapped;
}
const realEval = globalThis.eval;
globalThis.eval = (code) => { mark(); return realEval(code); };
