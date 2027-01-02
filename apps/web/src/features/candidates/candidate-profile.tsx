import type { CandidateProfile as Profile, SourcePassage } from "@hireflow/shared";
import type { ReactNode } from "react";
import { SourceList } from "@/features/evidence/evidence-claim";

interface Entry {
  title: string;
  detail?: string | null;
  note?: string | null;
  sources: SourcePassage[];
}

function Section({ title, entries }: { title: string; entries: Entry[] }) {
  if (entries.length === 0) return null;
  return (
    <Block title={title}>
      <ul className="space-y-4">
        {entries.map((entry, index) => (
          <li key={index} className="space-y-1 text-sm">
            <p className="font-medium">{entry.title}</p>
            {entry.detail && <p className="text-muted-foreground">{entry.detail}</p>}
            {entry.note && <p className="max-w-prose">{entry.note}</p>}
            <SourceList sources={entry.sources} />
          </li>
        ))}
      </ul>
    </Block>
  );
}

const Block = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="grid gap-2 p-4 sm:grid-cols-[9rem_1fr] sm:p-5">
    <h3 className="text-sm font-semibold">{title}</h3>
    <div className="min-w-0">{children}</div>
  </div>
);

/** What the resume says, each part with the passage it came from. */
export function CandidateProfile({ profile }: { profile: Profile }) {
  const dates = (start: string | null, end: string | null) =>
    [start, end].filter(Boolean).join(" to ") || null;
  const isEmpty =
    !profile.headline &&
    !profile.summary &&
    [
      profile.skills,
      profile.experience,
      profile.projects,
      profile.education,
      profile.certifications,
    ].every((entries) => entries.length === 0);

  return (
    <section aria-labelledby="profile-title" className="space-y-4">
      <h2 id="profile-title" className="text-lg font-semibold tracking-tight">
        From the resume
      </h2>
      {isEmpty ? (
        <p className="text-sm text-muted-foreground">
          Nothing could be extracted from this resume. Its text is still searched for evidence.
        </p>
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {(profile.summary ?? profile.headline) && (
            <Block title="Summary">
              <div className="space-y-1 text-sm">
                {profile.headline && <p className="font-medium">{profile.headline}</p>}
                {profile.summary && (
                  <>
                    <p className="max-w-prose">{profile.summary.text}</p>
                    <SourceList sources={profile.summary.sources} />
                  </>
                )}
              </div>
            </Block>
          )}
          <Section
            title="Experience"
            entries={profile.experience.map((role) => ({
              title: `${role.title}, ${role.organization}`,
              detail: dates(role.startDate, role.endDate),
              note: role.summary,
              sources: role.sources,
            }))}
          />
          <Section
            title="Projects"
            entries={profile.projects.map((project) => ({
              title: project.name,
              note: project.summary,
              sources: project.sources,
            }))}
          />
          <Section
            title="Skills"
            entries={profile.skills.map((skill) => ({ title: skill.name, sources: skill.sources }))}
          />
          <Section
            title="Education"
            entries={profile.education.map((item) => ({
              title: item.qualification,
              detail: item.institution,
              sources: item.sources,
            }))}
          />
          <Section
            title="Certifications"
            entries={profile.certifications.map((item) => ({
              title: item.name,
              sources: item.sources,
            }))}
          />
        </div>
      )}
    </section>
  );
}
