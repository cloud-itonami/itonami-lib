import { runWorkControlScenario } from "./runner.ts";

export interface ParsedWorkControlCliArgs {
  command: "status" | "simulate";
  workItemId: string;
  taskClass: string;
  json: boolean;
}

export function parseWorkControlArgs(argv: readonly string[]): ParsedWorkControlCliArgs {
  let command: "status" | "simulate" = "simulate";
  let workItemId = "wi-cli-1";
  let taskClass = "feature";
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "status" || arg === "simulate") {
      command = arg;
    } else if (arg === "--work-item") {
      workItemId = argv[++i] ?? workItemId;
    } else if (arg === "--task-class") {
      taskClass = argv[++i] ?? taskClass;
    } else if (arg === "--json") {
      json = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { command, workItemId, taskClass, json };
}

export async function runWorkControlCli(
  argv: readonly string[],
  io: { stdout?: (line: string) => void } = {},
): Promise<number> {
  const out = io.stdout ?? ((line: string) => console.log(line));
  const parsed = parseWorkControlArgs(argv);

  const report = await runWorkControlScenario({
    workItemId: parsed.workItemId,
    taskClass: parsed.taskClass,
  });

  const payload = {
    command: parsed.command,
    ontologyRid: report.host.model.rid,
    workItemId: report.estimate.workItemId,
    taskClass: report.estimate.taskClass,
    basis: report.estimate.basis,
    ccpmProjectBufferMs: report.estimate.ccpmProjectBufferMs,
    tocDrum: {
      selectedDrumId: report.tocDrum.selectedDrumId,
      zone: report.tocDrum.zone,
      andonLevel: report.tocDrum.andonLevel,
      penetrationPct: report.tocDrum.penetrationPct,
      ropeReleaseOpen: report.tocDrum.ropeReleaseOpen,
      pidDirective: report.tocDrum.pidDirective,
    },
    route: {
      feasible: report.route.feasible,
      selectedWorkerId: report.route.selectedWorkerId,
      selectedNodeId: report.route.selectedNodeId,
      selectedRailId: report.route.selectedRailId,
      expectedTotalDelayMs: report.route.expectedTotalDelayMs,
      hasRunnerUp: report.route.hasRunnerUp,
    },
    flowEfficiency: {
      sumTouchMs: report.flowEfficiency.sumTouchMs,
      sumWaitMs: report.flowEfficiency.sumWaitMs,
      flowEfficiency: report.flowEfficiency.flowEfficiency,
      dominantWaitCategory: report.flowEfficiency.dominantWaitCategory,
    },
    auditCount: report.auditCount,
  };

  if (parsed.json) {
    out(JSON.stringify(payload, null, 2));
  } else {
    out(
      `work-control ${payload.workItemId}: drum=${payload.tocDrum.selectedDrumId} (${payload.tocDrum.zone}/${payload.tocDrum.andonLevel}) route=${payload.route.selectedWorkerId}->${payload.route.selectedNodeId}->${payload.route.selectedRailId} eta=${(payload.flowEfficiency.flowEfficiency * 100).toFixed(1)}% audits=${payload.auditCount}`,
    );
  }

  return report.route.feasible ? 0 : 1;
}
