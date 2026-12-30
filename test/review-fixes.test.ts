import { describe, expect, it } from "vitest";

import { checkLink } from "../src/engine.js";
import { jsonResponse, testDeps, textResponse, toUrl } from "./helpers.js";

describe("domain endings without RDAP", () => {
  const rdap = (body: unknown): typeof fetch => async (input) =>
    toUrl(input).hostname === "rdap.org" ? jsonResponse(body, 404) : textResponse("ok");

  it("does not call a .sh domain unregistered", async () => {
    const report = await checkLink("https://bun.sh/", testDeps({ fetch: rdap({ title: "No RDAP service is available for this resource" }) }));
    expect(report.signals.map((signal) => signal.id)).not.toContain("url.unregistered-domain");
    expect(report.notes.join(" ")).toMatch(/Domain age is unknown/);
  });

  it("still reports a registry 404 as unregistered", async () => {
    const report = await checkLink("https://example.com/", testDeps({ fetch: rdap({ errorCode: 404 }) }));
    expect(report.signals.map((signal) => signal.id)).toContain("url.unregistered-domain");
  });
});
