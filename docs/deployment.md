# Production setup

How to put HireFlow online: the database and sign-in on Supabase, the API on Render and the website on Vercel. **Nothing has been deployed yet.** Settings were checked against the official Supabase, Render and Vercel documentation on 2 January 2027.

Everything here fits the free plans. Use synthetic data only, and keep `AI_MODE=mock`: there is no rate limit, so in live mode anyone who is signed in could spend money.

**Before you start:** the code must be on `main`. Follow the [merge sequence](team-handoff.md#merge-sequence) first.

## 1. Supabase

1. Create a **new** project called `hireflow-prod` in **Southeast Asia (Singapore)**, `ap-southeast-1`. Render also has a Singapore region, and neither can be moved later. The free plan allows two active projects, including `hireflow-dev`.
2. Follow steps 1 to 3 of [supabase-setup.md](supabase-setup.md): Data API off, sign-ups off, an ES256 signing key and the private `documents` bucket.
3. Open **Database settings > SSL Configuration**. Choose **Download Certificate**, and turn on **Enforce SSL on incoming connections**.
4. Open the certificate in a text editor. It starts with `-----BEGIN CERTIFICATE-----`. It is public, not a secret.
5. Choose **Connect**, then **Session pooler**, and copy the connection string with port **5432**. Do not build it yourself, because the host name cannot be worked out from the region. The direct connection needs IPv6, so do not use it.

## 2. A separate folder for production

Commands read the `.env` in their own folder. Work in a second copy of the repository, so that a command can never mix up the two projects.

```powershell
git clone https://github.com/tymepas/HireFlow_AI.git HireFlow_prod
```

```powershell
cd HireFlow_prod
```

```powershell
npm ci
```

```powershell
npm run prepare:packages
```

Create `.env` in that folder. **Leave out `NODE_ENV`:** `demo:job` refuses to run in production mode, and without it migrations still require the certificate.

```dotenv
SUPABASE_URL=https://<prod-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
DATABASE_URL=postgresql://postgres.<prod-ref>:<password>@<pooler-host>:5432/postgres
DATABASE_CA_CERT="-----BEGIN CERTIFICATE-----
...
-----END CERTIFICATE-----"
```

Percent-encode characters such as `@`, `#` or `/` in the password.

## 3. Create the tables

```powershell
npm run supabase:check
```

Every line must say `PASS`, and the database must be empty. The text mentions your development project: here, the reference must be the **production** one.

**Stop and get approval before the next command.** It changes the production database.

```powershell
npm run db:migrate:deploy -w @hireflow/api
```

Run `npm run supabase:check` again. It should report `2 of 2 migrations are applied`.

## 4. API on Render

Create a **Web Service** from the GitHub repository.

| Setting | Value |
| --- | --- |
| Branch | `main` |
| Region | Singapore |
| Root directory | Leave empty |
| Build command | `npm ci --include=dev && npm run prepare:packages && npm run build -w @hireflow/api` |
| Start command | `npm run start -w @hireflow/api` |
| Health check path | `/api/v1/health` |
| Auto-deploy | After CI Checks Pass |
| Instance type | Free |

Node.js 24 comes from `.nvmrc`. Check the first lines of the build log: Render's own default is 26, which HireFlow does not support.

Add the variables with **Import from .env**, because the certificate has several lines:

```dotenv
NODE_ENV=production
AI_MODE=mock
CORS_ORIGINS=https://<your-project>.vercel.app
SUPABASE_URL=https://<prod-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
DATABASE_URL=postgresql://postgres.<prod-ref>:<password>@<pooler-host>:5432/postgres
DATABASE_CA_CERT="-----BEGIN CERTIFICATE-----
...
-----END CERTIFICATE-----"
```

- Do not set `PORT`. Render sets it.
- Do not add an Anthropic key. Mock mode does not use one.
- `CORS_ORIGINS` is corrected in step 6, once the real website address is known.

Open `https://<your-api>.onrender.com/api/v1/health`. It must show `"aiMode":"mock"` and `"databaseConfigured":true`. This does not prove that the database connection works: signing in does.

## 5. Website on Vercel

Import the same repository.

| Setting | Value |
| --- | --- |
| Framework preset | Next.js |
| Root directory | `apps/web` |
| Include source files outside of the root directory | On, which is the default |
| Build command | `cd ../.. && npm run build -w @hireflow/shared && npm run build -w @hireflow/web` |
| Install command and output directory | Leave the defaults |
| Node.js version | **24.x**. The default for new projects is 26.x |
| Production branch | `main` |

Add these for the **Production** environment only. They are public, and they are fixed when the site is built, so redeploy after changing one.

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | `https://<your-api>.onrender.com`, without `/api/v1` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<prod-ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` |

The build stops if a secret key is used here.

## 6. Connect the two

1. In Vercel, open **Settings > Domains** and copy the production address. It can contain more than the project name.
2. In Render, set `CORS_ORIGINS` to exactly that address and let it redeploy.

| Value | Result |
| --- | --- |
| `https://hireflow.vercel.app` | Works |
| `https://hireflow.vercel.app/` | The API does not start, because of the slash |
| `*` | The API does not start |
| A preview address, such as `https://hireflow-git-main-....vercel.app` | Blocked by the API, on purpose |

3. Open the website in a private window. If Vercel asks you to log in, turn off **Deployment Protection** for production. Judges must not need a Vercel account.

## 7. Accounts and demo workspace

1. In Supabase, open **Authentication > Users** and add one account for yourself and one for the judges, with auto-confirm on. Use a long, unique password for the judges' account, and share it only through the submission form's private field.
2. Copy each user's UID. In the `HireFlow_prod` folder, give both access to the same workspace:

```powershell
npm run access:grant <your-user-id> hireflow-demo "HireFlow Demo"
```

```powershell
npm run access:grant <judge-user-id> hireflow-demo
```

```powershell
npm run demo:job <prod-ref> hireflow-demo
```

```powershell
npm run demo:resumes
```

3. Sign in as yourself and run the [acceptance test](acceptance-test.md). It leaves the workspace filled, so judges see a complete example at once.

Judges can change and delete the records in this workspace. To start again, create another workspace with a new slug and give the judges access to it. The app opens the first workspace in alphabetical order, so remove them from the old one.

Do not run the `supabase:verify-*` commands here. They are for the development project.

## Free plan limits during judging

- **Render sleeps after 15 minutes without visitors,** and the next visit takes about a minute. Open the health address before a live demo, and tell judges about the wait in the submission.
- **Supabase can pause a free project after seven quiet days.** Sign in every few days until judging ends.

## If something goes wrong

| Problem | Likely cause |
| --- | --- |
| The API does not start, and the log names variables | Those settings are missing or wrong. The log never shows their values |
| The website says it could not reach the API | Render is waking up, `CORS_ORIGINS` is not exact, or `NEXT_PUBLIC_API_URL` was wrong when the site was built |
| Health works, but signing in ends with an error | The database password, the certificate or the signing key. Run `npm run supabase:check` in `HireFlow_prod` |
| "No workspace" after signing in | Run `access:grant` for that user |
| A new version is broken | Roll back to the previous deployment in Render or Vercel. There is no migration to undo |

If deployment does not work in time, submit the recorded demo from a local run.

## What was checked

On 2 January 2027, on a clean clone of the interview branch with Node.js 24:

- Both build commands above succeed.
- The built API starts with these variables, refuses to start when one is missing, and answers only the exact `CORS_ORIGINS` address.
- Supabase's pooler for `hireflow-dev` is trusted with its root certificate, and refused under another host name or without it.
- The migration, `access:grant` and `demo:job` commands work from a separate folder, against a local database.

Not checked, because nothing has been created: the Render and Vercel builds themselves, and speed on the free plans.
