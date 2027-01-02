/* eslint-disable no-console -- a command-line tool */
import { jobFixture, requirementFixtures } from "@hireflow/shared/fixtures";
import { connectToNamedProject } from "./target.js";

/**
 * Adds the synthetic backend engineer job, with its requirements, to a workspace:
 *
 *   npm run demo:job <project-ref> <workspace-slug>
 *
 * Jobs can be created in the app, but not analyzed yet, so they have no requirements.
 * This is a stand-in until they can be. Running it again does nothing.
 */
const [project, slug] = process.argv.slice(2);
const prisma = connectToNamedProject(project);
try {
  const workspace = await prisma.workspace.findUnique({ where: { slug: slug ?? "" } });
  if (!workspace) {
    console.error(`No workspace called "${slug ?? ""}". Usage: npm run demo:job <project-ref> <slug>`);
    process.exitCode = 1;
  } else {
    const workspaceId = workspace.id;
    const { title, department, location, description, status } = jobFixture;
    const existing = await prisma.job.findFirst({ where: { workspaceId, title, description } });
    if (existing) {
      console.log(`"${title}" is already in ${workspace.name}.`);
    } else {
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
      console.log(`Added "${title}" with ${requirementFixtures.length} requirements to ${workspace.name}.`);
    }
  }
} finally {
  await prisma.$disconnect();
}
