#!/usr/bin/env node
// itonami-work-control: Canonical TOC + Dijkstra Agent Work-Control OSDK CLI.
//   itonami-work-control [simulate|status] [--work-item <id>] [--task-class <class>] [--json]
import { runWorkControlCli } from "../src/work-control/cli.ts";

try {
  process.exitCode = await runWorkControlCli(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`itonami-work-control: ${message}`);
  process.exitCode = 1;
}
