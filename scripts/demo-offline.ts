/**
 * Offline demo of the built-in GitHub fixtures.
 *
 * Runs the same CLI formatter as `linkvet`, with the unit-test fixtures in
 * place of the network, and writes an asciinema v2 cast. Render the GIF with:
 *
 *   npx tsx scripts/demo-offline.ts
 *   agg --theme github-dark --font-size 16 --line-height 1.3 --fps-cap 12 \
 *     --last-frame-duration 2.5 docs/demo.cast docs/demo.gif
 *
 * `--print` writes the two reports to stdout and does not touch the cast.
 * The clock inside a check is the fixture clock (1 June 2026), so the text
 * does not change from one run to the next.
 */
import { writeFileSync } from "node:fs";

import { runCli } from "../src/cli.js";
import { goodRepo, maliciousRepo } from "../test/github-fixtures.js";
import { githubRouter, testDeps, type GithubFixture } from "../test/helpers.js";

const COLS = 120;
const ROWS = 30;

interface Scene {
  command: string;
  out: string;
  code: number;
  /** Lines of the report to show. The BS fixture's evidence is longer than the clip. */
  limit: number;
}

async function capture(link: string, fixture: GithubFixture): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await runCli(["node", "linkvet", link], {
    color: true,
    deps: testDeps({ fetch: githubRouter(fixture) }),
    stdout: (chunk) => {
      out += `${chunk}\n`;
    },
    stderr: (chunk) => {
      err += `${chunk}\n`;
    },
  });
  return { code, out: out.replace(/\n$/, ""), err };
}

function visibleLines(report: string, limit: number): string {
  const lines = report.split("\n");
  return lines.slice(0, Math.min(limit, lines.length)).join("\n");
}

async function scenes(): Promise<Scene[]> {
  const good = await capture("https://github.com/acme/good-lib", goodRepo());
  const bad = await capture("https://github.com/evil/free-photoshop", maliciousRepo());
  for (const scene of [good, bad]) {
    if (scene.err.trim()) throw new Error(scene.err.trim());
  }
  if (good.code !== 0) throw new Error(`expected exit 0 for the legit fixture, got ${good.code}`);
  if (bad.code !== 1) throw new Error(`expected exit 1 for the BS fixture, got ${bad.code}`);
  return [
    { command: "npx linkvet https://github.com/acme/good-lib", out: good.out, code: good.code, limit: 40 },
    // Verdict, summary, and the first evidence title. Later lines are long samples.
    // Through the verdict, the summary, and the first evidence title.
    // Later lines are long matched samples and run past a README clip.
    { command: "npx linkvet https://github.com/evil/free-photoshop", out: bad.out, code: bad.code, limit: 11 },
  ];
}

function renderCast(items: Scene[]): string {
  const events: Array<[number, string]> = [];
  let t = 0.4;
  const emit = (text: string, dt: number) => {
    t += dt;
    events.push([Math.round(t * 1000) / 1000, text]);
  };
  emit("\u001b[2J\u001b[H", 0);
  emit("\u001b[2m# offline fixtures, no network\u001b[0m\r\n", 0.35);
  for (const [index, scene] of items.entries()) {
    if (index > 0) {
      emit("\u001b[2J\u001b[H", 2.6);
      emit("\u001b[2m# offline fixtures, no network\u001b[0m\r\n", 0.2);
    }
    emit("$ ", 0.25);
    for (const ch of scene.command) emit(ch, 0.028);
    emit("\r\n", 0.35);
    const shown = visibleLines(scene.out, scene.limit).replace(/\n/g, "\r\n");
    emit(`${shown}\r\n`, 0.15);
    emit(`\u001b[2m# exit ${scene.code}\u001b[0m\r\n`, 0.25);
  }
  const header = {
    version: 2,
    width: COLS,
    height: ROWS,
    // 17 December 2026, 00:00 UTC. The day this cast was recorded.
    timestamp: 1797465600,
    title: "LinkVet offline fixture demo",
    env: { TERM: "xterm-256color", SHELL: "/bin/bash" },
  };
  const body = events.map(([time, text]) => JSON.stringify([time, "o", text])).join("\n");
  return `${JSON.stringify(header)}\n${body}\n`;
}

const printOnly = process.argv.includes("--print");
const taken = await scenes();
if (printOnly) {
  for (const scene of taken) {
    process.stdout.write(`\n===== ${scene.command} (exit ${scene.code}) =====\n`);
    process.stdout.write(`${scene.out}\n`);
  }
} else {
  const path = process.argv.find((arg) => arg.endsWith(".cast")) ?? "docs/demo.cast";
  writeFileSync(path, renderCast(taken));
  process.stdout.write(`wrote ${path}\n`);
}
