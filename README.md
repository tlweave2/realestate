# Wholesale CRM

Ranks homes of up to 3 units (a setting) by how likely a deal is: pre-foreclosure, tax default and tax auction lists, liens, equity and house quality. First county: Monterey, CA.

## Run it

### On Coolify (the easy way)

1. In Coolify: **+ New** > **Public Repository**, paste `https://github.com/tlweave2/realestate`, branch `main`.
2. Build Pack: **Docker Compose**. Docker Compose Location: `/docker-compose.coolify.yml`.
3. On the **app** service, set the domain (for example `https://crm.yourdomain.com`). Point that name's DNS at the server.
4. Under **Environment Variables**, fill in `CRM_PASSWORD`. Add `REAPI_KEY` when there's an account, and `CRM_API_KEY` if another app will use the API. Coolify makes the database password itself.
5. **Deploy**. Coolify builds the image, starts Postgres, the app and the worker, and gets the HTTPS certificate.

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

Total = 45% motivation + 35% deal + 20% quality, each 0 to 100. The property page lists every reason. Flags: `TOO_LATE` (sale 5 days out or less), `LOW_EQUITY` (under 20%), `OVER_UNIT_CAP`, `EQUITY_PURCHASER_RULES` (owner-occupied home in foreclosure; California Civil Code 1695 applies, so have a lawyer review the contract). Rules live in `src/lib/score.ts`. `npm run rescore` recomputes everything; run it nightly from cron so sale-date countdowns stay current.

## Layout

- `app/`: pages (Today, Leads, Search, Pipeline, Map, Deals, Buyers, Add, Import, Data), the JSON API and CSV export
- `src/db/schema.ts`: tables
- `src/lib/ingest.ts`: one import path for every source
- `src/lib/sources/`: CSV, county tax list, county map service, trustee notices and RealEstateAPI
- `src/lib/discover.ts`: the target finder; `src/lib/query.ts`: search shared by pages, API and export
- `scripts/`: target finder, county sync, imports, RealEstateAPI pull, migrations, worker schedule, PDF parser
- `test/`: unit tests and the sample-data loader
