# NeedThisDone project instructions

## Canonical sources

`README.md` is the canonical product and operating vision for NeedThisDone.
It defines the active CALMER direction on the dated feature branch, the historical portfolio, the paused assistant experiment,
and the preserved authenticated-system boundaries. Read it before proposing
or changing a workflow,
provider, internal tool, browser surface, or public page.
`ROADMAP.md` is the sole active outcome sequence, route inventory, milestones and proof criteria; it must follow the README rather than redefine it.

Use the factual ledgers for changing execution state:

- `docs/PROJECT_STATUS.md` — implementation state, validation, blockers, and rollback.
- `docs/RELEASE_EVIDENCE.md` — what is verified, pending, or not claimable.
- `docs/launch/LAUNCH_CHECKLIST.md` — numbered hosted-promotion controls.

Do not duplicate changing product claims, milestones, or command inventories in
agent instructions. Active work advances CALMER Home Services on the owner-authorized dated branch and demonstrable application behavior. Follow ROADMAP.md as the sole active implementation roadmap; use README.md for vision and business rules. The former CALMER plan is a compatibility link only. Assistant expansion remains paused unless the owner resumes it.

## Stable safety boundaries

- CALMER must not advertise, accept or perform services requiring specialized licenses, certification, permits or provider registration. Verify uncertain scope before publication; general business compliance remains required.

- Work on the active dated CALMER branch listed in `ROADMAP.md` for this initiative; otherwise use `dev`. Do not alter `production` without explicit approval.
- Keep hosted backup, migration dry run, migration application, deployment,
  secret provisioning, provider activation, Mac activation, and live-action
  approval as separate steps.
- Never reset hosted Supabase, force-push, hard-reset user work, rebase release
  history, or use a destructive hosted rollback. Hosted rollback is forward-only.
- A local Supabase reset is allowed only for the disposable local instance and
  only when the task explicitly calls for it.
- Never print or commit credentials, service keys, or secret environment files.
- Every external message, publication, system change, or spend needs human
  approval. The private worker stays outbound-only and may perform only a
  recorded approved frozen plan; no public route may reach that boundary.
- Supabase is durable product truth and Redis is transient only. Do not add a
  replacement database or vector store.
- Do not treat local tests or deterministic provider doubles as hosted,
  provider, paid-delivery, or customer proof.

## Change discipline

1. Inspect `git status` and preserve existing user changes.
2. Read the relevant canonical source and nested `AGENTS.md` before editing.
3. Make one coherent, tested change; avoid unrelated cleanup.
4. Update the factual ledger when implementation or release evidence changes.
5. When committing is requested, keep the implementation and ledger update in
   the same commit and record validation plus rollback notes.
6. Run the narrowest relevant checks, then the documented release gate when the
   change affects it. Record unavailable checks with an owner and removal date.

Prefer existing validation, timeout, retry, authorization, and evidence
patterns over parallel mechanisms.

Keep brand names out of durable domain identifiers. Reuse first, extend second, create only for a demonstrated gap; preserve existing security boundaries and callers. Version schema, API, UI and tests together and use the existing CI and migration gates. No unreviewed hosted pushes.

For any operational frontend feature, identify the corresponding durable Supabase record, server validation/authorization, migration or existing schema contract, least-privilege grants/RLS, and success/failure tests. Do not mark a workflow operational until persistence and authorization are verified end to end. Clearly label UI-only previews. Follow README and ROADMAP for customer versus operator access; never allow a new customer account to inherit private operator access.

## Subsystem guidance

- `app/lib/AGENTS.md` covers reusable application-library boundaries.
- `supabase/AGENTS.md` covers schema, RLS, migration, and Storage boundaries.
