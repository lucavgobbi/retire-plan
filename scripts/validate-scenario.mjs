#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const webRoot = path.join(repoRoot, "apps/web");
const validatorRoot = path.join(repoRoot, "tools/scenario-validator");

function usage() {
  console.error("Usage: npm run validate:scenario -- <workspace-export.json> [--scenario <id-or-name>]");
  process.exit(2);
}

const args = process.argv.slice(2);
const inputArg = args.find((arg) => !arg.startsWith("--"));
let scenarioArg;
for (let index = 0; index < args.length; index += 1) {
  if (args[index] === "--scenario") {
    scenarioArg = args[index + 1];
    if (!scenarioArg || scenarioArg.startsWith("--")) usage();
    index += 1;
  } else if (args[index] !== inputArg) {
    usage();
  }
}
if (!inputArg) usage();

const inputPath = path.resolve(inputArg);
const input = JSON.parse(readFileSync(inputPath, "utf8"));
const tempDir = mkdtempSync(path.join(os.tmpdir(), "retire-plan-validate-"));
const actualPath = path.join(tempDir, "engine-actual.json");
const plannedPath = path.join(tempDir, "planned-draws.json");
const expectedPath = path.join(tempDir, "python-expected.json");
let vite;

try {
  vite = await createServer({
    configFile: path.join(webRoot, "vite.config.ts"),
    root: webRoot,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  const { parsePlanFile } = await vite.ssrLoadModule("/src/storage/exportImport.ts");
  const { resolveScenario } = await vite.ssrLoadModule("/src/domain/scenario.ts");
  const { DEFAULT_SCENARIO_BASE } = await vite.ssrLoadModule("/src/domain/defaults.ts");
  const { runScenario } = await vite.ssrLoadModule("/src/domain/run.ts");

  const parsed = parsePlanFile(input);
  if (!parsed.ok) throw new Error(`The app rejected this workspace export:\n${parsed.errors.join("\n")}`);

  const { workspace } = parsed;
  let selected = null;
  const selectedId = scenarioArg ?? workspace.projectionScenarioId;
  if (selectedId) {
    selected = workspace.scenarios.find((scenario) => scenario.id === selectedId || scenario.name === selectedId);
    if (!selected) throw new Error(`No scenario matches "${selectedId}".`);
  }
  const scenario = resolveScenario(selected, workspace.baseScenario ?? DEFAULT_SCENARIO_BASE);
  if (scenario.simMode !== "deterministic") {
    throw new Error(
      `Scenario "${scenario.name}" uses ${scenario.simMode}; this tool accepts deterministic scenarios only.`,
    );
  }

  const { result } = runScenario(workspace.plan, scenario);
  if (scenario.withdrawalStrategy === "tax-minimizing") {
    const planned = Object.fromEntries(
      result.years
        .filter((year) => (year.plannedRrspDraw ?? 0) !== 0)
        .map((year) => [String(year.age), year.plannedRrspDraw]),
    );
    writeFileSync(plannedPath, `${JSON.stringify(planned, null, 2)}\n`);
  }
  writeFileSync(actualPath, `${JSON.stringify({ years: result.years, summary: result.summary }, null, 2)}\n`);

  const expectedArgs = ["-m", "validator", "expected", inputPath, "-o", expectedPath];
  if (selected) expectedArgs.push("--scenario", selected.id);
  if (scenario.withdrawalStrategy === "tax-minimizing") expectedArgs.push("--planned-draws", plannedPath);
  const expected = spawnSync("python3", expectedArgs, { cwd: validatorRoot, stdio: "inherit" });
  if (expected.error) throw expected.error;
  if (expected.status !== 0) process.exitCode = expected.status ?? 1;
  else {
    const compare = spawnSync("python3", ["-m", "validator", "compare", expectedPath, actualPath], {
      cwd: validatorRoot,
      stdio: "inherit",
    });
    if (compare.error) throw compare.error;
    process.exitCode = compare.status ?? 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  if (vite) await vite.close();
  rmSync(tempDir, { recursive: true, force: true });
}
