// Imported first by the CLI, before any module that builds a zod schema.
//
// Zod can generate object parsers as code at run time (new Function). It decides when a
// schema is built, and the MCP SDK and the rule loader build theirs at import time, so the
// setting must be in place before those modules load. Interpreting is fast enough here, and
// the CLI, hook and MCP server then run without runtime code generation.
//
// The library entry (index.ts) does not import this, so it never changes zod's global
// settings in a program that embeds LinkVet.
import { z } from "../vendor/zod/index.js";
z.config({ jitless: true });
