# Supabase setup

How to connect a **development** project. Repeat with a separate project for production, and never mix their keys. Menu names follow the Supabase documentation as of January 2027 and may move.

Everything here fits the free plan. Use synthetic data only.

## 1. Create the project

1. In the [dashboard](https://supabase.com/dashboard), choose **New project** and name it `hireflow-dev`.
2. Generate a strong database password and save it in a password manager. Supabase does not show it again.
3. Pick a region near you.
4. If you are offered the **Data API**, turn it off. HireFlow does not use it. In an existing project, open **Integrations > Data API** and turn off **Enable Data API**. Row level security is on for every table as a second layer.

## 2. Configure sign-in

1. Open **Authentication > Sign In / Providers**.
2. Keep **Email** on. Turn **Allow new users to sign up** off, and leave anonymous sign-ins off. Without this, anyone could create an account, although they would still see no workspace.
3. Open **Settings > JWT Keys**. The current key must be **ES256** (ECC P-256) or RS256. If it is the legacy HS256 secret, choose **Migrate JWT secret**, then **Rotate keys**. The API rejects tokens signed with the legacy secret.
4. Open **Authentication > Users**, choose **Add user**, and create one account for each developer. Turn on auto-confirm. Set the passwords yourself and share them privately, never in Git or chat.

## 3. Create the file bucket

1. Open **Storage** and choose **New bucket**.
2. Name it `documents`. Leave **Public bucket** off.
3. Set the file size limit to 5 MB.
4. Allow these MIME types: `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `text/plain`.
5. Add no storage policies. Only the API reads and writes files.

## 4. Fill in the environment files

Copy the placeholders if you have not already. Git ignores both copies.

```powershell
Copy-Item .env.example .env
```

```powershell
Copy-Item apps/web/.env.example apps/web/.env.local
```

| Variable | File | Where to find it |
| --- | --- | --- |
| `NODE_ENV` | `.env` | `development`. Already in `.env.example` |
| `SUPABASE_URL` | `.env` | Project URL, such as `https://<ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | `.env` | **Settings > API Keys**: a secret key, starting with `sb_secret_` |
| `DATABASE_URL` | `.env` | **Connect > Session pooler** (port 5432), with your database password |
| `DATABASE_CA_CERT` | `.env`, **required in production** | The SSL certificate in the database settings. See below |
| `NEXT_PUBLIC_SUPABASE_URL` | `apps/web/.env.local` | The same project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `apps/web/.env.local` | **Settings > API Keys**: the publishable key, starting with `sb_publishable_` |

- Use the new key formats. Supabase is retiring the older `anon` and `service_role` keys, which start with `eyJ`, in early 2027.
- If the database password contains characters such as `@`, `#` or `/`, percent-encode them in `DATABASE_URL`.
- The publishable key is meant to be public. The secret key and `DATABASE_URL` give full access, so they stay in the root `.env`. The web build stops if a secret key is used in a `NEXT_PUBLIC_` variable.
- Connections to a remote database are always encrypted. To also verify that the server is Supabase, paste the certificate into `DATABASE_CA_CERT` in double quotes, including its `BEGIN` and `END` lines. It is optional only when `NODE_ENV` is `development` or `test`. If `NODE_ENV` is missing, the API, the scripts and the migration commands all refuse to connect without it.

## 5. Check the project before changing it

```powershell
npm run supabase:check
```

This only reads, and prints no secrets. Confirm that:

- the project reference on the first line is your **development** project
- every line says `PASS`
- it reports that the database is empty

If it says the tables were not created by HireFlow, stop. You may be connected to the wrong project.

## 6. Apply the migrations

Only do this after step 5 passes and you have agreed that this is the right database.

```powershell
npm run db:migrate:deploy -w @hireflow/api
```

This needs `NODE_ENV=development` in `.env`, or `DATABASE_CA_CERT`. Without either, the command refuses to connect, in case the database is production.

## 7. Give people access

An account can do nothing until it belongs to a workspace. Copy the user's UID from **Authentication > Users**:

```powershell
npm run access:grant <user-id> northwind-demo "Northwind Demo Workspace"
```

Run it once for each person. The first run creates the workspace. To remove someone, delete their row in `workspace_members`: access ends with their next request.

## 8. Try it

1. Run `npm run supabase:check` again. Everything should pass.
2. Run `npm run dev` and open <http://localhost:3000/sign-in>.
3. Sign in. You should see your email address and workspace.
4. To try the resume workflow, follow the steps in the [README](../README.md#try-the-resume-workflow).

## 9. Test evidence review

With the API running, name the **development** project to test:

```powershell
npm run supabase:verify-review <project-ref>
```

You sign in at a prompt, and the password stays hidden. The command adds the synthetic Asha Example records, reviews them through the API as you, and checks that forged, cross-workspace, duplicate and stale reviews are refused. It then deletes the records. The audit events stay, as they should, and hold no candidate data. Never run it on production.

## 10. Test the resume workflow

With the API running in mock mode:

```powershell
npm run demo:job <project-ref> northwind-demo
```

```powershell
npm run supabase:verify-resumes <project-ref> northwind-demo
```

You sign in at a prompt. The command uploads synthetic TXT, PDF and DOCX resumes, compares the stored files with the originals, tries to read them without permission, and takes them through to approved and rejected evidence. **It keeps the three synthetic candidates,** so you can use them in the demo, and deletes nothing. If they are already there, it stops without changing anything.

## 11. Test candidate questions

With candidates in the workspace and the API running:

```powershell
npm run supabase:verify-queries <project-ref> northwind-demo
```

You sign in at a prompt. It asks about the candidates that are already there, compares every answer with the database, and adds nothing except audit events.

## 12. Test an interview

After step 10, with the API running in mock mode:

```powershell
npm run supabase:verify-interviews <project-ref> northwind-demo
```

You sign in at a prompt. It starts one interview for a synthetic candidate, writes questions, adds a note, approves the evidence it leads to **as you**, and saves a report. It keeps the records and changes nothing when you run it again.

## Test results

On the development project, 2 January 2027, with a signed-in user and mock AI:

| Check | Result |
| --- | --- |
| `supabase:check` | All passed, before the checks for the Data API and the migration history were added. See [below](#still-to-do-on-the-development-project) |
| `supabase:verify-review` | 28 of 28 passed |
| `supabase:verify-resumes` | 33 of 33 passed |
| `supabase:verify-queries` | 24 of 24 passed |
| `supabase:verify-interviews` | 17 of 17 passed |

No approved entry was unclear or conflicting at the time, and there was one workspace and one job. Those cases are covered by the automated tests only.

Kept in the `northwind-demo` workspace: the synthetic job, three synthetic candidates with their files, 16 source passages, 12 suggestions (one approved, one rejected, ten open) and the audit events. The interview check then added one interview with its questions and note, one more approved suggestion and one report.

### Still to do on the development project

Found on 2 January 2027 with read-only queries. Nothing was changed.

- [ ] **The Data API is on.** It answers requests that use the public key. Row level security keeps every result empty, but it should be off.
- [ ] **The `protect_migration_history` migration is not applied.** The public API roles still hold privileges on `_prisma_migrations`. Row level security is on for it only because this project has Supabase's automatic setting, which a new project may not have.

Until both are done, `supabase:check` reports them as `FAIL`.
