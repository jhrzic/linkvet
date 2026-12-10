// LinkVet plugin replacement for @modelcontextprotocol/sdk/dist/esm/validation/ajv-provider.js.
// Written by scripts/build-plugin.mjs in place of the upstream file; every other vendored
// file is copied unchanged from npm.
//
// The upstream provider compiles JSON Schemas into code with ajv (new Function). The SDK's
// Server uses this validator only to check a client's answer to an elicitation request.
// LinkVet's MCP server never sends one, so this stand-in validates nothing and rejects
// every input: if the code path were ever reached, it fails closed.
export class AjvJsonSchemaValidator {
    getValidator(_schema) {
        return () => ({
            valid: false,
            data: undefined,
            errorMessage: "JSON Schema validation is not available in the LinkVet plugin.",
        });
    }
}
