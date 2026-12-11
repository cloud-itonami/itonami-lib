#!/usr/bin/env node
// itonami-uiux-eval: Canonical cross-app Responsive & UIUX Evaluation OSDK CLI.
//   itonami-uiux-eval [app-dir] [--app-id <id>] [--repo <owner/repo>] [--surface-kind <kind>] [--url <url>] [--chrome-path <path>] [--commit <sha>] [--json] [--strict]
import { runUiuxEvalCli } from "../src/uiux-eval/cli.ts";

try {
  process.exitCode = await runUiuxEvalCli(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`itonami-uiux-eval: ${message}`);
  process.exitCode = 1;
}
