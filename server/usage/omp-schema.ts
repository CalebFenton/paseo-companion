import { z } from "zod";
import { lenientArray } from "../zod";

// omp's JSON is parsed leniently: one odd field or entry must not hide a whole profile.
const optionalText = z.string().min(1).optional().catch(undefined);
const optionalNumber = z.number().optional().catch(undefined);

const identityShape = {
  email: optionalText,
  accountId: optionalText,
  projectId: optionalText,
  orgId: optionalText,
  orgName: optionalText,
};

const limitSchema = z.object({
  id: z.string(),
  label: z.string(),
  scope: z.object({ accountId: optionalText, projectId: optionalText, orgId: optionalText, tier: optionalText }).catch({}),
  window: z.object({ id: z.string(), durationMs: optionalNumber, resetsAt: optionalNumber }).optional().catch(undefined),
  amount: z.object({
    used: optionalNumber,
    limit: optionalNumber,
    remaining: optionalNumber,
    usedFraction: optionalNumber,
    remainingFraction: optionalNumber,
    unit: z.string(),
  }),
  status: optionalText,
});
export type OmpLimit = z.infer<typeof limitSchema>;

const reportSchema = z.object({
  provider: z.string(),
  fetchedAt: z.number(),
  limits: lenientArray(limitSchema),
  metadata: z.object({ ...identityShape, planType: optionalText }).catch({}),
  resetCredits: z
    .object({
      credits: lenientArray(
        z.object({
          usable: z.boolean().optional().catch(undefined),
          expiresAt: optionalText,
          /** Window ids redeeming it clears: "anthropic:7d", "anthropic:7d:fable". Absent from Codex's. */
          clears: z.array(z.string()).optional().catch(undefined),
          remainingCount: optionalNumber,
          /** "available", "unavailable" (not its turn yet), "redeemed", "expired". */
          status: optionalText,
        }),
      ),
    })
    .optional()
    .catch(undefined),
});
export type OmpReport = z.infer<typeof reportSchema>;

const identitySchema = z.object({ provider: z.string(), ...identityShape });
export type OmpIdentity = z.infer<typeof identitySchema>;

const loginSchema = identitySchema.extend({
  type: z.enum(["oauth", "api_key"]).optional().catch(undefined),
  cause: optionalText,
});
export type OmpLogin = z.infer<typeof loginSchema>;

export const ompOutputSchema = z.object({
  generatedAt: optionalNumber,
  reports: lenientArray(reportSchema),
  accountsWithoutUsage: lenientArray(loginSchema),
  disabledCredentials: lenientArray(loginSchema),
});
export type OmpOutput = z.output<typeof ompOutputSchema>;

/** Whether an `omp usage --json` output contains any API-key credentials without vendor reports. */
export function hasApiKeyLogins(usage: unknown): boolean {
  const parsed = ompOutputSchema.safeParse(usage);
  return parsed.success && parsed.data.accountsWithoutUsage.some((entry) => entry.type === "api_key");
}
