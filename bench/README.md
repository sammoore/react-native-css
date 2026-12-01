# `/bench`

Benchmarks for the native runtime, comparing NativeWind v5 (this package)
with NativeWind v4 when it's installed. They run with their own jest config
(`.config/bench.jest.config.cjs`) and never run as part of `yarn test`.

## Running

From the repo root:

```bash
yarn bench             # development and production React, plain CSS
yarn bench:dev         # development React only
yarn bench:prod        # production React only
yarn bench:tailwind    # both modes, real Tailwind CSS output (see below)
yarn bench:tw-shape    # Tailwind utility shape diagnostic (not a benchmark)
```

v5 always runs. To include NativeWind v4, point `BENCH_NW4_INTEROP` at an
installed `react-native-css-interop` package directory:

```bash
BENCH_NW4_INTEROP=/path/to/node_modules/react-native-css-interop \
  yarn bench
```

| Variable            | Default | Meaning                                                     |
| ------------------- | ------- | ----------------------------------------------------------- |
| `BENCH_RUNS`        | 10      | Timed iterations per scenario                               |
| `BENCH_WARMUP`      | 3       | Untimed iterations before timing (at least 10 for startup)  |
| `BENCH_MEM_RUNS`    | 3       | Forced-GC JS heap measurement passes                        |
| `BENCH_ITEMS`       | 1000    | Items per tree in the suite                                 |
| `BENCH_ROWS`        | 500     | Memoized rows in `group.bench.tsx`                          |
| `BENCH_CSS`         | `plain` | Stylesheet for the suite and startup: `plain` or `tailwind` |
| `BENCH_NW4_INTEROP` | unset   | Path to react-native-css-interop; enables NativeWind v4     |
| `BENCH_PROFILE`     | unset   | Directory to write `.cpuprofile` files to                   |
| `BENCH_SUMMARY`     | auto    | `1` or `0` to force the end-of-run summary on or off        |

Extra arguments are passed to jest, e.g. `yarn bench bench/group.bench.tsx`
runs one file in both modes.

## Output

In an interactive terminal, results are collected and printed as one summary
at the end of the run: a table per React mode and stylesheet or benchmark
file, with the median and (min–max) in ms (or MiB for Memory). When other
libraries ran, a `nw5/<library>` column divides v5's median by theirs: below
1× means v5 is faster. Libraries that were skipped are listed under each mode
with the reason. `yarn bench` prints a single summary covering both modes.

When output isn't a terminal (piped, or CI), each result is instead printed
as it happens, as one `BENCH {...}` JSON line labelled with the library, React
mode and stylesheet. `BENCH_SUMMARY` overrides the choice.

How it works: `harness.ts` appends each result to a temporary file
(`BENCH_RESULTS_FILE`), and the jest reporter (`reporter.cjs`), or the `yarn
bench` runner (`run.cjs`) for both modes, formats it with `summary.cjs` once
everything has finished.

## What is measured

Every library compiles CSS at build time, in the bundler, and at runtime
loads the result once and then resolves styles per component. The
benchmarks time only the runtime part. Each library has an adapter in
`libraries.tsx` that splits its work the same way an app does:

- **Build** (never timed): what the bundler does.
  - v5: `compile()`, shipped as `StyleCollection.inject(<JSON>)`, as its
    Metro transformer does.
  - v4: `cssToReactNativeRuntime()`, shipped as `injectData(<JSON>)`.
- **Load** (timed by the startup benchmark): running that shipped code. The
  artifact is parsed beforehand, as the JS engine does when loading the
  bundle.
- **Render** (timed by the suite): each library's own components.

A few choices keep measurements realistic and comparable:

- **Production mode is production.** With `NODE_ENV=production`, React's
  production builds are used, and `setup.ts` sets `__DEV__` to false, which
  React Native's jest setup otherwise forces to true. React Native and the
  runtime take their production paths.
- **`active:` runs on Pressable.** Measures interaction-state resolution on
  the standard pressable component.
- **Unique rule sets come in two variants.** "repeat" renders the same class
  strings each run (a list remounting the same items), and "first time" uses
  class names no earlier run has used, so no cache can help.

## The suite (`nw5`, `nw4` `.bench.tsx`)

Every library renders the same trees and classes from `suite.tsx`.

- **Themed tree**: key-swap remount, remount with a stable inline style,
  re-render with the same props, re-render with a new inline style, remount
  of wrapped components without classes, and a raw React Native baseline.
  The root provides CSS variables via `vars()`.
- **Theme changes**: mounts the same 2,003-view tree once and toggles
  between light and dark themes, covering every mechanism that applies to
  each library so options can be compared both within and across libraries:
  - `:root prefers-color-scheme`: CSS `:root` light/dark variables switched
    via `Appearance.setColorScheme` (v5) or `colorScheme.set` (v4), with no
    root provider re-render.
  - `dark: utilities`: direct media-query rules (`dark:bg-*` / `dark:text-*`)
    without runtime CSS variables, switched with the same API.
  - `vars() provider`: root `vars()` with a stable subtree so only variable
    consumers re-render.
  - `VariableContextProvider` (v5 only): v5's non-deprecated replacement for
    `vars()`.
  - `useColorScheme + vars()` (v4 only): v4's `ThemeProvider` pattern driven
    by `colorScheme.set`.
- **Targeted scenarios**: flat trees that each isolate one runtime path:
  shared className, unique className strings, unique rule sets (repeat and
  first time), className toggles, an `active:` pseudo-class, a media query,
  and a themed inline-axis border colour (`border-x-<colour>`). Mount
  scenarios mount a fresh tree each run, so nothing held by live components
  carries over.
- **Memory (JS heap)**: mounts the 2,003-view tree, runs warmup remounts,
  forces GC (`--expose-gc` on Node, `gc()` on Hermes), and reports the
  retained JS heap delta in MiB (alongside total JS heap, retained delta
  after unmount, and a raw React Native baseline). Native views and Yoga
  nodes aren't present here.
- **Style checks**: every styled scenario asserts that the first item
  received its styles: border radius and the active theme's primary color
  for the themed and theme-change scenarios (confirming both light and dark
  apply), padding for the targeted scenarios, and the resolved inline border
  color for `border-x-primary`. Shorthand or longhand padding and radius
  both count.
- **Call counts** (v5 only): `calculateProps` calls on first render and per
  timed run. Remounts report 0 per run because the old tree still holds the
  shared style observables; unique rule sets report one call per item.
- **Optional libraries**: `nw4.bench.tsx` runs only when `BENCH_NW4_INTEROP`
  is set, and skips itself otherwise. React, React Native and scheduler are
  then pinned to this package's copies, so a library installed elsewhere
  can't load its own React.

## Stylesheets: plain CSS and Tailwind

`BENCH_CSS` selects the stylesheet for the suite and startup benchmark
(`stylesheets.ts`):

- **`plain`** (default): hand-written CSS, one simple rule per class. Fast to
  build and identical input for every library.
- **`tailwind`**: built at test time with Tailwind CSS v4. v5 gets Tailwind's
  output with NativeWind's theme (`nativewind-theme.css`, a trimmed copy of
  `nativewind/theme`), as a NativeWind v5 app ships: rem-based values,
  utilities that declare their own variables (font weight and text color,
  for example) and runtime-computed declarations.

Both stylesheets define the same class names, so their results compare
directly. Tailwind generates exactly the classes listed in `CLASSES` in
`classes.ts`, plus the `mt-[Npx]` classes for the unique rule set scenarios:
one per item for each render (initial, warmup and timed), 14,000 at the
defaults. **To add a class**, add it to `CLASSES` in `classes.ts` and give
it a rule in `plainCss()` in `stylesheets.ts`.

Things to know about the Tailwind mode:

- **No v4.** NativeWind v4 is built on Tailwind CSS v3, so it is skipped
  under `BENCH_CSS=tailwind`, even when `BENCH_NW4_INTEROP` is set.
- **Rem sizing.** Tailwind sizes are in rem: `p-4` and `rounded-2xl` are
  1rem (14px for v5); plain CSS is 16px.
- **Theme colors need two declarations (v5).** The project colors
  (`bg-primary`, `bg-gray`, `text-typography`) come from an `@theme` block
  plus a dark-mode `:root` override. v5's compiler inlines any CSS variable
  declared exactly once, which would turn these utilities into static colors
  and skip runtime variable resolution. Declaring light and dark keeps them
  as runtime variables for `:root prefers-color-scheme`, `vars()`, and
  `VariableContextProvider`, while `bg-*-light` / `dark:bg-*-dark` are
  declared once so the `dark:` utility scenario resolves static colors
  without variable lookup.

  The same applies to apps: a color declared once in `@theme` can't be
  overridden with `vars()` or `<VariableContextProvider>`. Declare it more
  than once, or use the compiler's `inlineVariables.exclude` option.

- **Build time.** Each test file builds its stylesheet once, in a
  `beforeAll`.

## Other benchmarks

- **`startup.bench.tsx`**: loading a large stylesheet (about 2,000 classes)
  into each library's runtime: cold, as at launch, and reloading it
  unchanged, as on a Fast Refresh. Follows `BENCH_CSS`. v4 stores the rules
  and initializes each one the first time it's used, so its load is cheap
  and that cost appears in the suite's mount times instead.
- **`group.bench.tsx`** (v5 only): re-render cost of a `group` parent above
  memoized rows, versus a plain parent, with row and styled-component render
  counts. Uses its own small stylesheet; `BENCH_CSS` doesn't affect it.
- **`tw-shape.diag.tsx`**: not a benchmark. Reports each Tailwind utility's
  runtime shape in v5 (declares variables, declares a container, reads
  variables, conditional, runtime-computed, animated). Set `TW_CLASSES` to
  inspect your own list.

## Interpreting results

These benchmarks run in Node, on V8, which compiles hot code to machine code
as it runs. Apps run on Hermes, which precompiles to bytecode and does far
less runtime optimization.

Startup is the clearest case. In an app the stylesheet module runs once, on
a cold engine; here it runs many times after warmup, so the startup
benchmark measures the work each library does, not first-run engine cost.

Use these results to explain why a library costs what it does (cache hits,
render counts, which path is taken) and to catch regressions. For how fast
a library is in an app, measure on a device.

To run the suite on Hermes, or to compare commits on Hermes and V8, see
[`bench/hermes/README.md`](./hermes/README.md).

## Profiling and isolation

Profiling is opt-in with `BENCH_PROFILE=<dir>` and runs as a separate pass
after timing, so it never affects the timed runs. The config uses a single
worker so suites don't compete for CPU. Timings come from
`process.hrtime.bigint()`, because React Native's jest setup replaces
`performance.now()` with a millisecond-resolution clock.
