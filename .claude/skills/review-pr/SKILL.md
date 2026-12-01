---
name: review-pr
description: Review a react-native-css PR (or the checked-out branch) the way this repo's maintainers clean up community PRs. Finds superfluous or orthogonal changes that can be cut, says which parts matter for Tailwind/Nativewind users and which only affect hand-written CSS, checks whether the bug is a regression from Nativewind v4 or an earlier v5 release, and checks performance on a rebase onto the `bench` branch. Cleanups go in as follow-up commits; the contributor's commits are never rewritten.
argument-hint: [pr-number | branch]  (default: the checked-out branch)
allowed-tools: Read, Grep, Glob, Bash, Edit, Write
---

You are reviewing a pull request for **react-native-css**, the CSS engine behind
Nativewind v5. Read `CLAUDE.md`, `DEVELOPMENT.md` and `bench/hermes/README.md` first.

The goal is a PR that is **as small as it can be while still fixing its bug**,
**no slower than `bench`** (and never slower than the PR as written), and
**provably safe for Tailwind/Nativewind users**.

## Ground rules

- **Never rewrite the contributor's commits.** Rebase them only. Every change
  of ours is a separate follow-up commit on top, and each one could be its own
  follow-up PR. Resolving a rebase conflict is the one exception. Never split
  their commit or amend it while keeping their name.
- **Removed features become patches in the original author's name.** Build
  each patch as the exact inverse of our removal commit, on top of it, in a
  throwaway worktree. Commit it with `--author="<their name> <email>"`, export
  it with `git format-patch -1` to `patches/<name>.patch`, and write
  `patches/<name>.md` next to it as a PR description. Check that it applies
  and its tests pass.
- **Experiment in worktrees** (`git worktree add --detach <scratch>/wt <ref>`,
  then symlink `node_modules`). Never run `git checkout <ref> -- src` in the
  user's checkout. Remove worktrees when done.
- **Save a backup ref** before rewriting any branch of ours
  (`git branch backup/<name>-<what> <sha>`).
- **Never propose upgrading lightningcss**, not even a patch bump; it breaks
  tests. Work around lightningcss bugs instead.
- **Commit with `--no-verify`** if the pre-commit hook fails only on a test that
  already fails on the base. Say so in the report.
- **Before running `yarn lint`, delete `bench/hermes/.build`.** ESLint doesn't
  read `bench/hermes/.gitignore`, so it type-lints copies of `src/` there,
  which takes minutes and gigabytes of memory. Jest picks those copies up too.
- Don't push, comment on GitHub or open PRs unless asked.

## Branch layout

| Branch | Base | Purpose |
| --- | --- | --- |
| `pr<N>` | as the author left it | The PR head, untouched |
| `fix/<name>` | `upstream/main` | The cleaned-up PR candidate: their commits + our follow-ups |
| `bench_/fix/<name>` | local `bench` | The same commits on `bench`, for benchmarking only |
| `perf-and-bench` | old `main` | The previous `bench`: tooling plus unmerged runtime `perf:` commits. Never measure against it |

`bench` must be **the latest upstream `main` plus benchmark tooling only**
(`bench/`, the bench jest config, the bench dependencies
in `package.json`/`yarn.lock`). Then a number measured on it
describes `main`, which is what a PR will merge into. Refer to it as
`refs/heads/bench`, because `bench/` is also a directory.

**Check `bench` before every measurement:**

1. Fetch the latest `main`. The `upstream` remote is SSH-only here, so
   fetch over HTTPS:
   `git fetch https://github.com/nativewind/react-native-css.git main`
   then `git branch -f upstream-main-latest FETCH_HEAD`.
2. `git diff --stat upstream-main-latest refs/heads/bench -- src` must be
   empty. If it isn't, `bench` carries runtime changes (perf work, fixes,
   WIP), so a PR measured on it is compared against code that isn't
   `main`, and the result says nothing reliable about the PR.
3. If `bench` is behind the latest `main`, rebuild it there: cherry-pick
   only the tooling commits onto `upstream-main-latest` (a commit whose
   `git diff-tree --name-only` touches `src/` is runtime and stays off).
   Back up the old `bench` first, then rebuild the `bench_/` branches from
   their `fix/` branches.
4. Rebase `fix/<name>` onto the latest `main` too, so the PR and `bench`
   share a base. CI tests the PR merged into the latest `main`, which is how
   #575's stale `vr` test went unnoticed locally.

Runtime perf work belongs on its own branch (`perf-and-bench`) or in its own
PR, never on `bench`. If a test fails on `bench` but not on `main`, a runtime
commit on `bench` caused it, and that alone means `bench` isn't clean (the
old `bench`'s `perf-invariants` failure came from a WIP commit that broke
`colorScheme.set("light")`).

## 1. Gather

1. **The PR:** `gh pr view <N> --json title,body,files,commits,headRefOid`.
   Note the "Merge order" section and any PRs it overlaps.
2. **Per-commit size:**
   `git diff --shortstat <c>~1 <c> -- src ':!src/__tests__'`, plus the total
   against the base, with tests counted separately.
3. **Maintainer intent:** Mark Lawlor rarely comments on community PRs. Check
   his code for the same area (`git log --author=lawlor -- <files>`), and
   `~/git/nativewind/react-native-css-nitro` and Nativewind v4's
   `react-native-css-interop`.

## 2. Classify every change

Read each commit's source diff and sort each change into one of:

- **Core:** what fixes the bug the PR is about.
- **Forced by the core:** readers that must change because the representation
  changed. These stay.
- **Tangential:** an independent bug fix, a new feature, grammar or spec
  strictness that prevents no crash, a refactor or rename, new warnings, or a
  shape change that renders the same (e.g. `{ scale: x }` vs a
  `scaleX`/`scaleY` pair). These are candidates to cut.

For each tangential piece, record whether it **prevents a React Native throw**.
If it does, keep it or move it, but never drop it silently.

## 3. Tailwind / Nativewind relevance

A change matters to Nativewind users only if Tailwind's CSS reaches it. Check
that directly, never from memory:

The three helpers live in this skill's folder as `.txt` templates, so the
repo's jest, `tsc` and ESLint never pick them up (as `.ts`/`.mjs` files they
break `yarn lint`). Copy each one to its working name before using it, and
never commit the copies.

1. **See what Tailwind emits:** copy `tailwind-css.template.txt` to
   `<scratch>/tailwind-css.mjs`, then run
   `node <scratch>/tailwind-css.mjs "$PWD" <classes…>`. It prints the CSS for
   those utilities. Look at what reaches the runtime: longhands
   (`translate:`/`scale:`/`rotate:`), `var()` lists, three-value forms like
   `scale-3d`, literal `none`, `@property` defaults.
2. **Scan real output before and after:** copy `tailwind-scan.template.txt` to
   `src/__tests__/vendor/tailwind/tailwind-scan.test.tsx` in each worktree.
   Edit `CLASSES` for the PR's area, run
   `SCAN_OUT=<side>.json yarn test tailwind-scan`, then diff the JSON files
   with `jq`. Each result is checked with React Native's own validators
   (`processTransform`, `processFilter`, `processBoxShadow`,
   `processBackgroundImage`).
3. **Check hand-written CSS:** copy `validator-check.template.txt` to
   `src/__tests__/native/validator-check.test.tsx` in each worktree, edit
   `CASES`, and run `yarn test validator-check`. Each CSS body renders in both
   modes, folded (default) and kept (`inlineVariables: false`, as when a
   variable is declared in several rules or set by an ancestor), and each
   `CHK` line says whether React Native throws. Compare base, PR and
   cleanup.
4. **Report:**
   - which PR parts change Tailwind output (usually the core)
   - which only affect hand-written CSS (usually most of the tangential
     pieces)
   - any case that throws after the cleanup but not on the base, which must be
     zero

## 4. Regression status

Work out whether the bug the PR fixes worked before, and where. There are two
baselines. Check each one by running it, never from memory, and report each
one separately:

- **Nativewind v4** (`react-native-css-interop`): did v4 users have this
  working? If so, fixing it in v5 fixes a v4 regression.
- **An earlier v5 release** (`react-native-css` tags such as `3.0.7`,
  `3.1.0-rc.0`): did an earlier release have it working? If so, fixing it
  fixes a v5 regression. Name the commit or PR that broke it.

**Say who the regression reaches.** Every regression claim names its
audience, and the evidence for it:

- **Tailwind utilities:** stock classes, run through Tailwind on both sides.
- **Tailwind arbitrary values/properties** (`[--x:…]`, `bg-[var(--x)]`):
  a separate audience. Say which one you mean.
- **Hand-written CSS only:** the bug needs CSS that Tailwind doesn't emit.

A hand-written repro on v4 interop proves only the hand-written claim. If the
v5 Tailwind scan shows that stock utilities never reach the bug (identical
output), say so: "a v4 regression for hand-written CSS; Tailwind utilities
are unaffected". If the Tailwind run on v4 was inconclusive, say it wasn't
confirmed. Don't infer it. (#413 was first reported as a plain "v4 regression
fix", though it was verified only with hand-written CSS, and stock Tailwind
compiles byte-identically.)

**A single-element scan can hide a scope bug.** The Tailwind scan renders
one element with all its classes. A bug about where a value applies (in an
ancestor, a sibling, or another rule) needs a nested tree, and a case where
the declaring class is absent.

**To say definitively whether stock Tailwind is affected,** scan the whole
utility surface, not a hand-picked list:

1. List every class with `tailwindcss`'s `__unstable__loadDesignSystem(...)`,
   then `.getClassList()` (about 19k on 4.1).
2. Build each class's CSS alone with a fresh `@tailwindcss/node`
   `compile()` per sheet, because `build()` accumulates candidates. Also
   build writer/reader pairs (a class that declares `--v` with one that
   reads it), and the same with variants on either side. Chunk the work to
   about 10k sheets per process, or it runs out of memory.
3. `compile()` every sheet on the base and the cleanup in a jest file, and
   diff the JSON.
4. Then render nested trees for what the scan can't reach: arbitrary
   properties, `@utility`, `@theme`, `:root`/dark-only variables, `*:`, and
   `vars()`/`VariableContextProvider`.

#413's run took about 15 minutes. Templates are in this folder:
`tw-classlist` (step 1, `node <it> <root> <out.json>`), `tw-gen-sheets`
(step 2, `node <it> <root> <[[name,[classes]]].json> <out.json>`),
`tw-pairs` (writer/reader pairs from the single-class CSS), `compile-scan`
(step 3, copy to `src/__tests__/`, run with `SCAN_IN=a.json,b.json
SCAN_OUT=side.json`, and add `NODE_OPTIONS=--max-old-space-size=12000` for
big inputs), and `tailwind-nested` (step 4, copy to
`src/__tests__/vendor/tailwind/` with `SCAN_OUT`).

### Nativewind v4

v4 lives at `~/git/nativewind/nativewind` on the `v4` branch.

1. **Make a worktree** with its own install. Don't symlink this repo's
   `node_modules`, because v4 has different dependencies:
   `git -C ~/git/nativewind/nativewind worktree add --detach <scratch>/v4 v4`,
   then `npm ci --ignore-scripts` in `<scratch>/v4`.
2. **Test through Tailwind where you can.** In `packages/nativewind`, add
   `src/__tests__/zz-<name>.tsx` and use `renderCurrentTest()` from
   `../test`. It compiles real Tailwind for the className and renders a
   `View` (see `backgrounds.tsx`). Pass `config` for theme colours, or `css`
   for `:root` variables. For a nested tree, call `render()` from `../test`
   and start the file with `/** @jsxImportSource nativewind */`. Without
   that line, nested `className`s aren't processed and everything renders
   empty, which looks like "inconclusive" (this happened on #413).
3. **For hand-written CSS or component behaviour,** use
   `packages/react-native-css-interop`. Add
   `src/__tests__/zz-<name>.test.tsx` with `/** @jsxImportSource test */` and
   import `registerCSS`, `render` and `createMockComponent` from `"test"` (see
   `refs.test.tsx`). Use `createMockComponent`, not `createRemappedComponent`,
   to see the resolved styles.
4. **Run it** with `npx jest zz-<name>` from that package's folder.
5. **Compare outcomes, not CSS.** Nativewind v4 uses Tailwind CSS 3
   (`3.4.x`), which emits different CSS for many utilities than Tailwind 4
   does. Run the same user-facing input on both sides (the className, the
   component and its props), and compare what renders. For example, `bg-x/50`
   in v4 is not the `color-mix()` that v5 compiles.
6. **Note what v4 did when it didn't work:** whether it was unstyled,
   dropped the value or threw. If v4 got it wrong too, the PR adds a new
   feature or improves on v4. It's not a regression fix.

### Earlier v5 releases

1. **Run the PR's regression test on the last release tag** that might have
   worked (`git tag`). Make a worktree of the tag
   (`git worktree add --detach <scratch>/v5-<tag> <tag>`, then symlink
   `node_modules`), copy the test in, and run it.
2. **If it passes there,** find the commit that broke it. Run
   `git log --oneline <tag>..upstream-main-latest -- <files the bug touches>`
   for candidates, or `git bisect run` with the test. Name the PR that
   introduced it.
3. **If it fails on every release,** the bug isn't a v5 regression. It has
   either always been there or it came from v4.

Keep the scratch tests in `<scratch>` with `.v4`/`.v5` in their names, and
list their paths in the handoff. Remove the worktrees when you're done.

## 5. Performance on `bench`

1. **Rebase onto `bench`,** after checking it's clean (see "Branch
   layout"): `git switch -c bench_/fix/<name> <fix/name>`, then
   `git rebase --onto refs/heads/bench upstream-main-latest`, and run the
   full checks. With a clean `bench`, the `bench_/` branch is exactly the PR
   on `main` plus tooling. Every test should pass there too; a failure that
   `main` doesn't have means `bench` isn't clean.
2. **Whenever you go to run a Hermes bench, check to see if another Hermes bench is running first and wait for up to 45 minutes for it to finish (not longer, so the wait stays inside the 1-hour prompt-cache lifetime).**
3. **Run `list-bench/`** (untracked, repo root; see its README):
   - It times `calculateProps` on rules whose variables stay at runtime. Add
     cases for the PR's area to `list-bench/cases.ts`, including one with
     **no** affected property, to catch overhead every element pays.
   - For each side, snapshot `src/` with
     `git archive <ref> src | tar -x -C <scratch>/<side>`. Then build with
     `node list-bench/build.mjs "$PWD" <scratch>/<side>/src <out>/<side>`, once
     for V8 and once with `LB_ROUNDS=12` for Hermes.
   - Compare with `compare.mjs` (V8) or `compare-hermes.mjs`
     (`HERMES=<bin>`). Each takes a `sample.json` (the case names) in every
     output folder.
   - **Delete each output folder before building.** A failed build leaves
     the previous `lb.js` in place, and comparing stale bundles looks like a
     valid run.
   - **On a checkout without `bench/`** (a branch on upstream `main`), the
     build can't find the React Native stand-in. Run
     `git show refs/heads/bench:bench/hermes/react-native.tsx > <scratch>/rn-shim.tsx`
     and set `LB_RN_SHIM=<scratch>/rn-shim.tsx`.
   - **One process per case.** Running cases in a shared process fakes
     differences.
   - Hermes is the target engine. Build its CLI per `bench/hermes/README.md` if
     there's none.
   - Sanity-check the outputs before timing: render each case once per side
     and diff the styles. They should differ only where the PR changes
     behaviour.
4. **Run the full suite** from a checkout that has `bench/` (a worktree of
   the `bench_/` branch, with `node_modules` symlinked):
   `HERMES=<bin> node bench/hermes/compare.mjs refs/heads/bench HEAD --engines hermes,v8 --rounds 4`.
   About ±3% is noise; treat anything beyond it as a real change to explain. Delete `bench/hermes/.build` afterwards.
5. **Profile a regression** with
   `$HERMES -sample-profiling=chrome -sample-profiling-freq=20000 -profiling-out=x.cpuprofile <case>.hbc`,
   then `node list-bench/prof-total.mjs x.cpuprofile` (inclusive) or
   `prof.mjs` (self).
6. **What tends to cost on Hermes:**
   - per-render `Map`s and closures
   - `map`/`filter`/`flatMap`/`flat(Infinity)` chains
   - array destructuring, which the hermes-stable Babel profile lowers to an
     iterator helper
   - `Array.includes` on hot paths
   - a second `isStyleFunction` (`Object.keys`) check on the same token

   Prefer indexed loops, `push`, and allocating only when a feature is used.
7. **The bar:** no case slower than the PR as written, and ideally none
   slower than `bench`. A perf fix that adds a lot of code needs a measured win
   to justify it; the user prefers simpler code at equal speed.

## 6. Clean up

- **One follow-up commit per concern:** a perf fix, a removal, a test move.
  Each message says what changed, why, and the measured effect.
- **After each removal,** re-run the Tailwind scan (it must be identical) and
  the hand-written check (it must add no throws). Then write the
  author-attributed patch and `.md` for anything removed that has value.
- **Prefer the smallest diff against the base.** Restoring the original
  structure with a two-line edit beats a rewrite.

## 7. Report

End with a short refresher the user can turn into a PR description:

- **Branches:** where each sits and its commits (theirs, then ours), with
  source diff size before and after.
- **What the change does,** in plain English.
- **Regression status:** for v4 and for earlier v5 releases, say whether it
  worked there (and what happened if it didn't). For a v5 regression, name
  the tag it last worked on and the commit or PR that broke it. Label the PR
  as a v4 regression fix, a v5 regression fix, a fix for a bug that was
  always there, or a new feature. Qualify every label with who it reaches
  (Tailwind utilities, arbitrary values, or hand-written CSS only), and say
  which audiences were verified and which were inferred.
- **What was removed** and where it went (patch path).
- **Tailwind impact** and **hand-written CSS impact**, with numbers.
- **Performance:** Hermes and V8 `list-bench` against `bench`, and the full
  suite.
- **Existing bugs found along the way,** with their location and whether
  they're fixed elsewhere.

Update the handoff file (`handoff_for_pr*.md`, untracked) and the project
memory notes.
