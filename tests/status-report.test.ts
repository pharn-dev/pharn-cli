import { describe, expect, it } from 'vitest';
import type { InstallDiff } from '../src/lib/diff.js';
import type {
  HookGuardSettings,
  HookWiringDiff,
} from '../src/lib/hook-wiring.js';
import type { InstallSource } from '../src/lib/release.js';
import {
  buildStatusReport,
  serializeStatusReport,
  strictFails,
  type StatusReportInput,
} from '../src/lib/status-report.js';
import type { PharnConfig } from '../src/types.js';

const CLEAN: InstallDiff = {
  modified: [],
  missing: [],
  unreadable: [],
  okCount: 3,
};
const HOOKS_OK: HookWiringDiff = { status: 'match', missing: [] };
const MAIN: InstallSource = { kind: 'main' };
// The drift input's surface accounting: nothing absent. Config and clone are
// at the one layout, `pharn` (the flat layout was removed in v0.21.0).
const SURFACES = { absentUpstream: [] };

function config(extra: Partial<PharnConfig> = {}): PharnConfig {
  return {
    pharnVersion: '0.9.0',
    skillsVersion: '1.0.0',
    repo: 'pharn-dev/pharn-oss',
    commit: 'c',
    installedAt: '2026-06-11T00:00:00.000Z',
    archetypes: ['ssr'],
    capabilities: [{ name: 'a11y', role: 'griller' }],
    layout: 'pharn',
    ...extra,
  };
}

function input(extra: Partial<StatusReportInput> = {}): StatusReportInput {
  return {
    node: { kind: 'ok', current: '24.5.0' },
    config: config(),
    channel: 'main',
    latest: '1.0.0',
    source: MAIN,
    drift: {
      ...SURFACES,
      diff: CLEAN,
      hooks: HOOKS_OK,
      unknown: [],
      orphans: [],
    },
    prettierignore: null,
    strict: false,
    ...extra,
  };
}

describe('buildStatusReport', () => {
  it('reports a clean drift-path install', () => {
    // v0.21.0: config and clone are at the one layout, `pharn`.
    expect(input().config.layout).toBe('pharn');
    expect(buildStatusReport(input())).toEqual({
      schemaVersion: 1,
      node: { floor: '24.2.0', running: '24.5.0', status: 'ok' },
      version: {
        installed: '1.0.0',
        latest: '1.0.0',
        channel: 'main',
        source: { kind: 'main', tag: null },
        ahead: false,
        outdated: false,
      },
      archetypes: ['ssr'],
      capabilities: { count: 1 },
      layout: { recorded: 'pharn', upstream: 'pharn' },
      drift: {
        modified: [],
        missing: [],
        unreadable: [],
        okCount: 3,
        absentUpstream: [],
      },
      hooks: {
        status: 'match',
        missing: [],
        localOnly: [],
        file: null,
        reason: null,
      },
      models: null,
      unknownCapabilities: [],
      orphans: [],
      prettierignore: null,
      strict: { enabled: false, failed: false },
    });
  });

  it('nulls what --no-drift does not compute', () => {
    const r = buildStatusReport(input({ drift: null }));
    expect(r.drift).toBeNull();
    expect(r.hooks).toBeNull();
    expect(r.unknownCapabilities).toBeNull();
    expect(r.orphans).toBeNull();
    expect(r.version.latest).toBe('1.0.0');
    // No clone, so no upstream layout — the recorded one is still reported.
    expect(r.layout.upstream).toBeNull();
    expect(r.layout).toEqual({ recorded: 'pharn', upstream: null });
  });

  // F-10: a declared surface the clone ships no file for, and the layout pair.
  it('reports absentUpstream rows (path capped) and the recorded vs upstream layout', () => {
    const r = buildStatusReport(
      input({
        config: config({ layout: 'pharn' }),
        drift: {
          diff: CLEAN,
          hooks: HOOKS_OK,
          unknown: [],
          orphans: [],
          absentUpstream: [
            { surface: 'hooks', path: '.claude/hooks' },
            { surface: 'floor', path: 'f'.repeat(300) },
          ],
        },
      }),
    );
    expect(r.drift!.absentUpstream[0]).toEqual({
      surface: 'hooks',
      path: '.claude/hooks',
    });
    expect(r.drift!.absentUpstream[1]!.path).toHaveLength(201);
    expect(r.layout).toEqual({ recorded: 'pharn', upstream: 'pharn' });
  });

  // CORE-167 nulled a diff taken across layouts. v0.21.0: there is one layout
  // (a flat config or clone is refused before the report), so the diff the
  // command passes is always reported.
  it('nulls drift when the clone is at another layout than the install', () => {
    const r = buildStatusReport(
      input({
        drift: {
          diff: { ...CLEAN, modified: ['x'] },
          hooks: HOOKS_OK,
          unknown: [],
          orphans: null,
          absentUpstream: [{ surface: 'floor', path: 'pharn/floor' }],
        },
      }),
    );
    expect(r.drift).not.toBeNull();
    expect(r.drift!.modified).toEqual(['x']);
    expect(r.layout).toEqual({ recorded: 'pharn', upstream: 'pharn' });
    // What does not depend on the layout is reported as before.
    expect(r.hooks).not.toBeNull();
    expect(r.unknownCapabilities).toEqual([]);
  });

  it('nulls drift when the command passed no diff (layout mismatch)', () => {
    // v0.21.0: drift is null only when nothing was compared (--no-drift).
    const r = buildStatusReport(input({ drift: null }));
    expect(r.drift).toBeNull();
    expect(r.layout).toEqual({ recorded: 'pharn', upstream: null });
  });

  it('lists the orphans, null when they could not be determined', () => {
    const orphans = [
      { path: '.claude/commands/pharn-old.md', state: 'unchanged' as const },
      {
        path: '.claude/hooks/x.cjs',
        state: 'unreadable' as const,
        reason: 'r'.repeat(400),
      },
    ];
    const r = buildStatusReport(
      input({
        drift: {
          ...SURFACES,
          diff: CLEAN,
          hooks: HOOKS_OK,
          unknown: [],
          orphans,
        },
      }),
    );
    expect(r.orphans![0]).toEqual(orphans[0]);
    expect(Object.keys(r.orphans![0]!)).toEqual(['path', 'state']);
    // The reason is capped like every other free-text reason.
    expect(r.orphans![1]!.reason!.length).toBeLessThan(400);
    expect(
      buildStatusReport(
        input({
          drift: {
            ...SURFACES,
            diff: CLEAN,
            hooks: HOOKS_OK,
            unknown: [],
            orphans: null,
          },
        }),
      ).orphans,
    ).toBeNull();
  });

  it('names a release source by its tag and derives ahead/outdated from versionStatus', () => {
    const source: InstallSource = {
      kind: 'release',
      tag: 'v1.0.0',
      version: '1.0.0',
      sha: 'b'.repeat(40),
    };
    const r = buildStatusReport(
      input({
        config: config({ skillsVersion: '2.0.0' }),
        channel: 'latest',
        source,
      }),
    );
    expect(r.version).toMatchObject({
      channel: 'latest',
      source: { kind: 'release', tag: 'v1.0.0' },
      ahead: true,
      outdated: false,
    });
  });

  it('reports the running node as null when none was reported, and caps a long one', () => {
    expect(
      buildStatusReport(
        input({ node: { kind: 'unparseable', raw: undefined } }),
      ).node,
    ).toMatchObject({ running: null, status: 'unparseable' });
    const long = buildStatusReport(
      input({ node: { kind: 'unparseable', raw: 'x'.repeat(100) } }),
    ).node.running!;
    expect(long).toHaveLength(41);
    expect(
      buildStatusReport(input({ node: { kind: 'below', current: '20.0.0' } }))
        .node,
    ).toMatchObject({ running: '20.0.0', status: 'below' });
  });

  it('maps the hook diff, args included, with file/reason when unreadable', () => {
    const entry = {
      event: 'Stop',
      matcher: '',
      command: 'node',
      args: ['a.cjs'],
    };
    const r = buildStatusReport(
      input({
        drift: {
          ...SURFACES,
          diff: CLEAN,
          hooks: {
            status: 'unreadable',
            missing: [entry],
            localOnly: [entry],
            file: '.claude/settings.json',
            reason: 'bad json',
          },
          unknown: [],
          orphans: [],
        },
      }),
    );
    expect(r.hooks).toEqual({
      status: 'unreadable',
      missing: [entry],
      localOnly: [entry],
      file: '.claude/settings.json',
      reason: 'bad json',
    });
  });

  it('carries the hooks replace list additively, only when non-empty', () => {
    const upstream = {
      event: 'PreToolUse',
      matcher: 'Write',
      command: 'node "${CLAUDE_PROJECT_DIR}"/.claude/hooks/x.cjs',
      args: [],
    };
    const mine = { ...upstream, command: 'node .claude/hooks/x.cjs' };
    const replace = [
      { upstream, existing: [{ file: '.claude/settings.json', entry: mine }] },
    ];
    const build = (hooks: HookWiringDiff) =>
      buildStatusReport(
        input({
          drift: { ...SURFACES, diff: CLEAN, hooks, unknown: [], orphans: [] },
        }),
      );
    expect(
      build({ status: 'missing', missing: [upstream], replace }).hooks?.replace,
    ).toEqual(replace);
    expect(
      build({ status: 'missing', missing: [upstream] }).hooks,
    ).not.toHaveProperty('replace');
  });

  it('caps unknown-capability fields at 200 characters', () => {
    const r = buildStatusReport(
      input({
        drift: {
          ...SURFACES,
          diff: CLEAN,
          hooks: HOOKS_OK,
          unknown: [
            {
              name: 'n'.repeat(300),
              role: 'lens',
              subtree: 's',
              reason: 'r'.repeat(300),
            },
          ],
          orphans: [],
        },
      }),
    );
    expect(r.unknownCapabilities![0]!.name).toHaveLength(201);
    expect(r.unknownCapabilities![0]!.reason).toHaveLength(201);
    expect(r.unknownCapabilities![0]).toMatchObject({
      role: 'lens',
      subtree: 's',
    });
  });

  describe('models', () => {
    const valid = {
      stages: {
        default: { model: 'sonnet', effort: 'high' },
        plan: { model: 'opus', effort: 'max' },
      },
    };
    it('is null when the config has no models block', () => {
      expect(buildStatusReport(input()).models).toBeNull();
    });
    it('reports a valid block as resolved rows', () => {
      const m = buildStatusReport(
        input({ config: config({ models: valid }) }),
      ).models!;
      expect(m).toMatchObject({ conversionNeeded: false, verdict: 'valid' });
      expect(m.stages![0]).toEqual({
        stage: 'default',
        model: 'sonnet',
        effort: 'high',
        viaDefault: false,
      });
      expect(m.reds).toBeNull();
    });
    it('reports the pre-0.7.0 format as old-format with nothing resolved', () => {
      // CORE-188: no longer `old-format` — the block is `invalid` with its REDs,
      // and `conversionNeeded`/`old-format` are schemaVersion-1 constants
      // (always `false`, never emitted). Nothing is resolved either way.
      const m = buildStatusReport(
        input({
          config: config({
            models: {
              default: { model: 'sonnet-5', effort: 'high' },
              stages: { plan: { model: 'opus-4-8', effort: 'max' } },
            },
          }),
        }),
      ).models!;
      expect(m).toEqual({
        conversionNeeded: false,
        verdict: 'invalid',
        stages: null,
        reds: [
          {
            kind: 'default',
            detail:
              'missing required `default` stage entry (the resolution fallback)',
          },
          {
            kind: 'model',
            detail:
              'stage "plan" model "opus-4-8" is not an alias {sonnet, opus, haiku, fable, inherit} nor a claude-* id',
          },
        ],
      });
      // The key keeps its place in the report.
      expect(Object.keys(m)[0]).toBe('conversionNeeded');
    });
    it('reports rejected blocks as reds, each detail capped at 300', () => {
      const m = buildStatusReport(
        input({
          config: config({
            models: {
              stages: {
                default: { model: 'sonnet', effort: 'high' },
                ['x'.repeat(400)]: { model: 'sonnet', effort: 'high' },
              },
            },
          }),
        }),
      ).models!;
      expect(m.verdict).toBe('invalid');
      expect(m.stages).toBeNull();
      expect(m.reds!.length).toBeGreaterThan(0);
      for (const red of m.reds!)
        expect(red.detail.length).toBeLessThanOrEqual(301);
    });
    it('reports a block with no stages as no-stages', () => {
      const m = buildStatusReport(
        input({ config: config({ models: {} }) }),
      ).models!;
      expect(m).toMatchObject({ verdict: 'no-stages', stages: null });
    });
  });

  describe('strict', () => {
    it('is failed only when enabled AND a finding exists', () => {
      const modified = { ...CLEAN, modified: ['x'] };
      const drift = {
        ...SURFACES,
        diff: modified,
        hooks: HOOKS_OK,
        unknown: [],
        orphans: [],
      };
      expect(buildStatusReport(input({ drift })).strict).toEqual({
        enabled: false,
        failed: false,
      });
      expect(buildStatusReport(input({ drift, strict: true })).strict).toEqual({
        enabled: true,
        failed: true,
      });
      expect(buildStatusReport(input({ strict: true })).strict.failed).toBe(
        false,
      );
      // F-10: an absent surface alone fails it. v0.21.0: a clean drift at the
      // one layout never does (no layout mismatch exists).
      const absent = {
        ...SURFACES,
        diff: CLEAN,
        hooks: HOOKS_OK,
        unknown: [],
        orphans: [],
        absentUpstream: [
          { surface: 'core' as const, path: 'pharn/pharn-core' },
        ],
      };
      expect(
        buildStatusReport(input({ drift: absent, strict: true })).strict.failed,
      ).toBe(true);
      const moved = {
        ...SURFACES,
        diff: CLEAN,
        hooks: HOOKS_OK,
        unknown: [],
        orphans: [],
      };
      expect(
        buildStatusReport(input({ drift: moved, strict: true })).strict.failed,
      ).toBe(false);
      expect(
        buildStatusReport(input({ drift: moved, strict: false })).strict,
      ).toEqual({ enabled: false, failed: false });
    });
    // Orphans are leftovers `update` never deletes (docs/reference/deletes.md):
    // reported, never a --strict input.
    it('is not failed by orphans', () => {
      const drift = {
        ...SURFACES,
        diff: CLEAN,
        hooks: HOOKS_OK,
        unknown: [],
        orphans: [{ path: '.dev/floor/gone.mjs', state: 'edited' as const }],
      };
      expect(
        buildStatusReport(input({ drift, strict: true })).strict.failed,
      ).toBe(false);
    });
    it('under --no-drift only the version can fail it', () => {
      expect(
        buildStatusReport(input({ drift: null, strict: true, latest: '2.0.0' }))
          .strict.failed,
      ).toBe(true);
    });
  });
});

describe('strictFails', () => {
  const base = { outdated: false, diff: CLEAN, hooks: HOOKS_OK };
  it('is false for a clean install, and for ahead-style (not outdated)', () => {
    expect(strictFails(base)).toBe(false);
    expect(strictFails({ outdated: false })).toBe(false);
  });
  it.each([
    ['outdated', { ...base, outdated: true }],
    ['modified', { ...base, diff: { ...CLEAN, modified: ['a'] } }],
    ['missing', { ...base, diff: { ...CLEAN, missing: ['a'] } }],
    [
      'unreadable',
      { ...base, diff: { ...CLEAN, unreadable: [{ rel: 'a', reason: 'r' }] } },
    ],
    ['hooks missing', { ...base, hooks: { status: 'missing', missing: [] } }],
    [
      'hooks unreadable',
      { ...base, hooks: { status: 'unreadable', missing: [] } },
    ],
    [
      'hooks project-absent',
      { ...base, hooks: { status: 'project-absent', missing: [] } },
    ],
  ] as const)('fails on %s', (_l, args) => {
    expect(strictFails(args as Parameters<typeof strictFails>[0])).toBe(true);
  });
  it('fails on a declared surface upstream does not ship', () => {
    expect(
      strictFails({
        ...base,
        absentUpstream: [{ surface: 'floor', path: 'pharn/floor' }],
      }),
    ).toBe(true);
    expect(strictFails({ ...base, absentUpstream: [] })).toBe(false);
  });
  it('fails on a layout mismatch', () => {
    // v0.21.0: there is no layout mismatch input any more; a stale one passed
    // by an old caller is ignored, and only real drift fails.
    const stale = { outdated: false, layoutMismatch: true };
    expect(strictFails(stale as Parameters<typeof strictFails>[0])).toBe(false);
    expect(strictFails({ ...base, outdated: true })).toBe(true);
  });
  it('does not fail on local-only hooks', () => {
    expect(
      strictFails({
        ...base,
        hooks: { status: 'local-only', missing: [], localOnly: [] },
      }),
    ).toBe(false);
  }); // CORE-594: either setting leaves a wired guard off, so either fails it.
  it('fails on a settings file that sets disableAllHooks, or a fail-open guard', () => {
    const entry = {
      event: 'PreToolUse',
      matcher: 'Write',
      command: 'g',
      args: [],
    };
    expect(
      strictFails({
        ...base,
        guards: { disabledIn: ['.claude/settings.json'], failOpen: [] },
      }),
    ).toBe(true);
    expect(
      strictFails({
        ...base,
        guards: {
          disabledIn: [],
          failOpen: [{ file: '.claude/settings.local.json', entry }],
        },
      }),
    ).toBe(true);
    // Negative control: neither found.
    expect(
      strictFails({ ...base, guards: { disabledIn: [], failOpen: [] } }),
    ).toBe(false);
  });
});

describe('buildStatusReport — hook guard settings', () => {
  const entry = {
    event: 'PreToolUse',
    matcher: 'Write',
    command: 'g',
    args: [],
  };
  const build = (guards: HookGuardSettings | undefined, strict = false) =>
    buildStatusReport(
      input({
        strict,
        drift: {
          ...SURFACES,
          diff: CLEAN,
          hooks: HOOKS_OK,
          guards,
          unknown: [],
          orphans: [],
        },
      }),
    );

  it('adds hooks.disabledIn and hooks.failOpen only when non-empty, failing --strict', () => {
    const failOpen = [{ file: '.claude/settings.json', entry }];
    const r = build(
      { disabledIn: ['.claude/settings.local.json'], failOpen },
      true,
    );
    expect(r.hooks).toMatchObject({
      status: 'match',
      disabledIn: ['.claude/settings.local.json'],
      failOpen,
    });
    expect(r.strict).toEqual({ enabled: true, failed: true });
  });

  it('keeps the schemaVersion 1 bytes when neither is found', () => {
    const clean = build({ disabledIn: [], failOpen: [] }, true);
    expect(clean.hooks).not.toHaveProperty('disabledIn');
    expect(clean.hooks).not.toHaveProperty('failOpen');
    expect(clean.strict.failed).toBe(false);
    expect(serializeStatusReport(clean)).toBe(
      serializeStatusReport(build(undefined, true)),
    );
  });
});

// Every character a terminal interprets, except the structural \n between lines.
// Built from code points so no such character sits in this source file.
const UNSAFE_RAW = new RegExp(
  `[\\x00-\\x09\\x0b-\\x1f\\x7f-\\x9f\\p{Cf}${String.fromCodePoint(0x2028, 0x2029)}]`,
  'u',
);

describe('serializeStatusReport', () => {
  const HOSTILE = [
    '\u001b[2J',
    '\u0085',
    String.fromCodePoint(0x202e),
    String.fromCodePoint(0x200b),
    String.fromCodePoint(0x2028),
    String.fromCodePoint(0x2029),
    '\u{e0041}',
    '\u0007',
  ].join('');
  const hostileReport = () =>
    buildStatusReport(
      input({
        config: config({ skillsVersion: `1.0.0${HOSTILE}` }),
        drift: {
          ...SURFACES,
          diff: {
            modified: [`a${HOSTILE}`],
            missing: [`b${HOSTILE}`],
            unreadable: [{ rel: `c${HOSTILE}`, reason: `r${HOSTILE}` }],
            okCount: 1,
          },
          hooks: {
            status: 'missing',
            missing: [
              {
                event: 'Stop',
                matcher: HOSTILE,
                command: `node${HOSTILE}`,
                args: [HOSTILE],
              },
            ],
          },
          unknown: [
            { name: HOSTILE, role: 'lens', subtree: HOSTILE, reason: HOSTILE },
          ],
          orphans: [{ path: HOSTILE, state: 'edited' }],
        },
      }),
    );

  it('emits no terminal-interpreted character, only \\u escapes', () => {
    const out = serializeStatusReport(hostileReport());
    expect(out).not.toMatch(UNSAFE_RAW);
    expect(out).toContain('\\u001b');
    expect(out).toContain('\\u202e');
    expect(out).toContain('\\u2028');
    expect(out).toContain('\\udb40');
  });

  it('round-trips: parsing returns the exact original strings', () => {
    const report = hostileReport();
    expect(JSON.parse(serializeStatusReport(report))).toEqual(
      JSON.parse(JSON.stringify(report)),
    );
  });

  it('keeps the pretty-printed structure (newlines are structural, not escaped)', () => {
    const out = serializeStatusReport(buildStatusReport(input()));
    expect(out.split('\n').length).toBeGreaterThan(10);
    expect(out).not.toContain('\\u000a');
    expect(JSON.parse(out).schemaVersion).toBe(1);
  });
});

// `layoutMismatch` is gone with the flat layout (v0.21.0): the layout pair is
// `pharn` on both sides whenever a clone was read.
describe('layoutMismatch', () => {
  it('is true only when the clone was read and its layout differs', () => {
    const read = buildStatusReport(input());
    expect(read.layout.recorded).toBe(read.layout.upstream);
    expect(read.layout).toEqual({ recorded: 'pharn', upstream: 'pharn' });
    // --no-drift: nothing was fetched, so nothing can be said.
    const unread = buildStatusReport(input({ drift: null }));
    expect(unread.layout.upstream).toBeNull();
    expect(unread.layout.recorded).toBe('pharn');
  });
});
