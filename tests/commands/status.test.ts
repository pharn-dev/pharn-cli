import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import * as clack from '@clack/prompts';
import { restoreNodeVersion, setNodeVersion } from '../helpers.js';
import {
  at,
  capability,
  clearOutput,
  CONSTITUTION,
  downloaded,
  editConfig,
  editRecords,
  exists,
  failures,
  fetched,
  fetchStub,
  legacyInstall,
  HOOK,
  HOOK_SETTINGS,
  installFresh,
  jsonOut,
  lastOutro,
  logs,
  manifestTree,
  NEW_SURFACE,
  notes,
  printed,
  noteTitles,
  PLAN_COMMAND,
  read,
  RELEASE_URL,
  run,
  serveTip,
  SETTINGS,
  SHA_V1,
  SHA_V2,
  stderr,
  stdout,
  tarballUrl,
  upstream,
  snapshot,
  useHarness,
  VERSION_URL,
  watchClones,
  write,
  serveRefusedDest,
} from '../support/harness.js';
import { runStatus } from '../../src/commands/status.js';
import { LOCK_FILE } from '../../src/lib/project-lock.js';
import { runList } from '../../src/commands/list.js';
import { runUpdate } from '../../src/commands/update.js';
import { FLAT_LAYOUT_MESSAGE } from '../../src/lib/pharn-config.js';

vi.mock('@clack/prompts', async () =>
  (await import('../support/clack-stub.js')).clackStub(),
);

useHarness();
afterEach(() => restoreNodeVersion());

// ---------------------------------------------------------------------------
// `pharn status` end to end: a real install (`init --yes`), then states made by
// editing the project or serving another upstream — never by stubbing the
// diff, the index, the hook wiring or the manifest. docs/commands/status.md.
// ---------------------------------------------------------------------------

/** The slice of the `status --json` report these cases read. */
interface StatusJson {
  schemaVersion: number;
  node: { floor: string; running: string; status: string };
  version: {
    installed: string;
    latest: string;
    outdated: boolean;
    ahead: boolean;
    channel: string;
    source: { kind: string; tag: string | null };
  };
  archetypes: string[];
  capabilities: { count: number };
  layout: { recorded: string; upstream: string | null };
  drift: {
    okCount: number;
    modified: string[];
    missing: string[];
    unreadable: { rel: string; reason: string }[];
    absentUpstream: { surface: string; path: string }[];
  } | null;
  hooks: {
    status: string;
    missing: { command: string }[];
    localOnly: unknown[];
  } | null;
  unknownCapabilities: { role: string; name: string; reason: string }[] | null;
  orphans: { path: string; state: string }[] | null;
  models: { verdict: string; conversionNeeded: boolean } | null;
  prettierignore: unknown;
  strict: { enabled: boolean; failed: boolean };
}

/** `pharn status` in text mode; its exit code (`null` on a normal return). */
async function status(
  opts: Parameters<typeof runStatus>[0] = {},
): Promise<number | null> {
  clearAll();
  return run(() => runStatus(opts));
}

/** `pharn status --json`; the one report it printed and the exit code it set. */
async function statusJson(
  opts: Parameters<typeof runStatus>[0] = {},
): Promise<{ report: StatusJson; exitCode: number | undefined }> {
  clearAll();
  process.exitCode = undefined;
  // A finding never calls process.exit under --json: the report is flushed.
  expect(await run(() => runStatus({ json: true, ...opts }))).toBeNull();
  const exitCode = process.exitCode as number | undefined;
  process.exitCode = undefined;
  return { report: jsonOut<StatusJson>(), exitCode };
}

const note = (title: string): string => notes(title).join('\n');

/** Forget all output, the spinner calls included. */
function clearAll(): void {
  clearOutput();
  vi.mocked(clack.spinner).mockClear();
}

/** No clack chrome at all — a `--json` run writes the report and nothing else. */
function expectNoClack(): void {
  for (const fn of [
    clack.intro,
    clack.outro,
    clack.note,
    clack.spinner,
    clack.log.warn,
    clack.log.info,
    clack.log.error,
  ])
    expect(fn as unknown as Mock).not.toHaveBeenCalled();
}

/** A file pharn recorded writing that upstream ships no longer (an orphan). */
const OLD_COMMAND = '.claude/commands/pharn-old.md';
async function installWithOrphan(): Promise<void> {
  upstream.tree[OLD_COMMAND] = 'old command\n';
  await installFresh();
  serveTip(SHA_V1, '1.0.0');
}

describe('pharn status, end to end', () => {
  // A reader never takes the lock: every writer now holds it across its
  // prompts (C5.2), and `status --strict` must stay runnable meanwhile.
  it('reports under a held lock, leaving it in place', async () => {
    await installFresh();
    const lock = JSON.stringify({
      pid: process.pid,
      host: hostname(),
      command: 'update',
      startedAt: new Date().toISOString(),
    });
    write(LOCK_FILE, lock);
    const { report, exitCode } = await statusJson();
    expect(report.version).toMatchObject({ installed: '1.0.0' });
    expect(exitCode).toBeUndefined();
    expect(read(LOCK_FILE)).toBe(lock);
  });

  it('status --json prints one report: current, no drift, then the edit it finds', async () => {
    await installFresh();
    setNodeVersion('24.13.1');
    const { report: clean, exitCode } = await statusJson();
    expect(clean).toMatchObject({
      schemaVersion: 1,
      node: { floor: '24.2.0', running: '24.13.1', status: 'ok' },
      version: { installed: '1.0.0', latest: '1.0.0', outdated: false },
      archetypes: ['lib'],
      capabilities: { count: 1 },
      layout: { recorded: 'pharn', upstream: 'pharn' },
      drift: { modified: [], missing: [], absentUpstream: [] },
      hooks: { status: 'match', missing: [] },
      unknownCapabilities: [],
      orphans: [],
      models: { verdict: 'valid', conversionNeeded: false },
      strict: { enabled: false, failed: false },
    });
    expect(exitCode).toBeUndefined();
    expect(stderr()).toEqual([]);
    expectNoClack();

    writeFileSync(at(PLAN_COMMAND), `edited\n`);
    rmSync(at('pharn/LIMITS.md'));
    const { report: drifted } = await statusJson();
    expect(drifted.drift?.modified).toEqual([PLAN_COMMAND]);
    expect(drifted.drift?.missing).toEqual(['pharn/LIMITS.md']);
    // status is read-only: nothing it reported was put back.
    expect(read(PLAN_COMMAND)).toBe(`edited\n`);
    expect(exists('pharn/LIMITS.md')).toBe(false);
  });

  it('text: a clean install prints VERSION, NODE, MODELS and "No drift", downloads once, and changes nothing', async () => {
    await installFresh();
    fetchStub.mockClear();
    setNodeVersion('24.13.1');
    expect(await status()).toBeNull();

    expect(fetched().filter((u) => u.startsWith(tarballUrl('')))).toHaveLength(
      1,
    );
    expect(noteTitles()).toEqual(['NODE', 'VERSION', 'MODELS', 'DRIFT']);
    expect(note('NODE')).toContain('>= 24.2.0');
    expect(note('NODE')).toContain('v24.13.1');
    expect(note('NODE')).not.toContain('MISMATCH');
    const version = note('VERSION');
    expect(version).toContain('v1.0.0');
    expect(version).toContain('(no newer verified release)');
    expect(version).toMatch(/Channel\s+latest — verified releases/);
    expect(version).toMatch(/Source\s+verified release v1\.0\.0/);
    expect(version).toMatch(/Archetypes\s+lib/);
    expect(version).toMatch(/Capabilities\s+1/);
    expect(note('DRIFT')).toMatch(
      /^No drift — \d+ file\(s\) match pharn-dev\/pharn-oss@v1\.0\.0\.$/,
    );
    expect(lastOutro()).toContain('Read-only — nothing changed.');
  });

  // Text and --json are two renderings of ONE report: every list and count the
  // text prints is the report's, and the text exit is `report.strict.failed`.
  it('text renders the --json report: same drift, orphans and counts, and --strict exits on report.strict.failed', async () => {
    await installWithOrphan();
    writeFileSync(at(PLAN_COMMAND), `edited\n`);
    rmSync(at('pharn/LIMITS.md'));

    const { report, exitCode } = await statusJson({ strict: true });
    expect(report.strict).toEqual({ enabled: true, failed: true });
    expect(exitCode).toBe(1);
    expect(report.drift).toMatchObject({
      modified: [PLAN_COMMAND],
      missing: ['pharn/LIMITS.md'],
    });
    expect(report.orphans?.map((o) => o.path)).toEqual([OLD_COMMAND]);

    expect(await status({ strict: true })).toBe(
      report.strict.failed ? 1 : null,
    );
    const drift = note('DRIFT');
    for (const path of [...report.drift!.modified, ...report.drift!.missing]) {
      expect(drift).toContain(`  ${path}`);
    }
    expect(drift).toContain(`${report.drift!.okCount} file(s) match`);
    for (const { path } of report.orphans!) {
      expect(note('ORPHANED')).toContain(path);
    }
    const version = note('VERSION');
    expect(version).toContain(`v${report.version.installed}`);
    expect(version).toMatch(
      new RegExp(`Capabilities\\s+${report.capabilities.count}`),
    );
    expect(version).toMatch(
      new RegExp(`Archetypes\\s+${report.archetypes.join(', ')}`),
    );

    // Without --strict neither fails, from the same report.
    expect((await statusJson()).report.strict.failed).toBe(false);
    expect(await status()).toBeNull();
  });

  // --- the channel ----------------------------------------------------------

  describe('the channel the config records', () => {
    it('main: --no-drift reads the tip SKILLS_VERSION only, names the channel, and reports behind as outdated', async () => {
      await installFresh({ ref: 'main' });
      fetchStub.mockClear();
      expect(await status({ drift: false })).toBeNull();
      expect(fetched()).toEqual([VERSION_URL]);
      const version = note('VERSION');
      expect(version).toContain('(up to date)');
      expect(version).toContain('main (tip)');
      expect(version).toMatch(
        /Channel\s+main — the pharn-oss tip \(`pharn update --ref latest` follows verified releases\)/,
      );
      expect(noteTitles()).not.toContain('DRIFT');
      expect(lastOutro()).toContain('(drift check skipped)');

      serveTip(SHA_V2, '1.1.0');
      expect(await status({ drift: false })).toBeNull();
      expect(note('VERSION')).toContain(
        'v1.0.0 → v1.1.0 (update available, run `pharn update`)',
      );
      expect(await status({ drift: false, strict: true })).toBe(1);
      // The drift path compares against the tip.
      expect(await status()).toBeNull();
      expect(note('DRIFT')).toContain('DIFFERS FROM pharn-dev/pharn-oss@main');
    });

    it('latest: --no-drift makes ONE request (the release) and names a newer verified release', async () => {
      await installFresh();
      serveTip(SHA_V2, '1.1.0');
      fetchStub.mockClear();
      expect(await status({ drift: false })).toBeNull();
      expect(fetched()).toEqual([RELEASE_URL]);
      expect(note('VERSION')).toContain(
        'v1.0.0 → v1.1.0 (newer verified release v1.1.0 — run `pharn update`)',
      );
      expect(note('VERSION')).not.toContain('update available');

      const { report, exitCode } = await statusJson({
        drift: false,
        strict: true,
      });
      expect(report.version).toMatchObject({
        channel: 'latest',
        source: { kind: 'release', tag: 'v1.1.0' },
        latest: '1.1.0',
        outdated: true,
      });
      expect(report).toMatchObject({
        drift: null,
        hooks: null,
        unknownCapabilities: null,
        orphans: null,
        strict: { enabled: true, failed: true },
      });
      expect(exitCode).toBe(1);
      expect(downloaded()).toBe(false);
    });

    it.each([
      {
        channel: 'latest',
        ref: undefined,
        text: 'ahead of the latest verified release v1.0.0 — installed from main',
      },
      {
        channel: 'main',
        ref: 'main' as const,
        text: 'ahead of pharn-oss main (v1.0.0) — main has moved back; `pharn update --force` downgrades',
      },
    ])(
      'an install AHEAD of $channel is ahead, not outdated, and --strict passes',
      async ({ ref, text, channel }) => {
        await installFresh(ref ? { ref } : {});
        editConfig((c) => {
          c.skillsVersion = '1.2.0';
        });
        expect(await status({ drift: false, strict: true })).toBeNull();
        expect(note('VERSION')).toContain(text);
        expect(note('VERSION')).not.toContain('update available');
        expect(note('VERSION')).not.toContain('newer verified release');

        const { report, exitCode } = await statusJson({
          drift: false,
          strict: true,
        });
        expect(report.version).toMatchObject({
          channel,
          installed: '1.2.0',
          latest: '1.0.0',
          ahead: true,
          outdated: false,
        });
        expect(exitCode).toBeUndefined();
      },
    );
  });

  // --- --strict: which findings fail it, and which never do ------------------

  /** A state made on top of a fresh install, and the status options to run it with. */
  interface StrictRow {
    name: string;
    make: () => void | Promise<void>;
    opts?: { drift?: boolean };
    fails: boolean;
    // Refused before any report: exit 1 with or without --strict.
    refused?: boolean;
  }
  const strictRows: StrictRow[] = [
    {
      name: 'outdated',
      make: () => serveTip(SHA_V2, '2.0.0'),
      opts: { drift: false },
      fails: true,
    },
    {
      name: 'a differing file',
      make: () => write(PLAN_COMMAND, 'edited\n'),
      fails: true,
    },
    {
      name: 'a missing file',
      make: () => rmSync(at('pharn/LIMITS.md')),
      fails: true,
    },
    {
      name: 'an unreadable path (a directory where a file belongs)',
      make: () => {
        rmSync(at(CONSTITUTION));
        mkdirSync(at(CONSTITUTION));
      },
      fails: true,
    },
    {
      name: 'a surface upstream does not ship',
      make: () => {
        delete upstream.tree[HOOK];
      },
      fails: true,
    },
    {
      name: 'a layout mismatch',
      // v0.21.0: a flat install (recorded `flat`) is refused at load with
      // "re-run `pharn init`" — no report, with or without --strict.
      make: () => legacyInstall('flat'),
      fails: true,
      refused: true,
    },
    {
      name: 'an unwired upstream hook',
      make: () => write(SETTINGS, '{}\n'),
      fails: true,
    },
    {
      name: 'hooks wired only in settings.local.json',
      make: () => {
        write(SETTINGS, '{"permissions":{"allow":[]}}\n');
        write('.claude/settings.local.json', HOOK_SETTINGS);
      },
      fails: false,
    },
    { name: 'an orphan', make: () => {}, fails: false },
    {
      name: 'a models block pharn-oss rejects',
      make: () =>
        editConfig((c) => {
          c.models = { stages: { bogus: { model: 'opus', effort: 'high' } } };
        }),
      fails: false,
    },
    {
      name: 'a Node below the floor',
      make: () => setNodeVersion('22.18.0'),
      fails: false,
    },
    {
      name: 'a .prettierignore that does not cover pharn',
      make: () => write('.prettierignore', 'dist/\n'),
      fails: false,
    },
    {
      name: 'an install ahead of its source',
      make: () =>
        editConfig((c) => {
          c.skillsVersion = '1.2.0';
        }),
      opts: { drift: false },
      fails: false,
    },
    // Being ahead never fails --strict on its own, but the drift section still
    // compares against the older source: a byte difference from it does.
    {
      name: 'an install ahead of its source, with drift and no difference',
      make: () =>
        editConfig((c) => {
          c.skillsVersion = '1.2.0';
        }),
      fails: false,
    },
    {
      name: 'an install ahead of its source whose files differ from it',
      make: () => {
        editConfig((c) => {
          c.skillsVersion = '1.2.0';
        });
        write(PLAN_COMMAND, 'edited\n');
      },
      fails: true,
    },
  ];

  it.each(strictRows)(
    '--strict on $name: fails=$fails (text exit and --json exitCode agree)',
    async ({ name, make, opts = {}, fails, refused }) => {
      if (name === 'an orphan') await installWithOrphan();
      else await installFresh();
      await make();

      if (refused) {
        expect(await status(opts)).toBe(1);
        expect(await status({ ...opts, strict: true })).toBe(1);
        clearAll();
        expect(
          await run(() => runStatus({ json: true, strict: true, ...opts })),
        ).toBe(1);
        expect(stdout()).toEqual([]);
        expect(stderr().join('\n')).toContain(FLAT_LAYOUT_MESSAGE);
        return;
      }

      // Without --strict a finding is a report: exit 0.
      expect(await status(opts)).toBeNull();
      expect(await status({ ...opts, strict: true })).toBe(fails ? 1 : null);

      const { report, exitCode } = await statusJson({ ...opts, strict: true });
      expect(report.strict).toEqual({ enabled: true, failed: fails });
      expect(exitCode).toBe(fails ? 1 : undefined);
      // The report is printed either way, and nothing goes to clack.
      expectNoClack();
    },
  );

  // --- the DRIFT section ----------------------------------------------------

  it('DRIFT lists DIFFERS → MISSING → UNREADABLE, each with what to do; nothing is changed', async () => {
    await installFresh();
    write(PLAN_COMMAND, 'edited\n');
    rmSync(at('pharn/LIMITS.md'));
    rmSync(at(CONSTITUTION));
    symlinkSync('elsewhere.md', at(CONSTITUTION));
    expect(await status()).toBeNull();

    const drift = note('DRIFT');
    expect(drift).toContain('DIFFERS FROM pharn-dev/pharn-oss@v1.0.0');
    expect(drift).not.toContain('LOCALLY MODIFIED');
    expect(drift).toContain("keeps files you've edited");
    expect(drift).toContain('`--force` overwrites edits too');
    expect(drift).toContain('pharn/.backup/');
    expect(drift).toContain(
      'Run `pharn update` to restore them (files you edited are kept).',
    );
    // A plain update restores them at any version: no `--force` fallback.
    expect(drift).not.toContain('"Already up to date"');
    expect(drift).not.toContain('pharn update --force');
    expect(drift).toContain('not yet in pharn.config.json');
    expect(drift).toContain('additive-only');
    expect(drift).toMatch(/UNREADABLE — not a regular readable file/);
    expect(drift).toMatch(new RegExp(`${CONSTITUTION} — .*symlink`));
    expect(drift).not.toContain('No drift');
    const differs = drift.indexOf('DIFFERS FROM');
    const missing = drift.indexOf('MISSING');
    expect(differs).toBeLessThan(missing);
    expect(missing).toBeLessThan(drift.indexOf('UNREADABLE'));
    expect(drift).toMatch(
      /\d+ file\(s\) match pharn-dev\/pharn-oss@v1\.0\.0\./,
    );

    const { report } = await statusJson();
    expect(report.drift?.unreadable).toEqual([
      { rel: CONSTITUTION, reason: expect.stringContaining('symlink') },
    ]);

    // Without an unreadable path the subsection is omitted.
    rmSync(at(CONSTITUTION));
    write(CONSTITUTION, 'constitution 1.0.0\n');
    expect(await status()).toBeNull();
    expect(note('DRIFT')).not.toContain('UNREADABLE');
  });

  it('NOT SHIPPED UPSTREAM names each surface the clone ships nothing for, in text and --json', async () => {
    await installFresh();
    delete upstream.tree[HOOK];
    delete upstream.tree['pharn/pharn-core/seam-resolver/SKILL.md'];
    expect(await status()).toBeNull();
    const drift = note('DRIFT');
    expect(drift).toContain(
      'NOT SHIPPED UPSTREAM — pharn-dev/pharn-oss@v1.0.0 has no file here',
    );
    expect(drift).toContain('.claude/hooks (hooks)');
    expect(drift).toContain('pharn/pharn-core (core)');
    expect(drift).not.toContain('No drift');

    const { report } = await statusJson();
    expect(report.drift?.absentUpstream).toEqual(
      expect.arrayContaining([
        { surface: 'hooks', path: '.claude/hooks' },
        { surface: 'core', path: 'pharn/pharn-core' },
      ]),
    );
  });

  // CORE-167: a recorded layout upstream no longer ships.
  // A flat install is made from a pharn-oss this pharn can no longer fetch:
  // installed from today's tree, then put in the flat shape (legacyInstall).
  it('a layout mismatch prints LAYOUT instead of DRIFT, compares nothing, and still checks the hooks', async () => {
    // v0.21.0: there is no layout mismatch to report. A flat clone is refused
    // (detectLayout) before anything is compared; a pharn clone compares as
    // usual, both layouts `pharn`.
    await installFresh();
    expect(await status()).toBeNull();
    expect(noteTitles()).not.toContain('LAYOUT');
    expect(note('DRIFT')).toContain('No drift');

    // A flat pharn-oss predates pharn-install.json: refused at the fetch.
    serveTip(SHA_V1, '1.0.0', { seal: false });
    write(SETTINGS, '{}\n');
    const before = snapshot();
    expect(await status()).toBe(1);
    expect(noteTitles()).not.toContain('DRIFT');
    expect(noteTitles()).not.toContain('ORPHANED');
    expect(noteTitles()).not.toContain('LAYOUT');
    expect(noteTitles()).not.toContain('HOOKS');
    const said = printed();
    expect(said).toContain('ships no pharn-install.json');
    expect(said).toContain('7.21.0');
    expect(said).toContain('--ref main');
    expect(said).not.toContain('"Already up to date"');
    expect(said).not.toContain('--force');
    expect(snapshot()).toEqual(before);

    clearAll();
    expect(await run(() => runStatus({ json: true }))).toBe(1);
    expect(stdout()).toEqual([]);
    expect(stderr().join('\n')).toContain('ships no pharn-install.json');

    // Back on a pharn clone, drift and the hook wiring are checked.
    serveTip(SHA_V1, '1.0.0');
    const { report } = await statusJson();
    expect(report).toMatchObject({
      layout: { recorded: 'pharn', upstream: 'pharn' },
      drift: { modified: [], missing: [] },
      orphans: [],
      hooks: { status: 'missing' },
      unknownCapabilities: [],
      strict: { enabled: false, failed: false },
    });
  });

  // CORE-155: the flat layout is deprecated in v0.20.0, removed in v0.22.0.
  it('DEPRECATED: a flat install is told the layout goes in v0.22.0 and how to move off it, on both paths, never failing --strict', async () => {
    // v0.21.0: no DEPRECATED note — status refuses a flat install (exit 1, on
    // both paths, before any download) with the one re-run-init message.
    await installFresh();
    legacyInstall('flat');
    const before = snapshot();
    fetchStub.mockClear();
    expect(await status({ strict: true })).toBe(1);
    expect(noteTitles()).not.toContain('DEPRECATED');
    expect(noteTitles()).not.toContain('DRIFT');
    const said = printed();
    expect(said).toContain('This project is installed at the flat layout');
    expect(said).toContain('removed in v0.21.0');
    expect(said).toContain('Re-run `pharn init`');
    expect(said).toContain('delete them by hand');
    expect(downloaded()).toBe(false);

    // The recorded layout is read before any clone, so --no-drift refuses too.
    expect(await status({ drift: false })).toBe(1);
    expect(notes('DEPRECATED')).toHaveLength(0);
    expect(printed()).toContain('This project is installed at the flat layout');
    expect(snapshot()).toEqual(before);

    // A config with no `layout` key is the flat layout, refused the same way.
    editConfig((c) => {
      delete (c as { layout?: string }).layout;
    });
    const unkeyed = snapshot();
    expect(await status()).toBe(1);
    expect(notes('DEPRECATED')).toHaveLength(0);
    expect(snapshot()).toEqual(unkeyed);
  });

  it('DEPRECATED is not printed for the pharn layout, and --json carries no notice', async () => {
    await installFresh();
    expect(await status()).toBeNull();
    expect(noteTitles()).not.toContain('DEPRECATED');

    // v0.21.0: a flat install's --json is refused — stdout stays empty and the
    // one message goes to stderr as a plain line, never through clack.
    editConfig((c) => {
      c.layout = 'flat';
    });
    for (const drift of [true, false]) {
      clearAll();
      expect(await run(() => runStatus({ json: true, drift }))).toBe(1);
      expect(stdout()).toEqual([]);
      expect(stdout().join('\n')).not.toMatch(/deprecat/i);
      expect(stderr().join('\n')).toContain(FLAT_LAYOUT_MESSAGE);
      expect(stderr()).toHaveLength(1);
      expectNoClack();
    }
  });

  // --- HOOKS, ORPHANED, PRETTIER, frozen ------------------------------------

  it('HOOKS names an unwired upstream hook as its JSON, says when hooks reach only this user, and is silent when wired', async () => {
    await installFresh();
    expect(await status()).toBeNull();
    expect(noteTitles()).not.toContain('HOOKS');

    write(SETTINGS, '{}\n');
    expect(await status()).toBeNull();
    expect(note('HOOKS')).toContain(
      'PreToolUse [Write]: {"type":"command","command":"node .claude/hooks/guard.cjs"}',
    );
    expect(note('DRIFT')).toContain('No drift');

    write('.claude/settings.local.json', HOOK_SETTINGS);
    expect(await status()).toBeNull();
    expect(note('HOOKS')).toContain('settings.local.json');
    expect(note('HOOKS')).toContain('not for teammates or CI');
    const { report } = await statusJson();
    expect(report.hooks?.status).toBe('local-only');
  });

  // CORE-594: settings that switch the wired guards off, or make one fail
  // open, while the wiring itself matches upstream.
  it('HOOKS names each project settings file that sets disableAllHooks, and --strict exits 1; a file without it passes', async () => {
    await installFresh();
    const withKey = (value: unknown): string =>
      JSON.stringify({
        ...(JSON.parse(HOOK_SETTINGS) as object),
        disableAllHooks: value,
      });

    // Negative control: the key absent, or false, is no finding.
    write(SETTINGS, withKey(false));
    expect(await status({ strict: true })).toBeNull();
    expect(noteTitles()).not.toContain('HOOKS');
    expect((await statusJson()).report.hooks).not.toHaveProperty('disabledIn');

    write(SETTINGS, withKey(true));
    write('.claude/settings.local.json', '{"disableAllHooks": true}\n');
    expect(await status()).toBeNull();
    const hooks = stripVTControlCharacters(note('HOOKS'));
    expect(hooks).toContain('HOOKS OFF');
    expect(hooks).toContain(
      '.claude/settings.json sets "disableAllHooks": true',
    );
    expect(hooks).toContain(
      '.claude/settings.local.json sets "disableAllHooks": true',
    );
    expect(hooks).toContain(
      '~/.claude/settings.json (user level) is not read, so "disableAllHooks" set there is not seen.',
    );
    expect(hooks).toContain(
      'This is a report, not a guard: a setting added after this run is not seen.',
    );
    // The wiring itself matches: no unwired-hook part.
    expect(hooks).not.toContain('Upstream wires');

    expect(await status({ strict: true })).toBe(1);
    const { report, exitCode } = await statusJson({ strict: true });
    expect(report.hooks).toMatchObject({
      status: 'match',
      disabledIn: ['.claude/settings.json', '.claude/settings.local.json'],
    });
    expect(report.strict).toEqual({ enabled: true, failed: true });
    expect(exitCode).toBe(1);

    // --no-drift reads no settings file: only the version is checked.
    expect(await status({ drift: false, strict: true })).toBeNull();
  });

  it('HOOKS reports a guard wired without the "onFailure": "block" upstream gives it, and --strict exits 1', async () => {
    const blocking = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: 'Write',
            hooks: [
              {
                type: 'command',
                command: 'node .claude/hooks/guard.cjs',
                onFailure: 'block',
              },
            ],
          },
        ],
      },
    });
    upstream.tree[SETTINGS] = blocking;
    await installFresh();
    // A fresh install copies upstream's wiring verbatim: fail-closed.
    expect(await status({ strict: true })).toBeNull();
    expect(noteTitles()).not.toContain('HOOKS');

    // The same hook, without the field: wired, but failing open.
    write(SETTINGS, HOOK_SETTINGS);
    expect(await status()).toBeNull();
    const hooks = stripVTControlCharacters(note('HOOKS'));
    expect(hooks).toContain('FAIL-OPEN');
    expect(hooks).toContain(
      '.claude/settings.json: PreToolUse [Write]: {"type":"command","command":"node .claude/hooks/guard.cjs"}',
    );
    expect(hooks).toContain('Add "onFailure": "block" to each of these hooks.');
    expect(hooks).toContain('~/.claude/settings.json (user level) is not read');
    expect(hooks).not.toContain('HOOKS OFF');
    expect(await status({ strict: true })).toBe(1);
    const { report } = await statusJson({ strict: true });
    expect(report.hooks).toMatchObject({
      status: 'match',
      failOpen: [
        {
          file: '.claude/settings.json',
          entry: {
            event: 'PreToolUse',
            matcher: 'Write',
            command: 'node .claude/hooks/guard.cjs',
            args: [],
          },
        },
      ],
    });

    // Unwired altogether: the paste-ready line carries the field.
    write(SETTINGS, '{}\n');
    expect(await status()).toBeNull();
    expect(note('HOOKS')).toContain(
      'PreToolUse [Write]: {"type":"command","command":"node .claude/hooks/guard.cjs","onFailure":"block"}',
    );
    expect(note('HOOKS')).not.toContain('FAIL-OPEN');
  });

  it('ORPHANED names a recorded file upstream stopped shipping — also from a store stamped for another state — and only with a usable store', async () => {
    await installWithOrphan();
    expect(await status()).toBeNull();
    const orphaned = note('ORPHANED');
    expect(orphaned).toContain('UNCHANGED');
    expect(orphaned).toContain(OLD_COMMAND);
    expect(orphaned).not.toContain(PLAN_COMMAND);
    expect(note('DRIFT')).toContain('No drift');

    editRecords((r) => {
      r.skillsVersion = '0.9.0';
    });
    write(OLD_COMMAND, 'MY EDIT\n');
    expect(await status()).toBeNull();
    expect(note('ORPHANED')).toContain(OLD_COMMAND);
    const { report } = await statusJson({ strict: true });
    expect(report.orphans).toEqual([{ path: OLD_COMMAND, state: 'edited' }]);

    // --no-drift never reads for orphans.
    expect(await status({ drift: false })).toBeNull();
    expect(noteTitles()).not.toContain('ORPHANED');
    expect((await statusJson({ drift: false })).report.orphans).toBeNull();

    // No usable store: nothing to name a file by.
    writeFileSync(at('pharn.records.json'), '{ not json');
    expect(await status()).toBeNull();
    expect(noteTitles()).not.toContain('ORPHANED');
    expect((await statusJson()).report.orphans).toBeNull();
  });

  it.each([{}, { drift: false }])(
    'PRETTIER names the lines .prettierignore lacks and pharn update (%j), and is silent once covered',
    async (opts) => {
      await installFresh();
      expect(await status(opts)).toBeNull();
      expect(noteTitles()).not.toContain('PRETTIER');

      write('.prettierignore', 'dist/\n');
      expect(await status(opts)).toBeNull();
      const body = note('PRETTIER');
      expect(body).toContain('.prettierignore does not cover');
      expect(body).toContain(`/${PLAN_COMMAND}`);
      expect(body).toContain('/pharn.config.json');
      expect(body).toContain('pharn update adds them.');
      const { report } = await statusJson(opts);
      expect(report.prettierignore).toMatchObject({ action: 'append' });

      // A plain `update` adds them, at the same version too.
      expect(await run(() => runUpdate({ yes: true }))).toBeNull();
      expect(await status(opts)).toBeNull();
      expect(noteTitles()).not.toContain('PRETTIER');
    },
  );

  it('a frozen capability (upstream ships it, pharn cannot parse it) is named, left out of the diff, and never fails --strict', async () => {
    const FROZEN = 'pharn/pharn-pipeline/grillers/backwards-compat';
    // An `applies` token this pharn does not know: seen, never compared.
    upstream.tree[`${FROZEN}/backwards-compat.md`] = capability(
      'griller',
      '["mobile"]',
      'wip',
    );
    // A lens that parses beside it (pharn-install.json declares each name
    // once, so it has its own name).
    upstream.tree['pharn/pharn-review/compat-lens/compat-lens.md'] = capability(
      'lens',
      '["backend"]',
      'lens',
    );
    await installFresh();
    editConfig((c) => {
      c.capabilities.push(
        { name: 'backwards-compat', role: 'griller', source: 'auto' },
        { name: 'compat-lens', role: 'lens', source: 'manual' },
      );
    });

    expect(await status({ strict: true })).toBe(1);
    const warned = logs('warn').join('\n');
    expect(warned).toContain('could not be read');
    expect(warned).toContain('backwards-compat');
    const drift = note('DRIFT');
    // The lens is compared (its files are missing); the griller is not.
    expect(drift).toContain('pharn/pharn-review/compat-lens/compat-lens.md');
    expect(drift).not.toContain(FROZEN);

    editConfig((c) => {
      c.capabilities = c.capabilities.filter((x) => x.role !== 'lens');
    });
    expect(await status({ strict: true })).toBeNull();
    const { report, exitCode } = await statusJson({ strict: true });
    expect(report.unknownCapabilities).toEqual([
      expect.objectContaining({
        role: 'griller',
        name: 'backwards-compat',
        reason: expect.any(String),
      }),
    ]);
    expect(exitCode).toBeUndefined();

    // A whole clone that parsed: no warning.
    serveTip(SHA_V1, '1.0.0');
    expect(await status()).toBeNull();
    expect(logs('warn').join('\n')).not.toContain('could not be read');
  });

  // --- MODELS (local: --no-drift is enough) ---------------------------------

  const ESC = '\u001b';
  const RLO = '\u202e';
  const LS = '\u2028';
  it.each([
    {
      name: 'resolved stages, a stage without its own entry marked (default)',
      models: {
        stages: {
          default: { model: 'sonnet', effort: 'high' },
          plan: { model: 'opus', effort: 'high' },
          review: { model: 'claude-opus-4-8', effort: 'xhigh' },
        },
      },
      verdict: 'valid',
      has: [
        'default          sonnet · high',
        'plan             opus · high',
        'review           claude-opus-4-8 · xhigh',
        'triage           sonnet · high  (default)',
        'ac-test          sonnet · high  (default)',
        '/pharn-ship and /pharn-loop read this block to pick the model they',
        'Effort is never',
        "A stage you run directly uses its command's own model:/effort:",
        'node pharn/floor/check-model-config.mjs agreement',
      ],
      hasNot: ['not this block', 'no installed stage reads'],
    },
    {
      // v0.21.0: a flat install is refused before MODELS (re-run `pharn
      // init`), so the checker named is always the pharn layout's.
      name: 'a flat install points at the checker under .dev/floor',
      models: { stages: { default: { model: 'opus', effort: 'low' } } },
      verdict: 'valid',
      has: ['node pharn/floor/check-model-config.mjs agreement'],
      hasNot: ['.dev/floor'],
    },
    {
      // CORE-188: an invalid block like any other, its REDs named.
      name: 'the pre-0.7.0 format is a block pharn-oss rejects, its REDs named',
      models: {
        default: { model: 'sonnet-5', effort: 'high' },
        stages: { plan: { model: 'opus-4-8', effort: 'max' } },
      },
      verdict: 'invalid',
      has: [
        "pharn-oss's rules reject this block:",
        'missing required `default` stage entry',
        'stage "plan" model "opus-4-8" is not an alias',
        'Fix it by hand.',
      ],
      hasNot: [
        'sonnet-5 · high',
        'In the format pharn wrote before 0.7.0',
        'converts it',
      ],
    },
    {
      name: "pharn-oss's rules reject it, printed terminal-safe",
      models: {
        stages: {
          default: { model: 'sonnet', effort: 'high' },
          [`pl${ESC}[2Kan`]: { model: 'opus', effort: 'high' },
          review: { model: `${RLO}opus`, effort: 'high' },
        },
      },
      verdict: 'invalid',
      has: [
        "pharn-oss's rules reject this block:",
        'is not a product stage',
        'is not an alias',
        'node pharn/floor/check-model-config.mjs validate',
      ],
      hasNot: [RLO, `${ESC}[2K`],
    },
    {
      name: 'no stages declared',
      models: {},
      verdict: 'no-stages',
      has: ['Declares no stages'],
      hasNot: [],
    },
  ])('MODELS: $name', async ({ models, verdict, has, hasNot }) => {
    await installFresh();
    editConfig((c) => {
      c.models = models;
    });
    // Never a --strict input: the block's verdict is pharn-oss's checker's.
    expect(await status({ drift: false, strict: true })).toBeNull();
    const body = note('MODELS');
    for (const s of has) expect(body).toContain(s);
    for (const s of hasNot) expect(body).not.toContain(s);
    if (verdict === 'no-stages')
      for (const line of body.split('\n'))
        expect(line.length).toBeLessThanOrEqual(70);
    // `conversionNeeded` is a schemaVersion-1 constant (CORE-188).
    expect((await statusJson({ drift: false })).report.models).toMatchObject({
      conversionNeeded: false,
      verdict,
    });
  });

  it('MODELS is omitted when the config carries no models block', async () => {
    await installFresh();
    editConfig((c) => {
      delete c.models;
    });
    expect(await status({ drift: false })).toBeNull();
    expect(noteTitles()).not.toContain('MODELS');
    expect((await statusJson({ drift: false })).report.models).toBeNull();
  });

  // --- NODE -----------------------------------------------------------------

  it.each([
    { node: '24.2.0', status: 'ok', has: ['v24.2.0'], mismatch: false },
    {
      node: '22.18.0',
      status: 'below',
      has: ['>= 24.2.0', 'v22.18.0'],
      mismatch: true,
    },
    { node: 'garbage', status: null, has: ['"garbage"'], mismatch: true },
  ])(
    'NODE on Node $node: reported, never fatal, never a --strict input',
    async ({ node, status: verdict, has, mismatch }) => {
      await installFresh();
      setNodeVersion(node);
      expect(await status({ drift: false, strict: true })).toBeNull();
      const body = note('NODE');
      for (const s of has) expect(body).toContain(s);
      expect(body.includes('MISMATCH')).toBe(mismatch);
      const { report, exitCode } = await statusJson({ strict: true });
      if (verdict) expect(report.node.status).toBe(verdict);
      else expect(report.node.status).not.toBe('ok');
      expect(exitCode).toBeUndefined();
    },
  );

  it('NODE renders before any fetch, so it survives a failed one', async () => {
    await installFresh();
    setNodeVersion('22.18.0');
    failures.release = 403;
    expect(await status({ drift: false })).toBe(1);
    expect(note('NODE')).toContain('MISMATCH');
  });

  // --- failures -------------------------------------------------------------

  const failureRows = [
    {
      name: 'the release cannot be resolved (--no-drift)',
      fail: () => (failures.release = 403),
      opts: { drift: false },
      says: 'Could not resolve the latest verified pharn-dev/pharn-oss release',
    },
    {
      name: 'the release cannot be resolved (drift)',
      fail: () => (failures.release = 403),
      opts: {},
      says: 'Could not resolve the latest verified pharn-dev/pharn-oss release',
    },
    {
      name: 'the tip SKILLS_VERSION cannot be read (main, --no-drift)',
      ref: 'main' as const,
      fail: () => (failures.version = 'throw' as const),
      opts: { drift: false },
      says: 'Could not reach https://raw.githubusercontent.com',
    },
    {
      name: 'the tarball cannot be downloaded',
      fail: () => (failures.tarball = 'throw' as const),
      opts: {},
      says: 'fetch failed',
    },
    {
      name: 'the clone carries a hook name pharn refuses',
      fail: () => {
        upstream.tree['.claude/hooks/bad@name.cjs'] = 'x\n';
      },
      opts: {},
      says: 'bad@name.cjs',
    },
  ];

  it.each(failureRows)(
    'exits 1 when $name: text names it with the PHARN_DEBUG hint; --json leaves stdout empty',
    async ({ ref, fail, opts, says }) => {
      await installFresh(ref ? { ref } : {});
      fail();

      expect(await status(opts)).toBe(1);
      expect(logs('error').join('\n')).toContain(says);
      expect(logs('info').join('\n')).toContain('PHARN_DEBUG=1');

      clearAll();
      expect(await run(() => runStatus({ json: true, ...opts }))).toBe(1);
      expect(stdout()).toEqual([]);
      expect(stderr().join('\n')).toContain(says);
      expect(stderr().join('\n')).toContain(
        'Re-run with PHARN_DEBUG=1 for full error output.',
      );
      expectNoClack();
    },
  );

  it('a release that cannot be resolved downloads nothing; PHARN_DEBUG swaps the hint for the error itself', async () => {
    await installFresh();
    failures.release = 404;
    fetchStub.mockClear();
    expect(await status()).toBe(1);
    expect(downloaded()).toBe(false);

    vi.stubEnv('PHARN_DEBUG', '1');
    clearAll();
    expect(await run(() => runStatus({ json: true }))).toBe(1);
    expect(stdout()).toEqual([]);
    expect(stderr().join('\n')).not.toContain('Re-run with PHARN_DEBUG');
    expect(stderr().length).toBeGreaterThan(1);
  });

  // --- proxy notice ---------------------------------------------------------

  it.each([{}, { drift: false }])(
    'warns once about a configured proxy before the first fetch (%j); --json puts it on stderr',
    async (opts) => {
      await installFresh();
      vi.stubEnv('https_proxy', 'http://proxy.internal:3128');
      vi.stubEnv('HTTPS_PROXY', 'http://proxy.internal:3128');
      fetchStub.mockClear();
      expect(await status(opts)).toBeNull();
      const warns = vi.mocked(clack.log.warn).mock;
      const notices = warns.calls.filter(([m]) =>
        String(m).includes('will not use it'),
      );
      expect(notices).toHaveLength(1);
      expect(warns.invocationCallOrder[0]).toBeLessThan(
        fetchStub.mock.invocationCallOrder[0]!,
      );

      fetchStub.mockClear();
      clearAll();
      vi.mocked(console.error).mockClear();
      expect(await run(() => runStatus({ json: true, ...opts }))).toBeNull();
      expect(stderr().join('\n')).toContain('will not use it');
      expect(stdout().join('\n')).not.toContain('proxy');
      expect(vi.mocked(console.error).mock.invocationCallOrder[0]).toBeLessThan(
        fetchStub.mock.invocationCallOrder[0]!,
      );
      expectNoClack();
    },
  );

  it('says nothing about a proxy when none is set, and warns even when the fetch then fails', async () => {
    await installFresh();
    expect(await status()).toBeNull();
    expect(logs('warn').join('\n')).not.toContain('will not use it');

    vi.stubEnv('https_proxy', 'http://proxy.internal:3128');
    failures.release = 'throw';
    expect(await status({ drift: false })).toBe(1);
    expect(logs('warn').join('\n')).toContain('will not use it');
  });

  // --- hostile upstream text ------------------------------------------------

  it('--json escapes a hostile upstream string on stdout, and it parses back exactly', async () => {
    await installFresh();
    const hostile = `node x${ESC}[2J${RLO}${LS}y`;
    upstream.tree[SETTINGS] = JSON.stringify({
      hooks: {
        Stop: [{ hooks: [{ type: 'command', command: hostile }] }],
      },
    });
    const { report } = await statusJson();
    for (const raw of [ESC, RLO, LS]) expect(stdout()[0]).not.toContain(raw);
    expect(report.hooks?.missing.map((h) => h.command)).toEqual([hostile]);
  });

  // --- configs no command may act on ----------------------------------------

  it('a pre-archetype config is refused before any request', async () => {
    write(
      'pharn.config.json',
      JSON.stringify({ skillsVersion: '1.0.0', modules: [] }),
    );
    expect(await status()).toBe(1);
    expect(logs('error').join('\n')).toContain(
      'legacy module layout (pre-archetype)',
    );
    expect(fetched()).toEqual([]);
  });

  // F-05: a hand-edited `archetypes` is a named refusal (exit 1) in every
  // command that loads the config — never a TypeError, never a fetch.
  describe('an invalid `archetypes` is refused by name, before any request', () => {
    const withArchetypes = async (value: unknown): Promise<void> => {
      await installFresh();
      editConfig((c) => {
        (c as Record<string, unknown>).archetypes = value;
      });
      fetchStub.mockClear();
    };

    it.each([
      ['list', () => runList()],
      ['status', () => runStatus()],
    ])('`%s` (text) exits 1 naming the field', async (_cmd, command) => {
      await withArchetypes('ssr');
      clearAll();
      expect(await run(command)).toBe(1);
      expect(logs('error').join('\n')).toMatch(
        /pharn\.config\.json: archetypes must be/,
      );
      expect(printed()).not.toMatch(/TypeError/);
      expect(fetched()).toEqual([]);
    });

    it.each([
      ['list --json', () => runList({ json: true })],
      ['status --json', () => runStatus({ json: true })],
      [
        'update --dry-run --json',
        () => runUpdate({ dryRun: true, json: true }),
      ],
    ])(
      '`%s` exits 1 with the message on stderr and stdout empty',
      async (_cmd, command) => {
        await withArchetypes('ssr');
        clearAll();
        expect(await run(command)).toBe(1);
        expect(stdout()).toEqual([]);
        expect(stderr().join('\n')).toMatch(
          /pharn\.config\.json: archetypes must be/,
        );
        expect(stderr().join('\n')).not.toMatch(/TypeError/);
        expect(clack.log.error).not.toHaveBeenCalled();
        expect(fetched()).toEqual([]);
      },
    );

    it('an unknown archetype is refused too, never a silent narrowing', async () => {
      await withArchetypes(['ssr', 'bogus']);
      clearAll();
      expect(await run(() => runStatus({ json: true }))).toBe(1);
      expect(stdout()).toEqual([]);
      expect(stderr().join('\n')).toMatch(/archetypes\[1\].*"bogus"/);
    });
  });
});

// CORE-194: status compares against the manifest's install set.
describe('status after an install from pharn-install.json', () => {
  it('reports no drift, then an edit to a new-surface file', async () => {
    serveTip(SHA_V1, '7.20.0', { tree: manifestTree('7.20.0') });
    await installFresh();
    const { report: clean } = await statusJson();
    expect(clean.drift).toMatchObject({
      modified: [],
      missing: [],
      absentUpstream: [],
    });
    writeFileSync(at(NEW_SURFACE), 'edited\n');
    const { report: drifted } = await statusJson();
    expect(drifted.drift?.modified).toEqual([NEW_SURFACE]);
  });
});

// C8.3: a pharn-oss without pharn-install.json (older than 7.21.0) is refused.
describe('status against a pharn-oss older than 7.21.0', () => {
  it.each<[string, boolean]>([
    ['text', false],
    ['--json', true],
  ])(
    'refuses it (%s): exit 1, nothing written, no clone left',
    async (_l, json) => {
      await installFresh();
      serveTip(SHA_V2, '7.20.0', { seal: false });
      const clones = watchClones();
      const before = snapshot();
      expect(await status({ json })).toBe(1);
      const said = printed();
      expect(said).toContain(
        'The fetched pharn-oss (SKILLS_VERSION 7.20.0) ships no pharn-install.json',
      );
      expect(said).toContain('older than 7.21.0');
      if (json) expect(stdout()).toEqual([]);
      expect(snapshot()).toEqual(before);
      expect(clones()).toEqual([]);
    },
  );
});

describe('a release whose manifest names a path outside the outer bound', () => {
  it('status exits 1 with the same refusal and writes nothing', async () => {
    await installFresh();
    const message = serveRefusedDest(SHA_V2, '1.1.0');
    const before = snapshot();
    expect(await status()).toBe(1);
    expect(printed()).toContain(message);
    expect(noteTitles()).not.toContain('DRIFT');
    expect(snapshot()).toEqual(before);
  });
});

describe('status on a refused pharn-oss archive', () => {
  // Every spinner stop line, colour stripped.
  const stops = (): string[] =>
    vi
      .mocked(clack.spinner)
      .mock.results.flatMap((r) =>
        (r.value as { stop: Mock }).stop.mock.calls.map((c) =>
          stripVTControlCharacters(String(c[0] ?? '')),
        ),
      );

  it('stops the spinner with "pharn-oss archive refused", not "Failed to reach"', async () => {
    await installFresh();
    serveTip(SHA_V2, '1.1.0', {
      links: { [CONSTITUTION]: '../.agents/constitution' },
    });
    expect(await status()).toBe(1);
    expect(stops()).toContain('pharn-oss archive refused');
    expect(stops().join('\n')).not.toContain('Failed to reach');
    expect(printed()).toContain(
      `pharn-oss release v1.1.0 (commit ${SHA_V2}) was refused`,
    );
  });

  it('keeps "Failed to reach" for a download that failed', async () => {
    await installFresh();
    failures.tarball = 'throw';
    expect(await status()).toBe(1);
    expect(stops().join('\n')).toContain('Failed to reach');
    expect(stops()).not.toContain('pharn-oss archive refused');
  });
});
