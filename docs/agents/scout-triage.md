# Scout + triage

Goal: find real problems with evidence, then turn every untriaged issue into a labeled, prioritized item the execute loop can pick up. This loop writes no code.

Follow [README.md](README.md) shared rules first.

## 1. Scout (one focus per run)

Pick the focus from the current local hour: `(hour / 4) % 4` → 0 bugs, 1 design drift, 2 performance + accessibility, 3 data + dependencies. Work in a fresh worktree on `origin/main`.

- **Bugs** (Brandon for data/server, Luis for app, Dylan for web/admin): run `npm run verify` and `verify:admin`; read commits merged since the last scout run for regressions; check Vercel runtime errors for the web/admin project if the Vercel tools are available; look for unhandled promise rejections, missing error/empty/loading states, and RLS gaps in `supabase/migrations`.
- **Design drift** (Tregg): compare `app/` and `components/` against the Design Context in CLAUDE.md. Hardcoded colors instead of tokens, the yellow accent used outside scanner/badges/emphasis, covers not being the visual hero, inconsistent spacing or radii, missing reduced-motion handling. Quote the rule each finding breaks.
- **Performance + accessibility** (Luis for app, Dylan for web): list rendering (FlashList usage, keys, memoization), heavy work on the JS thread, image sizes, bundle size for admin; missing accessibility labels/roles, touch targets under 44pt, contrast against the documented tokens.
- **Data + dependencies** (Brandon): `npm audit --omit=dev` at the root and in `admin/`, outdated packages with known CVEs, catalog data checks the existing scripts support in local/read-only mode.

Rules for filing:
- At most 3 new issues per run. Prefer one well-evidenced issue over three vague ones.
- Search first: `gh issue list --repo ghanbak/sw-books --state all --search "<key terms>"`. If it exists, comment new evidence instead of filing a duplicate.
- Use the matching issue form's fields (Bug, Design drift, or Feature) in the body. Include file paths with line numbers and the exact error or rule. Labels: the type label, `source:scout`, the product label. Add it to the Roadmap with Status `Triage`.
- Nothing found → file nothing. Say so in the summary.

## 2. Triage

**README "Current focus" comes first:** while the issue it names is open, only that issue's sub-issues go to `Todo`.

The queue: open issues that aren't assigned to the owner and are either not on the Roadmap yet or have Status `Triage` (or no Status). Also include any issue without sub-issues that the owner unassigned themselves from since its last 🤖 comment (an issue with sub-issues is a feature main issue: unassigning it approves the feature, and it never goes back to `Todo`) (check `gh api repos/ghanbak/sw-books/issues/<n>/timeline` for an `unassigned` event by `ghanbak`). For those, read the owner's latest comments first: their instructions override the issue body, so copy them into the body under "Owner instructions" and set Status `Todo` (never for a sub-issue of #560: leave those in `Backlog`).

For each issue:
- Set the type label, owner agent label (`agent:tregg|luis|dylan|brandon`) and product label (`product:app|web|admin`, `area:data`); add `launch` if it blocks the App Store or Play launch. No other labels.
- Add it to the Roadmap project if missing and set fields: Priority (P0 broken production, auth or data loss; P1 user-visible bug or blocker; P2 normal; P3 nice-to-have), Product, Effort (S/M/L).
- Fill in missing acceptance criteria and a "How to verify" section as a comment if the author left them blank. Note whether the eventual PR will need the owner's review (README "When to assign the owner").
- If the work needs the owner's hands (console, secret, account, device, production data, licence) or a decision only they can make: assign `ghanbak`, comment one line on what's needed, Status `Backlog`.
- **Feature breakdown:** if the issue needs more than one agent (design + mobile + backend, say) or more than one PR to be shippable, make it a feature (README "Feature branches"):
  - Write the shared contract into the parent issue body under "Contract": data shape or API, screens and states, and which sub-issue owns what.
  - Create one sub-issue per piece of work, usually one per agent, each with its own labels, acceptance criteria and Effort S or M, and attach it to the parent (`gh api repos/ghanbak/sw-books/issues/<parent>/sub_issues -F sub_issue_id=<child issue id>`, where the id comes from `gh api repos/ghanbak/sw-books/issues/<child> --jq .id`). Add `Blocked by #<n>` only where parallel work truly isn't possible.
  - Sub-issues go to `Todo` (unless blocked). The main issue is assigned to `ghanbak`, gets an empty `## Owner checklist` section at the end of its body and Status `In Progress`, and stays assigned until the owner approves the feature. Comment on it (`🤖 scout-triage: @ghanbak`) with the breakdown.
- **A finding that fits an open feature** (a main issue with sub-issues; not #560) and has no parent yet becomes a sub-issue of it; never move an issue that already has a parent. Set its Status as for any issue below. If that feature's PR is already open, only a problem the feature itself causes joins it; anything else stays standalone. While #111 is open, what may join #111 is decided by README "Current focus" alone, even when its PR is open. A bug or chore that fits no feature stays standalone and goes to `main`.
- **Native work** (a new native module or config plugin, native `app.json` fields, icons or splash, an Expo SDK upgrade): it belongs inside the feature it serves, as one of its sub-issues. A standalone native change (an SDK upgrade, a native bugfix) is its own issue; its PR goes to `main`, where the `fingerprint` check holds it for the owner (releases.md). Triage never creates release issues; the caretaker does when native code merges.
- Otherwise Status `Todo` if Effort is S or M, else `Backlog` with a comment proposing how to split it.

Keep at most 9 items in `Todo`; extra eligible items stay in `Backlog`, highest priority first.

## 3. Summary
Issues filed (numbers), issues triaged with priority (and which were assigned to the owner), anything P0 called out on its own line.
