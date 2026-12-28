# Project setup

How to run Neo from this repository, starting from nothing.

You need access to this repository and to a Supabase project. Pick one path:

| Path                             | Use it when                                     | Steps                                                                |
| -------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------- |
| **A. Shared Supabase project**   | You were invited to the team's existing project | 1 to 5                                                               |
| **B. Your own Supabase project** | You want a separate database                    | 1, 2, then [Path B](#path-b-your-own-supabase-project), then 4 and 5 |

> [!WARNING]
> The local agent server runs directly on your computer, with your user's access to your files. For isolation, use the Docker option in [README.md](./README.md).

## 1. Install the tools

| Tool                | Version                                                                                          | Check               |
| ------------------- | ------------------------------------------------------------------------------------------------ | ------------------- |
| Node.js             | 22.12.0 or newer (`.nvmrc` pins 22.12.0)                                                         | `node -v`           |
| Git                 | any recent                                                                                       | `git --version`     |
| uv (provides `uvx`) | any recent, from [the uv install guide](https://docs.astral.sh/uv/getting-started/installation/) | `uvx --version`     |
| Python              | 3.11 or newer                                                                                    | `python3 --version` |

`uvx` downloads the agent server and the automation service for you. You do not install them yourself.

You also need an API key for a language model, for example an [Anthropic key](https://platform.claude.com/).

On Windows, see [README.windows.md](./README.windows.md) for the PowerShell equivalents.

## 2. Get the code

```bash
git clone https://github.com/vamsi920/repo-reel-studio.git
cd repo-reel-studio
npm ci
cp .env.sample .env
```

Check your computer:

```bash
npm run preflight
```

Fix anything marked `FAIL`. Two exceptions: `docker` is optional, and lines marked `?` only mean a value is not set in your shell.

## 3. Connect to Supabase

In the [Supabase dashboard](https://supabase.com/dashboard), open the project and copy two values:

- the **Project URL**, `https://<project-ref>.supabase.co`
- the **publishable key**, under **Project Settings > API Keys**. It starts with `sb_publishable_`.

Add them to `.env`:

```dotenv
VITE_SUPABASE_URL="https://<project-ref>.supabase.co"
VITE_SUPABASE_PUBLISHABLE_KEY="sb_publishable_..."
```

Both values are safe in a browser. The **secret** and **service role** keys are not: never put them in a `VITE_` variable, and never commit `.env`.

Leave `VITE_GEMINI_API_KEY` as it is unless you want Gemini as the default model. You add a model in the app in step 5.

> [!IMPORTANT]
> On the shared project, do **not** run `supabase db push`, deploy functions or change secrets just to get set up. The database and functions are already there, and everyone uses them.

To try the app without Supabase, leave both values unset. The app then skips sign-in, and teams, connections, RAG and cloud sync are unavailable.

## 4. Start the app

```bash
npm run dev
```

The first start takes a few minutes while `uvx` downloads the Python services. Then open <http://localhost:8000/conversations>.

| Port  | Service                 |
| ----- | ----------------------- |
| 8000  | The app. Open this one. |
| 3001  | Vite dev server         |
| 18000 | Agent server            |
| 18001 | Automation service      |
| 18002 | AgentOps collector      |

In a second terminal, check that the server answers:

```bash
curl -s http://localhost:8000/server_info
```

`Ctrl+C` stops everything. Conversations, settings and generated keys are kept in `~/.openhands/agent-canvas/`.

## 5. First sign-in

1. Create an account on the sign-in page. Supabase only accepts email domains listed in its `signup_domain_allowlist` table, which the migrations fill with `neodevx.com`. If your address is refused, ask a project admin to add your domain.
2. Open **Settings > LLM Profiles** and add a model with your API key. `anthropic/claude-sonnet-5-5` is the app's default model.
3. Start a conversation and send a message. A reply means the setup works.
4. To use private repositories, connect GitHub under **Settings > Connections**.

---

## Path B: your own Supabase project

Do steps 1 and 2 first. These commands use the Supabase CLI through `npx`, so there is nothing to install.

### B1. Create the database

Create an empty project in the dashboard, then:

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push --dry-run
npx supabase db push
```

Check that the ref is **yours**: `supabase/config.toml` contains the shared project's ref. The dry run lists what will be applied.

### B2. Set sign-in rules

In the dashboard, under **Authentication**:

- Enable the **Email** provider and **anonymous sign-ins**. The app uses an anonymous session before a person signs in.
- Set up custom SMTP, or turn off **Confirm email**. The app expects a new account to be able to sign in straight away.
- Under **URL Configuration**, set the site URL to `http://localhost:8000`.

Then allow your own email domain in the **SQL Editor**:

```sql
insert into public.signup_domain_allowlist (domain) values ('your-domain.com');
delete from public.signup_domain_allowlist where domain = 'neodevx.com';
```

An empty table lets **anyone** sign up.

### B3. Set the function secrets

Create `supabase/.env`. Git ignores it.

```dotenv
GITHUB_TOKEN_ENCRYPTION_KEY=<random value 1>
CONNECTION_SECRET_ENCRYPTION_KEY=<random value 2>
CRON_SECRET=<random value 3>
APP_ORIGIN=http://localhost:8000
ANTHROPIC_API_KEY=<your key>
GEMINI_API_KEY=<your key>
```

Run this once for each random value:

```bash
openssl rand -hex 32
```

Then upload them:

```bash
npx supabase secrets set --env-file supabase/.env
```

- Store the two encryption keys somewhere safe. If they change, saved connections can no longer be read.
- `ANTHROPIC_API_KEY` is for the in-app guide and RAG answers. `GEMINI_API_KEY` is for RAG search embeddings. Leave out the ones you do not need.
- Supabase provides its own `SUPABASE_*` values to functions. Do not set them.

For GitHub and Jira sign-in, create an OAuth app with each provider and add its values to the same file:

| Provider        | Callback URL                                                           | Secrets                                                |
| --------------- | ---------------------------------------------------------------------- | ------------------------------------------------------ |
| GitHub          | `https://<project-ref>.supabase.co/functions/v1/github-oauth-callback` | `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET` |
| Jira (optional) | `https://<project-ref>.supabase.co/functions/v1/jira-oauth-callback`   | `JIRA_CLIENT_ID`, `JIRA_CLIENT_SECRET`                 |

### B4. Deploy the functions

```bash
for dir in supabase/functions/*/; do
  name=$(basename "$dir")
  case "$name" in _shared|password-direct-reset) continue ;; esac
  npx supabase functions deploy "$name" --use-api || break
done
```

> [!CAUTION]
> The loop skips `password-direct-reset` on purpose. It resets passwords without verifying the email address and is not meant for new installs. Without it, the "forgot password" form does not work; reset passwords from the Supabase dashboard.

### B5. Point the scheduled jobs at your project

The migrations schedule two jobs that call the **shared** project's address with a placeholder secret. Fix both in the **SQL Editor**. Replace `<project-ref>`, and use the same `CRON_SECRET` as in B3:

```sql
select vault.update_secret(
  (select id from vault.secrets where name = 'jira_webhook_renew_cron_secret'),
  '<your CRON_SECRET>'
);

select cron.schedule('connections-health-sweep-hourly', '41 * * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/connections-health-sweep',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets
                        where name = 'jira_webhook_renew_cron_secret')),
    body := '{}'::jsonb);
$$);

select cron.schedule('jira-webhook-renew-daily', '17 3 * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/jira-webhook-renew',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets
                        where name = 'jira_webhook_renew_cron_secret')),
    body := '{}'::jsonb);
$$);
```

Now put your project's URL and publishable key in `.env` ([step 3](#3-connect-to-supabase)) and continue with [step 4](#4-start-the-app).

---

## Optional: Knowledge pages

The Knowledge section needs a separate service, DeepWiki, in `vendor/deepwiki-open`. Everything else works without it.

**On the shared project (path A)**, use the hosted service. Add this to `.env` and restart:

```dotenv
VITE_DEEPWIKI_SERVICE_URL="https://neo-deepwiki.fly.dev"
```

It accepts sign-ins from the shared Supabase project only.

**Running it yourself (path B)** has a known problem (checked 2026-12-27): DeepWiki cannot be installed from scratch. PyPI has quarantined one of its dependencies, `adalflow`, so `poetry install` fails with "Unable to find installation candidates for adalflow". Do not install that package from another source until the quarantine is explained. When it is resolved, follow section 9 of [the DeepWiki guide](./docs/deepwiki-video-kt-integration.md#9-running-deepwiki-open-locally).

## Useful commands

| Command               | What it does                                               |
| --------------------- | ---------------------------------------------------------- |
| `npm run dev`         | Full local app with live reload                            |
| `npm run dev:minimal` | Agent server and frontend only, at <http://localhost:3001> |
| `npm run dev:mock`    | Frontend with fake data, no backend                        |
| `npm test`            | Unit tests                                                 |
| `npm run lint`        | Type check, ESLint and formatting                          |
| `npm run build`       | Production build                                           |

## If something goes wrong

| Problem                                       | Fix                                                                                                                                                                                                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uvx` not found                               | Install uv, then open a new terminal                                                                                                                                                                                                                    |
| A port is already in use                      | Stop the other copy of Neo, or start on another port with `PORT=8010 npm run dev`. The internal ports can be moved with `OH_CANVAS_SAFE_BACKEND_PORT`, `OH_CANVAS_SAFE_AUTOMATION_PORT`, `OH_CANVAS_SAFE_AGENTOPS_PORT` and `OH_CANVAS_SAFE_VITE_PORT`. |
| The app opens without asking you to sign in   | The two Supabase values are missing from `.env`. Restart after adding them.                                                                                                                                                                             |
| "Sign-up is not permitted for the ... domain" | Your email domain is not in `signup_domain_allowlist`                                                                                                                                                                                                   |
| You can sign in, but no model answers         | Add a model and key under **Settings > LLM Profiles**                                                                                                                                                                                                   |
| GitHub returns you to the wrong site          | Set the `APP_ORIGIN` function secret to the address you open the app at                                                                                                                                                                                 |
| Changes to `.env` do nothing                  | Stop `npm run dev` and start it again                                                                                                                                                                                                                   |

## More

- [Development guide](./docs/DEVELOPMENT.md)
- [Environment variables](./docs/environment-variables.md)
- [Self-hosting](./docs/SELF_HOSTING.md)
- [Architecture](./docs/architecture.md)

Pushing to `main` runs the tests but does not publish the site. `.github/workflows/daily-release.yml` publishes once a day.
