# MTCPL Cloud — working notes for Claude

The ERP that runs a stone and temple-construction business: blocks come in,
get cut into slabs, get carved on CNC machines, get dispatched to a temple
site, and get invoiced. Alongside that sit Finance, Invoicing, Inventory,
Employees/Salary, Vehicles, a CNC tool store and a few private registers.
Next.js (App Router) + Supabase + Vercel. One owner, about thirty users,
live every day.

Read this before you change anything. It is the house rules, not a history
— the history is in the commit messages, which are written at length.

---

## 1. The one that matters: the dev server is wired to the LIVE database

There is no staging. `.env.local` points at production Supabase. Anything you
insert, update or delete while testing is real company data.

So:

- Test on rows you created, named with a `ZZ ` prefix, and delete them after.
- To try a destructive statement, run it inside a `DO $$ … $$` block that ends
  with `raise exception` so it rolls back. Read the numbers out of the
  exception message. Only run it for real once the rehearsal is right.
- Never `delete` or `update` without a `where` you have checked with a
  `select` first.
- Storage objects cannot be deleted with SQL (`ERROR: 42501`). Use the
  Storage REST API with the service key.

`DEV_BYPASS_AUTH=1` in `.env.local` signs you in as `DEV_MOCK_PROFILE` in
`src/lib/auth.ts`. Its id is the string `dev-user-id`, which is not a UUID, so
anything that writes a `uuid` foreign key (`created_by`, `owner_id`) fails.
To test a real write, temporarily put a real profile id and the role you want
in that mock, leave a `// TEMP` marker on each line you touch, and restore the
file afterwards — `src/lib/auth.ts` is a server module, so the dev server must
be fully restarted, not hot-reloaded, for a change to it to take effect.

## 2. Verifying your work

```bash
npx tsc --noEmit
```

That is the check. There is no eslint config, and `npm run lint` calls
`next lint`, which Next 16 removed.

`next build` is unreliable here — the folder is cloud-synced and the build
trips over `.next` with ENOENT/ENOTEMPTY. Do not read a failure there as a
real failure without checking the error. If you genuinely need a build, point
`distDir` at `/tmp`.

For anything the browser renders, actually look at it. `preview_start` with
the name **MTCPL worktree** (port 3100) or **MTCPL Cloud** (port 3000) from
`.claude/launch.json` at the worktree root. Prefer `read_page` and
`javascript_tool` over screenshots for checking text and state; use a
screenshot when the question is visual. Do not ask the user to check
something you can check yourself.

## 3. Database

Migrations are `supabase/migrations/NNN_name.sql`, numbered in sequence, and
applied **by hand** — nothing runs them automatically. Write the file, apply
it, and say in your summary that it is applied. The next free number is one
above the highest file.

Four Supabase clients, in `src/lib/supabase/`:

- `createServerSupabaseClient()` — the signed-in user, RLS applies.
- `createAdminSupabaseClient()` — service role, bypasses RLS. Most server
  actions use this, because most gating is done in code.
- `createDataClient(role)` — admin for `developer`, session client for
  everyone else, so the developer sees all rows without a special case at
  each call site.
- `createBrowserSupabaseClient()` — the browser; used for direct-to-storage
  uploads so large scans do not pass through the server.

Newer private tables (salary, work log, land) have **RLS enabled with no
policies**: nothing reaches them except the service-role client, and every
query filters on `owner_id` itself. If you add a table like that, say so in
the migration.

**PostgREST silently truncates an uncapped `.select()` at 1000 rows.** No
error, just short data. Any query that can span a month or a whole register
must paginate. This has produced wrong money figures more than once.

## 4. Roles and access

`requireAuth(roles?)` in `src/lib/auth.ts` is the gate. It redirects to
`/login` with no user, `/pending` if inactive, and to the role's own landing
page if the role is not in the list. **`developer` passes everything.**

Each feature keeps its role list in one exported array —
`src/lib/*-access.ts` and `src/lib/*-permissions.ts`. The page, every server
action and any nav entry import that same array. Do not write a role list out
a second time next to the one that exists: a widening that updates one copy
and not the other looks finished and is not.

The roles are in `src/lib/types.ts` as `AppRole`, each with a comment saying
which migration introduced it and what it is for. Read those before inventing
a new one.

## 5. Departments and navigation

A department is a room: a tile in the sidebar, its own set of nav entries, its
own maintenance flag. `src/lib/departments.ts` holds the list, which path
prefixes belong to which department, and which departments each role may use.
`src/lib/nav-registry.ts` holds every page with its roles and department —
the sidebar and the ⌘K palette both read it, which is why it is a plain
module and not a client one.

A route that belongs to no department falls through to Production. If a page's
audience does not live in Production, give it a department that they do.

`profiles.active_department` remembers the room a person was last in, so
reopening the app lands them back there. `effectiveDepartment()` drops a
stored value the role may no longer use, so removing a department does not
strand anybody.

Hidden screens — the personal ledger, the royalty page — are deliberately
**absent** from the nav registry, so page search cannot surface them. Keep it
that way.

## 6. Things that have cost a day before

- **Never import a runtime value from a `"use client"` module into a server
  component.** It becomes a client-reference proxy and throws at runtime while
  type-checking cleanly. Shared constants go in a plain module.
- **A sub-component defined inside a component remounts on every render.** Used
  as `<Section/>`, an input inside it loses focus after one keystroke. Call it
  inline: `{Section({...})}`.
- **A CSS `transform` or `filter` on an ancestor becomes the containing block
  for `position: fixed`.** Modals inside hover-lift cards jitter. Portal them
  to `body`.
- **Slab dimensions are entry order, not roles.** Thickness is the smallest of
  the three. One rule lives in `src/lib/dimensions`; delegate to it rather
  than assuming the third number.
- **Marble blocks are tonnage-based with NULL L×W×H.** Any CFT aggregation
  gets zero for them. Handle it or the report lies.
- **ExcelJS: never set a worksheet's `outlineProperties` together with
  `pageSetup`.** It corrupts the file and Excel refuses to open it. Sanitise
  control characters out of free-text cells too.
- **Page slowness is almost always `await` inside a `for` loop**, not the
  database. Parallelise, and fire counts alongside the first page.

## 7. Git

Work happens on a branch; finished work goes **straight to `main`**, which
deploys to Vercel. The user has asked not to be asked about deploying. The
bar for "finished" is unchanged: it type-checks, and you have seen it work.

Commit messages here are long on purpose. Say what changed, why, what you
decided and what you ruled out, and what you actually verified as opposed to
what you reasoned. They are the project's real record.

Report honestly. If something is untested, say which part. If a number came
from reasoning rather than from running it, say so.
