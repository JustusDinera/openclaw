import { createHash } from "node:crypto";
import { z } from "zod";
import { recordedUpdateRunDrivers } from "../infra/update-run-activity.js";
import type { UpdateRunRecord } from "../infra/update-run-record.js";

// #204145: main-tracking installs wrote this format before the resident launcher.
// Do not accept modern trials, deferred selection, or an unfinished rollback.
export const legacyTrialSchema = z.object({
  v: z.undefined().optional(),
  runId: z.undefined().optional(),
  phase: z.undefined().optional(),
  outcome: z.undefined().optional(),
  target: z.string().min(1),
  previous: z.string().min(1),
  version: z.string().min(1),
  buildId: z.string().min(1).max(96),
  createdAt: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  pending: z.literal(false).optional(),
  restoring: z.undefined().optional(),
});

export type LegacyTrialReceipt = { step: string; version: string; buildId: string };

export function legacyTrialReceipt({
  target,
  previous,
  version,
  buildId,
  createdAt,
}: z.infer<typeof legacyTrialSchema>): LegacyTrialReceipt {
  // Finalize step keys survive history compaction. The digest keeps paths out of diagnostic text.
  const publication = createHash("sha256")
    .update(JSON.stringify([target, previous, version, buildId, createdAt]))
    .digest("hex");
  return { step: `finalize:legacy-release-prepared:${publication}`, version, buildId };
}

/** Only interrupted activation can be recovered using the matching readiness observation. */
export function canRecoverLegacyTrialRun(run: UpdateRunRecord): boolean {
  const abandoned = run.status === "failed" && run.reason === "abandoned";
  return (
    run.target.kind === "git" &&
    run.repair.length === 0 &&
    !run.verification.recovery &&
    !run.verification.rollbackOutcome &&
    (abandoned ||
      (run.status === "running" &&
        !run.reason &&
        ["activating", "restarting", "verifying"].includes(run.phase))) &&
    recordedUpdateRunDrivers(run).length > 0 &&
    !run.steps.some(
      (step) =>
        step.step === "driver:identity-unavailable" ||
        step.step === "reconcile:acknowledged" ||
        step.step === "package rollback" ||
        step.step === "previous generation restoration" ||
        (step.status === "failed" &&
          !(
            abandoned &&
            (step.step === "reconcile:abandoned" ||
              (["activating", "restarting", "verifying"].includes(step.step) &&
                !step.detail &&
                !step.failureFacts?.length))
          )),
    )
  );
}
