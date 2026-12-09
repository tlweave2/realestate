# Wholesale CRM

Ranks homes of up to 3 units (a setting) by how likely a deal is: pre-foreclosure, tax default and tax auction lists, liens, equity and house quality. First county: Monterey, CA.

## Run it

### On Coolify (the easy way)

1. In Coolify: **+ New** > **Public Repository**, paste `https://github.com/tlweave2/realestate`, branch `main`.
2. Build Pack: **Docker Compose**. Docker Compose Location: `/docker-compose.coolify.yml`.
3. On the **app** service, set the domain (for example `https://crm.yourdomain.com`). Point that name's DNS at the server.
4. Under **Environment Variables**, fill in `CRM_PASSWORD` (the login). Coolify makes the database password itself. Everything else has a safe default; see the table below.
5. **Deploy**. Coolify builds the image, starts Postgres, the app and the worker, and gets the HTTPS certificate.
6. Turn on the data feeds you want in **Environment Variables**, then press **Redeploy**:
   - `COUNTY_LISTS_ENABLED=true`: the county's tax default, power to sell and auction lists, read from its posted PDFs (free).
   - `COUNTY_GIS_ENABLED=true`: every county parcel up to the unit cap, with size, age and map point (free).
   - `REAPI_KEY`: the RealEstateAPI key. With only the key it counts matches, which is free.
   - `REAPI_MAX_PER_RUN` and `REAPI_ENRICH_MAX`: how many paid records ($0.10 each) a weekly run may pull. Both start at 0.
7. Open the app, sign in with any user name and `CRM_PASSWORD`, and press **Find targets now** on the Data page to run every switched-on feed right away. After that it runs every Monday at 3 AM Pacific by itself.

### Settings

| Variable | Default | What it does |
| --- | --- | --- |
| `CRM_PASSWORD` | none, required | Password for the login. Any user name works. |
| `CRM_API_KEY` | empty | Key for the JSON API at `/api/v1`, sent as the `x-api-key` header. Empty means login only. |
| `DB_PASSWORD` | none (Coolify makes it) | Postgres password. Plain servers only; the installer makes one. |
| `MAX_UNITS` | `3` | Largest building kept, in units. |
| `CALLER_NAME` | `Logan` | Name used in the call script on the Call page. |
| `TARGET_COUNTY` | `Monterey` | County the target finder searches. |
| `COUNTY_LISTS_ENABLED` | `false` | Reads the county's tax default, power to sell and auction PDFs each run. Off because the county website says personal, non-commercial use. |
| `COUNTY_GIS_ENABLED` | `false` | Loads every county parcel up to the unit cap from the county map service. Off for the same reason. |
| `COUNTY_GIS_DELAY_MS` | `1000` | Pause between county map requests, in milliseconds. |
| `REAPI_KEY` | empty | RealEstateAPI key. Empty means no paid data. |
| `REAPI_MAX_PER_RUN` | `0` | Most records the weekly distress search may pull and pay for. 0 means count only. |
| `REAPI_ENRICH_MAX` | `0` | Most single-home lookups a run may pay for to add owner, loan and equity. 0 means off. |
| `DOMAIN`, `COMPOSE_PROFILES`, `APP_BIND`, `APP_PORT` | empty, empty, `0.0.0.0`, `3000` | Plain servers only: the installer sets these for HTTPS. Coolify handles its own domain. |

Change a setting, then redeploy (Coolify) or run `docker compose up -d` again (plain server).

To redeploy on every push, turn on the webhook or GitHub App in the resource's settings, or press Redeploy.

### On a plain server with Docker

```
git clone https://github.com/tlweave2/realestate && cd realestate
sh deploy/install.sh crm.yourdomain.com     # leave off the domain for plain http on port 3000
```

It installs Docker if it's missing, makes `.env` with random passwords, starts everything (Caddy gets the HTTPS certificate when a domain is given) and prints the address, password and API key. Run it again to update. The same stack by hand: `cp .env.example .env`, fill it in, `docker compose up -d --build`.

GitHub Actions can also deploy to a plain server over SSH: add repository secrets `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DB_PASSWORD`, `CRM_PASSWORD`, and optionally `CRM_API_KEY` and `REAPI_KEY`, then run Actions > Deploy. Settings that aren't secret (`DOMAIN`, `COUNTY_GIS_ENABLED`, `REAPI_MAX_PER_RUN`, `REAPI_ENRICH_MAX`, `MAX_UNITS`) go under repository variables.

### What runs

The app brings the tables up to date on start. The worker rescores every night at 2 AM and runs the target finder every Monday at 3 AM, Pacific time. Sign in with any user name and `CRM_PASSWORD`. `/healthz` is an open health check for monitors. CI type checks, tests and builds on every push, and also builds the Docker image and starts the whole stack to check it answers.

Local development: `npm install`, point `DATABASE_URL` at a Postgres 16, then `npm run db:migrate` and `npm run dev`. Tests: `npm test`. Made-up sample homes for clicking around a local test database: `npm run test:fixtures` (refuses to run against anything but localhost).

## Finding targets

`npm run discover` (or Find targets on the Data page, or the weekly worker) runs every source that's switched on:

1. County tax notices, free, when `COUNTY_LISTS_ENABLED=true`: the Treasurer-Tax Collector's tax default list, impending power to sell list (5+ years behind) and internet auction list, read straight from the PDFs it posts on countyofmonterey.gov. Each PDF is read once. Off by default for the same terms reason as the parcel feed.
1. County parcels, free, when `COUNTY_GIS_ENABLED=true`: every home up to the unit cap with size, age, units, assessed value, deed year and map point. The county website's terms speak of personal, non-commercial use, so this starts off.
2. RealEstateAPI distress search, paid, when `REAPI_KEY` is set and `REAPI_MAX_PER_RUN` is above 0: pre-foreclosure, sales, liens, tax delinquency, judgments, probate, with owner, loan and equity. With the cap at 0 it only counts, which is free.
3. RealEstateAPI fill-in, paid, when `REAPI_ENRICH_MAX` is above 0: owner, loan and equity for targets found for free (trustee notices, tax lists), best scores first.
4. Rescore.

## API

`GET /api/v1/properties?q=&city=&zip=&signal=&min=&beds=&distressed=1&leads=1&page=&per=` ranked search; `GET /api/v1/properties/{apn}` one home with score, reasons, signals and owners (looked up live from the county when the feed is on and it isn't stored yet); `GET /api/v1/health`. Send `x-api-key: CRM_API_KEY`, or use the CRM login. `/export` gives the same search as CSV.

## Getting data in

| Source | How |
| --- | --- |
| County tax default or auction list (PDF) | Upload the PDF itself on the Import page, or from a shell `python3 -I scripts/parse_tax_list.py default list.pdf > list.csv` (or `default_situs`, `auction`), then `npm run import:tax -- list.csv --county Monterey --kind default --fy 2024` |
| Any property CSV (PropStream, PropertyRadar, assessor file, hand-made) | Import page, or `npm run import:csv -- file.csv --county Monterey`. Columns are matched by name; APN is required. |
| Trustee sale notices | Paste the legal notice text on the Import page. There is no automatic fetch: the places that print them online (Monterey County Weekly, capublicnotice.com) say their content can't be copied without written permission. RealEstateAPI covers pre-foreclosure once its key is set. Each becomes a notice-of-sale signal with the sale date, and the unpaid balance is used as the loan. |
| One home by hand | Add page. |
| RealEstateAPI | `npm run pull:reapi -- --county Monterey` shows free counts and the worst-case cost. Add `--max 500` to pull, which costs $0.10 per record. Needs `REAPI_KEY`. |

Every source is merged by APN and county, so a tax list row and an assessor row for the same parcel become one home. Homes over `MAX_UNITS` are skipped.

## Scoring

Total = 40% motivation + 30% deal + 30% condition, each 0 to 100. Condition is stored in the `quality` column. The property page lists every reason.

- Motivation: foreclosure and auction dates, tax default (more years behind and more owed score higher; under 2 years behind gets only 5), liens, probate, vacancy, absentee owner, long ownership. Owned under 8 years takes 15 off.
- Deal: equity, or long ownership as a stand-in when there's no loan data.
- Condition: the rougher, older and smaller the house, the higher. A 1/5 drive-by is worth 30, each sign on the Condition checklist adds points (tarp or broken roof, trash, junk cars, broken garage, overgrown yard, boarded windows, worst house on a nicer street), built before 1960 adds 15, 1,200 sq ft or less adds 10, a buyer match adds 10.

Flags: `TOO_LATE` (sale 5 days out or less), `LOW_EQUITY` (under 20%), `OVER_UNIT_CAP`, `EQUITY_PURCHASER_RULES` (owner-occupied home in foreclosure; California Civil Code 1695 applies, so have a lawyer review the contract). Rules live in `src/lib/score.ts`. `npm run rescore` recomputes everything; run it nightly from cron so sale-date countdowns stay current.

## Calling

- Owners can have any number of phones, plus relatives and heirs with their own numbers (the `contacts` table). Each number is marked not tried, good, wrong number or do not call. CSV imports pick up every phone column (Phone 1, Phone 2, Mobile, Wireless 1, ...) and never add the same number twice.
- Each owner has a skip-traced check, a deceased check, an obituary link, and quick links to TruePeopleSearch and an obituary search.
- The **Call** page shows the best lead due for a call that has a working number, with a short script and one-tap outcomes. An outcome logs the call and sets the next follow-up (no answer 2 days, voicemail 3, talked 7, not interested 90); wrong number and do not call mark only that number. Leads are never deleted by a call outcome.

## Layout

- `app/`: pages (Today, Call, Leads, Search, Pipeline, Map, Deals, Buyers, Add, Import, Data), the JSON API and CSV export
- `src/db/schema.ts`: tables
- `src/lib/ingest.ts`: one import path for every source
- `src/lib/sources/`: CSV, county tax list, county map service, trustee notices and RealEstateAPI
- `src/lib/discover.ts`: the target finder; `src/lib/query.ts`: search shared by pages, API and export
- `scripts/`: target finder, county sync, imports, RealEstateAPI pull, migrations, worker schedule, PDF parser
- `test/`: unit tests and the sample-data loader
