# Fieldbeat

**Mobile-first, offline-first PWA for retail field teams.** Sales reps follow a repeating journey
plan, check in at each store inside a GPS geofence, audit the shelf, deliver orders straight from
their van and claim mileage that the system measures for them. Supervisors review off-site
check-ins, load vans and follow a team scorecard. Everything works in stores with no signal.

Fieldbeat is a field-force tracking app (visits, routes, proof of presence, manager review), aimed
at **retail execution**: what was on the shelf, at what price, and what was sold.

## Features

### Journey plan (`REP`)
* Stores repeat on a **4-week cycle**: each store has its visit weeks (e.g. weeks 1 and 3) and a
  weekday. The plan for any date is computed on the phone, no download needed.
* Planned vs done for the day, off-plan visits counted separately.
* **Nearest first**: one GPS fix re-sorts the list by straight-line distance.

### Geofenced check-in
* The check-in compares the phone's fix with the store position. Inside the territory radius
  (default 100 m) it is **on site**. GPS accuracy is credited up to 50 m only, so a vague fix cannot
  pass on its own.
* Outside the radius, or with no fix at all, the rep picks a **reason** (poor GPS, store moved, met
  owner elsewhere, road blocked, other) and the visit goes to the supervisor for **review**.
* One open visit per rep: checking in elsewhere first requires checking out.

### Shelf audit
* For each SKU: in stock or not, our facings, shelf price. Category facings are entered once per
  category.
* Live **audit score out of 100**: availability (40), share of shelf against the SKU's target (30)
  and price compliance within the tolerance around the recommended retail price (30).
* Out-of-stock and off-price SKUs are listed on the spot.

### Van-stock orders
* The rep sells from the stock carried in the van. Order lines are checked against the van, and
  **"buy N, get 1 free"** deals add free units that also come out of the van.
* The server refuses an order the van cannot cover and returns the van's real stock.
* Supervisors **load vans**; the van page shows units left (low stock highlighted) and its value.

### Mileage claims
* Kilometres are **measured** between the day's check-ins in order, never typed in. Rejected
  off-site visits are left out. A daily cap and a rate per km come from the territory.
* One claim per rep per day.

### Supervisor
* **Review** queue for off-site check-ins: accept or reject (you cannot review your own visit).
  Rejected visits do not count in the scorecard or in mileage.
* **Scorecard** (online): strike rate against the journey plan, on-site %, average audit score and
  order value per rep for any period up to 92 days.
* **Weakest shelves**: stores with the lowest average audit score, availability and price compliance.

## Domain commands

| Command | Rules enforced server-side |
| --- | --- |
| `visit.checkIn` | store in the device's territory, one open visit per rep (else conflict), distance and geofence recomputed on the server, reason required off site, review queued |
| `visit.checkOut` | own visit, once, after check-in |
| `audit.submit` | own visit, known SKUs, facings ≤ category facings, one audit per visit, score recomputed |
| `order.place` | open visit, prices and free units from the catalogue, van stock locked and decremented |
| `van.load` | supervisor only |
| `visit.review` | supervisor only, pending visits, not your own |
| `claim.submit` | ≥ 2 visits that day, km from check-ins, rate and cap from the territory, one per day |

## Data model (MariaDB)

`territories` (cycle start, geofence, km rate and cap) → `stores` (channel, synthetic position,
visit pattern, rep) · `skus` (price, RRP, tolerance, target share, deal) · `van_stock`
(`CHECK qty ≥ 0`) · `visits` → `audits` (lines as JSON, one per visit) and `orders` (lines as JSON)
· `mileage_claims` (one per rep and day).

## Sync scope

`X-Sync-Scope` = one or more **territory codes** (e.g. `TERR_01`). SKUs are global. Roles: `REP`,
`SUPERVISOR`.

## Tech stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript (strict) end to end |
| Web client | React 18, React Router, Vite, `vite-plugin-pwa` (Workbox). **Mobile-first** "clipboard" theme: bottom nav on phones, sidebar on desktop, 44 px touch targets, Geolocation API |
| Offline store | IndexedDB via Dexie (`dexie-react-hooks` live queries) |
| API | Node.js 20+, Express, Zod validation |
| Database | MariaDB 10.6+ (InnoDB, utf8mb4) via the official `mariadb` connector |
| Tests | Vitest (pure domain logic in `packages/shared`) |
| Tooling | npm workspaces, `tsx` for dev, `tsup` for server builds. **No Docker required.** |

## Offline-first sync model

```
 ┌──────────── Browser / PWA ─────────────┐          ┌──────────── API (Express) ────────────┐
 │ React UI ──reads──▶ IndexedDB (Dexie)  │          │ POST /api/sync/push                    │
 │    │                     ▲             │  push    │   for each command (in order):         │
 │    └─ command ─▶ outbox ─┼─────────────┼────────▶ │   • idempotency check (mutationId)     │
 │       (+ optimistic row) │             │          │   • Zod validation + domain rules      │
 │                          │  pull       │          │   • write rows in ONE transaction      │
 │       change log ────────┴─────────────┼◀──────── │   • append snapshots to change log     │
 └────────────────────────────────────────┘          │ GET /api/sync/pull?since=<seq>         │
                                                     └──────────────── MariaDB ───────────────┘
```

* **Commands, not row diffs**, re-validated on the server (distance, score, prices and km are
  always recomputed there, so a modified client cannot inflate them).
* **Exactly-once** via client UUIDs; replays return the stored result.
* **Optimistic UI** with `_pending` rows written in the same Dexie transaction as the outbox entry;
  van stock is decremented locally and corrected by the server snapshot.
* **Visible rejections** on the **Sync** screen (retry or discard).
* **Partitioned pull** by territory; sync on start, `online`, tab focus, every 15 s, with
  exponential backoff. The service worker never caches `/api`.

## Getting started (no Docker)

Prerequisites: **Node.js ≥ 20.11** and **MariaDB ≥ 10.6**.

```bash
npm install
cp apps/server/.env.example apps/server/.env   # replace every CAPITALISED placeholder
npm run db:migrate
npm run db:seed                                 # TERR_01: 20 stores, 6 SKUs, 2 reps with stocked vans
npm run dev                                     # API :4000 + PWA :5173
```

The seed uses **synthetic coordinates near 0°N 0°E**. To try check-ins on a real phone, import your
own store list, or check in off site with a reason.

| Command | What it does |
| --- | --- |
| `npm run dev` | API with hot reload + Vite dev server with `/api` proxy |
| `npm run build` | Bundles the API and the PWA |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm test` | Vitest: 4-week cycle, geofence, audit score, free units, van shortfalls, mileage, scorecard |
| `npm run db:migrate` | Applies `apps/server/migrations/*.sql` in order (checksummed) |
| `npm run db:seed` | Placeholder territory, stores, SKUs and vans, published to the change log |

## Identity & privacy

No passwords, API keys, tokens or personal data are in this repository.

* An **identity-aware gateway** (OIDC proxy, mTLS…) must inject `X-Actor-Id`, `X-Actor-Roles` and
  `X-Sync-Scope`; the *Device* screen sets them only for local development.
* Reps are operator codes (`REP_001`), stores are business codes (`STORE_001`) with no name,
  address or phone fields, SKUs carry placeholder labels (`SKU_LABEL_001`). Store coordinates in
  the seed are synthetic.
* **Location is captured only at check-in**, never tracked in the background.
* `.env` is git-ignored; `.env.example` holds placeholders only. Helmet, strict CORS, 1 MB body
  limit, parameterised SQL, append-only command log (`sync_mutations`).

## Repository layout

```
.
├── apps/server/        # Express API: migrations, domain commands, reports, sync engine
├── apps/web/           # React PWA: Dexie mirror + outbox, sync manager, screens
├── packages/shared/    # Zod schemas + pure domain logic (unit-tested)
├── .github/workflows/  # CI: typecheck, test, build
└── LICENSE             # MIT
```

## License

[MIT](./LICENSE) © 2026 benikalonga. Free to use, copy, modify, merge, publish, distribute,
sublicense and sell, for any purpose, provided the copyright and licence notice are kept.
