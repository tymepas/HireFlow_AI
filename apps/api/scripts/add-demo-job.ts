import { jobFixture, requirementFixtures } from "@hireflow/shared/fixtures";
import type { PrismaClient } from "../src/generated/prisma/client.js";

/**
 * Makes sure that a workspace has the synthetic backend engineer job, READY and with its
 * requirements. Only such a job counts as already there. One with the same text that was
 * created in the app is a DRAFT, which evidence mapping refuses. It is counted in
 * `unapproved` and left exactly as it is.
 */
export async function addDemoJob(
  prisma: PrismaClient,
  workspaceId: string,
): Promise<{ added: boolean; unapproved: number }> {
  const { title, department, location, description, status } = jobFixture;
  const sameText = { workspaceId, title, description };
  const unapproved = await prisma.job.count({
    where: { ...sameText, status: { in: ["DRAFT", "ANALYZING", "FAILED"] } },
  });
  const existing = await prisma.job.findFirst({
    where: { ...sameText, status, requirements: { some: {} } },
  });
  if (existing) return { added: false, unapproved };

  await prisma.job.create({
    data: {
      workspaceId,
      title,
      department,
      location,
      description,
      status,
      requirements: {
        create: requirementFixtures.map(
          ({ label, description: text, category, importance, position, sourceExcerpt }) => ({
            label,
            description: text,
            category,
            importance,
            position,
            sourceExcerpt,
          }),
        ),
      },
    },
  });
  return { added: true, unapproved };
}
