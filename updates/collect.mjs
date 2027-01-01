#!/usr/bin/env node
// Reads every project in a private list and prints one JSON report: what finds updates there, what the
// keeper wrote, which update branches are open, and how many known weaknesses the lockfiles hold.
// The report names open weaknesses. Keep it private: never commit it or post it in a public place.
//   node updates/collect.mjs <projects.json> [--only <part of a name>] > report.json
// The list is { "projects": [{ "name": "...", "repo": "owner/name" }] }. It is kept outside this public repository.
// It only reads. It needs git, npm and pnpm, and runs nothing from the projects.
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const git = async (args) => (await exec('git', args, { maxBuffer: 1e8, timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' } })).stdout;
const json = (text) => { try { return JSON.parse(text); } catch { return null; } };

/** Counts by severity from the answer of npm or pnpm. */
export function counts(answer) {
  const v = answer?.metadata?.vulnerabilities;
  return v ? { critical: v.critical ?? 0, high: v.high ?? 0, moderate: v.moderate ?? 0, low: v.low ?? 0 } : null;
}

/** Only the two files an audit needs are copied, so nothing of the project is run or read as settings. */
async function audit(dir, lock, work) {
  const at = mkdtempSync(join(work, 'audit-'));
  const pnpm = lock.endsWith('pnpm-lock.yaml');
  copyFileSync(join(dir, lock), join(at, pnpm ? 'pnpm-lock.yaml' : 'package-lock.json'));
  const manifest = join(dir, dirname(lock), 'package.json');
  if (!existsSync(manifest)) return { lock, error: 'no package.json beside it' };
  const { name, version, dependencies, devDependencies, optionalDependencies } = json(readFileSync(manifest, 'utf8')) ?? {};
  writeFileSync(join(at, 'package.json'), JSON.stringify({ name, version, dependencies, devDependencies, optionalDependencies }));
  const [program, args] = pnpm ? ['pnpm', ['audit', '--prod', '--json']] : ['npm', ['audit', '--omit=dev', '--package-lock-only', '--json']];
  // Both programs end with a failure when they find something; the answer is still on the output.
  const out = await exec(program, args, { cwd: at, maxBuffer: 1e8, timeout: 90_000 }).then((r) => r.stdout, (e) => e.stdout || '');
  const found = counts(json(out));
  return found ? { lock, ...found } : { lock, error: 'the audit gave no answer' };
}

async function look(project, work) {
  const dir = join(work, project.repo.split('/')[1]), url = `https://github.com/${project.repo}`;
  try {
    const refs = await git(['ls-remote', url]);
    const branches = refs.split('\n').map((line) => line.split('\t')[1]).filter((ref) => ref?.startsWith('refs/heads/')).map((ref) => ref.slice(11));
    await git(['clone', '-q', '--depth', '1', '--filter=blob:limit=5m', url, dir]);
    const read = (path) => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : null);
    const bot = read('.github/dependabot.yml') ?? read('.github/dependabot.yaml');
    const policy = json(read('.github/update-policy.json') ?? '');
    const locks = (await git(['-C', dir, 'ls-files'])).split('\n').filter((f) => /(^|\/)(pnpm-lock\.yaml|package-lock\.json)$/.test(f) && !/(^|\/)(references|fixtures?|examples?|docs)\//.test(f));
    let record = null;
    if (branches.includes('update-records')) {
      await git(['-C', dir, 'fetch', '-q', '--depth', '1', 'origin', 'update-records']);
      record = json(await git(['-C', dir, 'show', 'FETCH_HEAD:status.json']));
    }
    return { ...project, read: true, commit: (await git(['-C', dir, 'rev-parse', 'HEAD'])).trim(),
      finds: bot ? [...new Set([...bot.matchAll(/package-ecosystem:\s*["']?([\w-]+)/g)].map((m) => m[1]))] : [],
      policy: policy && { automatic: policy.automatic, window: policy.window, pauses: policy.pauses ?? [] },
      open: branches.filter((b) => b.startsWith('dependabot/')), record, weaknesses: await Promise.all(locks.map((lock) => audit(dir, lock, work))) };
  } catch (error) { return { ...project, read: false, error: String(error.message).split('\n')[0].slice(0, 200) }; }
}

if (process.argv[1]?.endsWith('collect.mjs')) {
  const group = json(readFileSync(new URL('group.json', import.meta.url), 'utf8'));
  const list = json(readFileSync(process.argv[2], 'utf8'));
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].toLowerCase() : '';
  const work = mkdtempSync(join(tmpdir(), 'updates-'));
  try {
    const projects = await Promise.all(list.projects.filter((p) => p.name.toLowerCase().includes(only)).map((p) => look(p, work)));
    console.log(JSON.stringify({ read_at: new Date().toISOString(), stop: group.stop, pauses: group.pauses, projects }, null, 1));
  } finally { rmSync(work, { recursive: true, force: true }); }
}
