# PHARN CLI documentation

`pharn` installs [PHARN](https://github.com/pharn-dev/pharn-oss) — a workflow for shipping features right with Claude Code — into your project. Run `pharn init` to detect your project's archetype(s) and install the applicable PHARN **capabilities** (grillers + lenses) from `pharn-dev/pharn-oss`, alongside the fixed product surfaces: the `pharn-*` commands, agents and `.cjs`/`.mjs` hooks under `.claude/`, the contracts, `pharn-core` and floor checkers, four trusted docs, upstream's `LICENSE` copy, and the product-loop boundary contract at `pharn/features/README.md`. It then writes `pharn.config.json` and `pharn.records.json`.

The install copies what upstream's `pharn-install.json` declares, in the `pharn` layout: everything under `pharn/` except `.claude/` and the two JSON files at the project root. A pharn-oss older than 7.21.0 ships no `pharn-install.json` and is refused. The legacy `flat` layout (everything at the root) was removed in v0.21.0: a project still recorded at it is asked to re-run `pharn init` ([support policy](support-policy.md#the-flat-layout-is-removed)).

The CLI version (`pharn --version`) and the content version it installs (`skillsVersion`, from upstream's `SKILLS_VERSION`) are independent numbers — `status` and `update` are keyed to the latter.

## Getting started

- [Getting started](getting-started.md) — prerequisites, first run, post-init workflow

## Commands

- [init](commands/init.md) — detect archetypes and install capabilities (the default command)
- [add](commands/add.md) — add a single capability to an existing project
- [remove](commands/remove.md) (alias `rm`) — remove an installed capability from an existing project
- [uninstall](commands/uninstall.md) — remove PHARN, deleting only the files `pharn` wrote and you did not change
- [update](commands/update.md) — re-fetch installed capabilities at the latest skills version
- [list](commands/list.md) — list installed archetypes + capabilities
- [status](commands/status.md) — read-only version + local-drift check; `--strict` exits 1 on an outdated install, a modified, missing or unreadable file, a surface upstream no longer ships, an unwired hook, or a project settings file that switches the hooks off or a guard fail-open ([the full list](commands/status.md#strict-conditions)), and neither `status` nor `list` is ever blocked by another `pharn` run's lock
- [verify-archive](commands/verify-archive.md) — check a local pharn-oss `.tar.gz` as an install would, with no network (for pharn-oss CI)

## Reference

- [pharn.config.json](reference/pharn-config.md) — config file schema and overwrite behavior
- [pharn.records.json](reference/pharn-records.md) — the per-file install hashes `pharn update` compares against
- [JSON output](reference/json-output.md) — the `--json` reports of `init`, `update`, `status` and `list`: keys, stability rule, real examples
- [What PHARN deletes](reference/deletes.md) — every path a `pharn` command deletes, the check behind each, and what is never deleted
- [update: less common situations](reference/update-advanced.md) — the executable unit, orphans, the `models` block, unreadable or missing files, and the other states most `pharn update` runs never meet
- [The project lock](reference/project-lock.md) — `pharn/.lock`: who takes it, why, and when a stale one is broken
- [Support policy](support-policy.md) — which installs and `pharn` versions are supported, and what is being retired when

## Other

- [Agent skills](https://github.com/pharn-dev/skills) — the optional `pharn-cli` skill that runs these commands for you from Claude Code
- [Troubleshooting](troubleshooting.md) — common failures and `PHARN_DEBUG`
- [Roadmap](roadmap.md) — what's shipped and what's planned
- [Contributing](../CONTRIBUTING.md) — developing the CLI and keeping docs in sync
- [Contributor guide](contributing.md) — quality gates, test map, and the security-sensitive modules
- [Architecture](architecture.md) — how the commands and modules fit together, for maintainers
- [Releasing](RELEASING.md) — maintainer release steps and Trusted Publishing
