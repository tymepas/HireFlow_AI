/* eslint-disable no-console -- a command-line tool */
import { jobFixture, requirementFixtures } from "@hireflow/shared/fixtures";
import { addDemoJob } from "./add-demo-job.js";
import { connectToNamedProject } from "./target.js";

/**
 * Adds the synthetic backend engineer job, with its requirements, to a workspace:
 *
 *   npm run demo:job <project-ref> <workspace-slug>
 *
 * Jobs can be created and analyzed in the app, but their requirements cannot be approved
 * yet. This is a stand-in until they can be. It never changes a job that is already there,
 * and running it again adds nothing.
 */
const [project, slug] = process.argv.slice(2);
const prisma = connectToNamedProject(project);
try {
  const workspace = await prisma.workspace.findUnique({ where: { slug: slug ?? "" } });
  if (!workspace) {
    console.error(`No workspace called "${slug ?? ""}". Usage: npm run demo:job <project-ref> <slug>`);
    process.exitCode = 1;
  } else {
    const { title } = jobFixture;
    const { added, unapproved } = await addDemoJob(prisma, workspace.id);
    console.log(
      added
        ? `Added "${title}" with ${requirementFixtures.length} requirements to ${workspace.name}.`
        : `"${title}" is already in ${workspace.name}, ready to use.`,
    );
    if (unapproved > 0) {
      console.log(
        `Note: ${unapproved} more with the same title and description, but without approved requirements. Nothing was changed there. In the app, use the one that is Ready.`,
      );
    }
  }
} finally {
  await prisma.$disconnect();
}
