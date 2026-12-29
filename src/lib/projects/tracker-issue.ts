import { z } from "zod";

export const jiraSite = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const token = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .regex(/^[!-~]+$/);

export const trackerIssueInput = z.object({
  orgId: z.string().uuid(),
  keyId: z.string().uuid(),
  locale: z
    .string()
    .max(20)
    .regex(/^[a-zA-Z0-9-]+$/)
    .optional(),
  note: z.string().max(2000).optional(),
  target: z.discriminatedUnion("provider", [
    z.object({
      provider: z.literal("linear"),
      teamId: z.string().uuid(),
      token,
    }),
    z.object({
      provider: z.literal("jira"),
      site: z.string().trim().toLowerCase().regex(jiraSite),
      email: z.string().trim().email().max(254),
      projectKey: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z][A-Z0-9_]{0,39}$/),
      issueTypeId: z
        .string()
        .trim()
        .regex(/^\d{1,20}$/),
      token,
    }),
  ]),
});
export type TrackerIssueInput = z.infer<typeof trackerIssueInput>;
