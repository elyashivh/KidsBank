# בנק הקטנים — Kids Bank

A mock bank account app for one family's kids: parents deposit/withdraw money and track two
independent savings plans per kid (10%/year, locked a year; 4%/year, locked a month — early
withdrawal forfeits the interest). Runs on the parents' phones, no app-store install needed.

Independent of Claude: a plain static site + Supabase (Postgres + auth), hosted on GitHub Pages.

## One-time setup (Supabase, free)

1. Create a free account at https://supabase.com and a **New project** (any name, e.g. `kids-bank`;
   pick the region closest to you; save the database password somewhere safe).
2. **SQL Editor → New query**: paste all of [`supabase/schema.sql`](supabase/schema.sql) and press **Run**.
3. **Project Settings → API**: copy the **Project URL** and the **anon / publishable** key into
   [`config.js`](config.js). Both are safe to publish — the database only lets in signed-in parents
   (row-level security), the same way the family recipes app does it.
4. Push `config.js` to `main` (or let Claude do it) — this triggers the GitHub Pages deploy.
5. **Settings → Pages**: set source to **GitHub Actions** (only needed once).
6. Open the site. The first person to open it sets up a name + password and becomes the admin —
   no email needed at all. From inside the app (the ⚙ menu), that person then adds the second
   parent the same way (name + password).

## How it's built

| File | What it is |
| --- | --- |
| `index.html`, `style.css`, `app.js` | The app's screens |
| `data.js` | All Supabase calls (sign-in, reading, saving, realtime updates) |
| `finance.js` | The savings-interest math, color theming, formatting — no Supabase/DOM code |
| `main.js`, `config.js` | Start-up and connection settings |
| `supabase/schema.sql` | Tables, access rules (RLS), and the name+password login functions |
| `.github/workflows/deploy.yml` | On every push to `main`: publish to GitHub Pages |
| `.github/workflows/keepalive.yml` | Pings the database every 3 days so the free project isn't paused |

Each parent signs in with a name and password that map internally to a made-up email address
(`u<hash>@family.invalid`) — Supabase requires an email per account, but no real email is ever used
or needed. Both parents hold the `admin` role: either one can add/edit/remove kids, deposit,
withdraw, and open or close savings plans. Data lives only in Supabase, behind row-level security,
so the public code on GitHub holds no family data.

Backups: the "⬇ גיבוי" button in the top bar downloads everything as one JSON file, any time.
