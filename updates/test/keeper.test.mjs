import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkPolicy, checksAnswer, inWindow, parseUpdates, pauseNow, pullLevel, updateLevel } from '../keeper/rules.mjs';
import { mainAnswer, run } from '../keeper/index.mjs';

const template = JSON.parse(readFileSync(new URL('../templates/update-policy.json', import.meta.url), 'utf8'));
const policy = { ...template, automatic: 2, approval: ['medusa-payment-paystack'] };
const NIGHT = new Date('2027-01-12T02:30:00Z'); // a Tuesday
const message = (items) => ['Bump things', '', ...items.map((u) => `Updates \`${u.name}\` from ${u.from ?? '1.0.0'} to ${u.to}`), '', '---', 'updated-dependencies:',
  ...items.flatMap((u) => [`- dependency-name: "${u.name}"`, `  dependency-version: ${u.to}`, '  dependency-type: direct:production', ...(u.type ? [`  update-type: version-update:semver-${u.type}`] : []), ...(u.group ? [`  dependency-group: ${u.group}`] : [])]), '...', '', 'Signed-off-by: dependabot[bot]'].join('\n');

test('reads the list Dependabot signs', () => {
  assert.deepEqual(parseUpdates(message([{ name: '@nestjs/core', from: '12.7.3', to: '12.7.6', type: 'patch', group: 'patch' }])),
    [{ name: '@nestjs/core', to: '12.7.6', use: 'direct:production', type: 'patch', group: 'patch', from: '12.7.3' }]);
  assert.deepEqual(parseUpdates('Bump things'), []);
});

test('gives each update its level', () => {
  const level = (name, to, type) => updateLevel({ name, to, type }, policy).level;
  assert.equal(level('maplibre-gl', '6.23.1', 'patch'), 1);
  assert.equal(level('playwright', '1.66.1', 'minor'), 2);
  assert.equal(level('fflate', '0.8.5', 'patch'), 2); // before 1.0 everything counts one step more
  assert.equal(level('drizzle-orm', '0.46.0', 'minor'), 3);
  assert.equal(level('next', '16.5.4', 'patch'), 2); // careful: one step more
  assert.equal(level('next', '16.6.0', 'minor'), 3);
  assert.equal(level('typescript', '7.0.0', 'major'), 3);
  assert.equal(level('medusa-payment-paystack', '1.2.4', 'patch'), 3);
  assert.equal(level('@types/node', '26.6.12', 'major'), 4);
  assert.equal(level('@types/node', '24.20.0', 'minor'), 2);
  assert.equal(level('thing', '2.0.0-rc.1', 'patch'), 4);
  assert.equal(level('thing', 'sha256:abc', 'patch'), 3);
  assert.equal(level('thing', '1.2.3', undefined), 3);
});

test('a pull request is as difficult as its most difficult part, and as the files it touches', () => {
  const ok = [{ name: 'a', to: '1.0.1', type: 'patch' }];
  assert.equal(pullLevel(ok, ['package.json', 'apps/api/package.json', 'pnpm-lock.yaml'], policy).level, 1);
  assert.equal(pullLevel([...ok, { name: 'b', to: '2.0.0', type: 'major' }], ['package.json'], policy).level, 3);
  for (const path of ['.github/workflows/verify.yml', 'ops/Dockerfile.api', 'evil-package.json', 'apps/package.json/x']) assert.equal(pullLevel(ok, [path], policy).level, 3, path);
  assert.equal(pullLevel([], ['package.json'], policy).level, 3);
  assert.equal(pullLevel(ok, [], policy).level, 3);
});

test('checks: required ones must pass, others must not fail, the newest of a name counts', () => {
  const c = (name, conclusion, at = '1') => ({ name, status: conclusion ? 'completed' : 'in_progress', conclusion, started_at: at });
  assert.equal(checksAnswer(['verify'], [c('verify', 'success'), c('extra', 'skipped')], []).state, 'passed');
  assert.equal(checksAnswer(['verify'], [c('verify', 'skipped')], []).state, 'failed');
  assert.equal(checksAnswer(['verify'], [c('verify', 'success'), c('extra', 'failure')], []).state, 'failed');
  assert.equal(checksAnswer(['verify'], [c('verify', 'success', '2'), c('verify', 'failure', '1')], []).state, 'passed');
  assert.equal(checksAnswer(['verify'], [c('verify', null)], []).state, 'waiting');
  assert.equal(checksAnswer(['verify'], [], []).state, 'waiting');
  assert.equal(checksAnswer(['Owner approval'], [], [{ context: 'Owner approval', state: 'pending' }]).state, 'waiting');
  assert.equal(checksAnswer(['Owner approval'], [], [{ context: 'Owner approval', state: 'success' }]).state, 'passed');
});

test('hours and pauses', () => {
  assert.equal(inWindow(policy.window, NIGHT), true);
  assert.equal(inWindow(policy.window, new Date('2027-01-12T06:00:00Z')), false);
  assert.equal(inWindow(policy.window, new Date('2027-01-16T02:30:00Z')), false); // Saturday
  assert.equal(inWindow({ ...policy.window, timezone: 'Africa/Nairobi' }, NIGHT), true);
  const group = { stop: false, pauses: [{ from: '2027-01-12T00:00:00Z', to: '2027-01-13T00:00:00Z', why: 'opening', projects: ['WB-DevWorld/A'] }] };
  assert.equal(pauseNow(policy, group, 'wb-devworld/a', NIGHT), 'opening');
  assert.equal(pauseNow(policy, group, 'WB-DevWorld/B', NIGHT), null);
  assert.match(pauseNow(policy, null, 'x', NIGHT), /could not be read/);
  assert.match(pauseNow(policy, { stop: true, why: 'incident' }, 'x', NIGHT), /incident/);
  assert.match(pauseNow(policy, { stop: false, pauses: [{ from: 'soon', to: 'later', why: 'x' }] }, 'x', NIGHT), /can't be read/);
});

test('a policy with a mistake is refused; the shared files are right', () => {
  assert.deepEqual(checkPolicy(template), []);
  assert.ok(checkPolicy({ ...template, automatic: 3 }).length);
  assert.ok(checkPolicy({ ...template, files: [] }).length);
  assert.ok(checkPolicy({ ...template, window: { ...template.window, timezone: 'Nowhere/Town' } }).length);
  assert.ok(checkPolicy(undefined).length);
  const group = JSON.parse(readFileSync(new URL('../group.json', import.meta.url), 'utf8'));
  assert.equal(typeof group.stop, 'boolean');
  for (const pause of group.pauses) assert.ok(Date.parse(pause.from) <= Date.parse(pause.to) && pause.why);
  assert.equal(group.projects, undefined); // the list of projects is private
});

test('the newest finished run of the main line counts, a cancelled one does not', () => {
  const r = (event, status, conclusion, head_sha) => ({ event, status, conclusion, head_sha });
  assert.deepEqual(mainAnswer([r('push', 'completed', 'cancelled', 'c'), r('pull_request', 'completed', 'failure', 'x'), r('push', 'completed', 'success', 'b')]).good, true);
  assert.equal(mainAnswer([r('push', 'completed', 'success', 'b')], 'b').current, true);
  assert.equal(mainAnswer([r('push', 'completed', 'cancelled', 'c'), r('push', 'completed', 'success', 'b')], 'c').current, false);
  assert.equal(mainAnswer([r('push', 'in_progress', null, 'c'), r('push', 'completed', 'success', 'b')]).busy, true);
  assert.equal(mainAnswer([]).good, null);
});

// A small GitHub that remembers what was written.
function world({ pulls, runs, group = { stop: false, pauses: [] }, records, head = 'a'.repeat(40), fail = () => false, own = policy, issues = [], sites = [{ name: 'staging', healthy: true, revision: null }] }) {
  const writes = [];
  const b64 = (v) => ({ content: Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64') });
  const call = async (path, { method = 'GET', body, missing } = {}) => {
    const [p] = path.split('?');
    if (method !== 'GET' && fail(p)) throw new Error(`GitHub answered ${fail(p) === true ? 500 : fail(p)} to ${method} ${p}`);
    if (method !== 'GET') { writes.push({ method, p, body }); return p.endsWith('/merge') ? { sha: 'm'.repeat(40) } : { sha: 'n'.repeat(40) }; }
    if (p === 'repos/o/r') return { default_branch: 'main' };
    if (p === 'repos/o/r/contents/.github/update-policy.json') return b64(own);
    if (p.startsWith('repos/WB-DevWorld/')) { if (!group) throw new Error('unreadable'); return b64(group); }
    if (p === 'repos/o/r/contents/status.json') return records ? b64(records) : missing;
    if (p.includes('/contents/log/')) return missing;
    if (p.includes('/actions/workflows/')) return { workflow_runs: runs };
    if (p === 'repos/o/r/pulls') return pulls;
    if (p === 'repos/o/r/issues') return issues;
    if (p.includes('/compare/')) return { status: 'ahead' };
    if (p === 'repos/o/r/git/ref/heads/main') return { object: { sha: head } };
    if (p.includes('/git/ref/')) return records ? { object: { sha: 'p' } } : missing;
    if (p.includes('/git/commits/')) return { tree: { sha: 't' } };
    const pull = pulls.find((x) => p.includes(`/pulls/${x.number}`) || p.includes(x.head.sha));
    if (p.endsWith('/commits')) return pull.list;
    if (p.endsWith('/files')) return pull.files;
    if (p.endsWith('/check-runs')) return { check_runs: pull.checks };
    if (p.endsWith('/status')) return { statuses: [] };
    return pull;
  };
  return { writes, go: (more = {}) => run({ call, repo: 'o/r', mode: 'act', now: NIGHT, siteReader: async () => sites, ...more }),
    did: (word) => writes.filter((w) => w.p.endsWith(word)) };
}
const bot = { login: 'dependabot[bot]' };
function pull(number, items, { author = bot, verified = true, created_at = '2027-01-01T00:00:00Z', result = 'success', files = ['package.json', 'pnpm-lock.yaml'] } = {}) {
  const sha = String(number).padStart(40, '0'), repo = { full_name: 'o/r' };
  return { number, user: bot, head: { sha, repo }, base: { repo }, commits: 1, changed_files: files.length, mergeable: true, draft: false, created_at,
    list: [{ sha, author, committer: { login: 'web-flow' }, commit: { message: message(items), verification: { verified } } }], files: files.map((filename) => ({ filename })),
    checks: [{ name: 'verify', status: 'completed', conclusion: result, started_at: '1' }] };
}
const green = [{ event: 'push', status: 'completed', conclusion: 'success', head_sha: 'a'.repeat(40) }];
const small = [{ name: 'maplibre-gl', to: '6.23.1', type: 'patch' }];

test('merges one safe update, starts the tests, and writes it down', async () => {
  const w = world({ runs: green, pulls: [pull(1, [{ name: 'playwright', to: '1.66.1', type: 'minor' }]), pull(2, small), pull(3, [{ name: 'x', to: '2.0.0', type: 'major' }])] });
  const { state } = await w.go();
  assert.deepEqual(w.did('/merge').map((m) => [m.p, m.body.sha]), [['repos/o/r/pulls/2/merge', '2'.padStart(40, '0')]]);
  assert.equal(w.did('/dispatches').length, 1);
  assert.equal(state.merged[0].number, 2);
  assert.deepEqual(state.waiting.map((p) => [p.number, p.level, p.action]), [[1, 2, 'wait'], [3, 3, 'ask']]);
  const tree = w.did('/git/trees')[0].body.tree.map((t) => t.path);
  assert.deepEqual(tree, ['status.json', 'README.md', 'log/2027-01.jsonl']);
  assert.equal(w.did('/git/refs')[0].body.ref, 'refs/heads/update-records');
});

const quiet = async (setup, more, expected) => {
  const w = world({ runs: green, pulls: [pull(2, small)], ...setup });
  const { state } = await w.go(more);
  assert.equal(w.did('/merge').length, 0);
  if (expected) assert.match(state.waiting[0].why.join(), expected);
  return { w, state };
};
test('merges nothing when it may not', async () => {
  await quiet({}, { mode: 'report' }, /only reports/);
  await quiet({ group: null }, {}, /group file/);
  await quiet({ group: { stop: true, why: 'incident' } }, {}, /incident/);
  await quiet({}, { now: new Date('2027-01-12T12:00:00Z') }, /maintenance hour/);
  await quiet({ runs: [{ ...green[0], conclusion: 'failure' }] }, {}, /tests of the main line failed/);
  await quiet({ runs: [] }, {}, /no finished test run yet/);
  await quiet({ runs: [{ ...green[0], status: 'queued', conclusion: null }, ...green] }, {}, /are running/);
  await quiet({ sites: [{ name: 'staging', healthy: false, revision: null }] }, {}, /staging does not answer/);
  await quiet({ pulls: [pull(2, small, { author: { login: 'somebody' } })] }, {}, /somebody other/);
  await quiet({ pulls: [pull(2, small, { verified: false })] }, {}, /somebody other/);
  await quiet({ pulls: [pull(2, small, { result: 'failure' })] }, {}, /did not pass/);
  await quiet({ pulls: [pull(2, [{ name: 'playwright', to: '1.66.1', type: 'minor' }], { created_at: '2027-01-11T00:00:00Z' })] }, {}, /days old/);
  await quiet({ own: { ...policy, automatic: 0 } }, {}, null);
});

test('a security repair skips the hours and days, not the checks or a pause', async () => {
  const urgent = [{ name: 'jose', to: '6.3.2', type: 'patch', group: 'security' }];
  const noon = { now: new Date('2027-01-16T12:00:00Z') };
  const w = world({ runs: green, pulls: [pull(4, urgent)] });
  await w.go(noon);
  assert.equal(w.did('/merge').length, 1);
  await quiet({ pulls: [pull(4, urgent, { result: 'failure' })] }, noon, /did not pass/);
  await quiet({ pulls: [pull(4, urgent)], group: { stop: true, why: 'incident' } }, noon, /incident/);
});

test('says when the tests failed after its update, once, and when an update arrived', async () => {
  const records = { waiting: [], merged: [{ number: 9, sha: 'b'.repeat(40), at: 'x', level: 1, updates: small, tests: 'running', arrived: {} }] };
  const bad = [{ ...green[0], event: 'workflow_dispatch', conclusion: 'failure', html_url: 'https://x' }];
  const w = world({ runs: bad, pulls: [pull(2, small)], records });
  const { state } = await w.go();
  assert.equal(state.merged[0].tests, 'failed');
  assert.equal(w.did('/issues').length, 1);
  assert.equal(w.did('/merge').length, 0);
  const again = world({ runs: bad, pulls: [], records: { ...records, merged: [{ ...records.merged[0], tests: 'failed' }] } });
  await again.go();
  assert.equal(again.did('/issues').length, 0);
  const fine = world({ runs: green, pulls: [], records, issues: [{ number: 5, title: 'Automatic updates have stopped' }], sites: [{ name: 'staging', healthy: true, revision: 'c'.repeat(40) }] });
  const after = await fine.go();
  assert.equal(after.state.merged[0].tests, 'passed');
  assert.ok(after.state.merged[0].arrived.staging);
  assert.equal(fine.writes.find((x) => x.p === 'repos/o/r/issues/5').body.state, 'closed');
});

test('a policy with a mistake stops the run before anything is written', async () => {
  const w = world({ runs: green, pulls: [pull(2, small)], own: { ...policy, automatic: 4 } });
  await assert.rejects(w.go(), /policy has mistakes/);
  assert.equal(w.writes.length, 0);
});

test('code that was never tested is tested first, and nothing merges on top of it', async () => {
  const { w } = await quiet({ head: 'z'.repeat(40) }, {}, /no finished test run yet/);
  assert.equal(w.did('/dispatches').length, 1);
  const busy = await quiet({ head: 'z'.repeat(40), runs: [{ ...green[0], status: 'queued', conclusion: null }, ...green] }, {}, /are running/);
  assert.equal(busy.w.did('/dispatches').length, 0);
  const report = await quiet({ head: 'z'.repeat(40) }, { mode: 'report' }, /only reports/);
  assert.equal(report.w.did('/dispatches').length, 0);
});

test('a merge whose answer got lost is still written down and tested', async () => {
  const w = world({ runs: green, pulls: [{ ...pull(2, small), merged: true, merge_commit_sha: 'q'.repeat(40) }], fail: (p) => p.endsWith('/merge') });
  const { state } = await w.go();
  assert.equal(state.merged[0].sha, 'q'.repeat(40));
  assert.equal(w.did('/dispatches').length, 1);
});

test('two commits wait for a person: the first could hide a major version', async () => {
  const two = pull(2, small);
  two.commits = 2;
  two.list = [{ ...two.list[0], sha: 'f'.repeat(40), commit: { ...two.list[0].commit, message: message([{ name: 'x', to: '2.0.0', type: 'major' }]) } }, two.list[0]];
  await quiet({ pulls: [two] }, {}, /more than one commit/);
});

test('without a kind, the two versions tell it', () => {
  const type = (from, to) => parseUpdates(message([{ name: 'x', from, to }]))[0].type;
  assert.deepEqual([type('1.2.3', '1.2.4'), type('1.2.3', '1.3.0'), type('1.2.3', '2.0.0'), type('1.2.3', '1.2.2'), type('main', '1.2.2')], ['patch', 'minor', 'major', undefined, undefined]);
  assert.equal(parseUpdates('Bump x from 1.2.3 to 1.2.4\n\nBumps [x](https://x) from 1.2.3 to 1.2.4.\n\n---\nupdated-dependencies:\n- dependency-name: x\n  dependency-version: 1.2.4\n...')[0].type, 'patch');
});

test('an issue that could not be written is tried again at the next run', async () => {
  const records = { waiting: [], merged: [{ number: 9, sha: 'b'.repeat(40), at: 'x', level: 1, updates: small, tests: 'running', arrived: {} }] };
  const w = world({ runs: [{ ...green[0], conclusion: 'failure' }], pulls: [], records, fail: (p) => p.endsWith('/issues') });
  const { state } = await w.go();
  assert.equal(state.merged[0].tests, 'running');
  assert.equal(w.did('/git/trees').length, 1);
});

test('two steps of one package: the kind stays unknown, whichever comes first', () => {
  const say = (...froms) => `Bump undici\n\n${froms.map((f) => `Updates \`undici\` from ${f} to 6.21.1`).join('\n')}\n\n---\nupdated-dependencies:\n- dependency-name: undici\n  dependency-version: 6.21.1\n...`;
  assert.equal(parseUpdates(say('6.20.0', '5.28.4'))[0].type, undefined);
  assert.equal(parseUpdates(say('5.28.4', '6.20.0'))[0].type, undefined);
  assert.equal(parseUpdates(say('6.20.0', '6.20.0'))[0].type, 'minor');
});

test('a clear refusal lets the next update go, an unclear answer does not', async () => {
  const two = [pull(2, small), pull(5, small)];
  const clear = world({ runs: green, pulls: two, fail: (p) => p.endsWith('/2/merge') && 405 });
  assert.deepEqual((await clear.go()).state.merged.map((m) => m.number), [5]);
  const unclear = world({ runs: green, pulls: two, fail: (p) => p.endsWith('/2/merge') });
  const { state, log } = await unclear.go();
  assert.equal(state.merged.length, 0);
  assert.equal(log.filter((l) => l.event === 'refused').length, 1);
});
