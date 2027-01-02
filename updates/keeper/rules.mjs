// The shared rules: which update may go by itself, and when. No network here, so every rule has a test.
// Whatever can't be read or understood gets level 3 or 4, never a lower one.

export const LEVELS = {
  1: 'Fully automatic',
  2: 'Automatic after testing',
  3: 'Needs approval',
  4: 'Restricted or deferred',
};

/** "1.2.3-rc.1" as numbers, or null. Only plain versions are understood. */
export function parseVersion(text) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(text ?? '').trim());
  return m ? { major: +m[1], minor: +(m[2] ?? 0), patch: +(m[3] ?? 0), pre: Boolean(m[4]) } : null;
}

export function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return null;
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch;
}

/** "@nestjs/*" covers every package of that family. */
export function nameMatches(pattern, name) {
  return pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : pattern === name;
}

/** The list Dependabot writes at the end of its signed commit message. */
export function parseUpdates(message) {
  const lines = String(message ?? '').split('\n');
  const start = lines.indexOf('updated-dependencies:');
  if (start < 0) return [];
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (line === '...') break;
    const first = /^- dependency-name:\s*(.+)$/.exec(line);
    const more = /^ {2}([a-z-]+):\s*(.+)$/.exec(line);
    const value = (text) => text.trim().replace(/^(["'])(.*)\1$/, '$2');
    if (first) out.push({ name: value(first[1]) });
    else if (more && out.length) {
      const key = { 'dependency-version': 'to', 'update-type': 'type', 'dependency-type': 'use', 'dependency-group': 'group' }[more[1]];
      if (key) out.at(-1)[key] = value(more[2]).replace(/^version-update:semver-/, '');
    }
  }
  for (const item of out) {
    const quoted = item.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const from = new RegExp('(?:Updates|Bumps) [`\\[]?' + quoted + '(?:`|\\]\\([^)]*\\))? from (\\S+) to (\\S+)', 'g');
    const bare = (v) => v.replace(/[`.]+$/, '').replaceAll('`', '');
    const steps = [...message.matchAll(from)].map((m) => [bare(m[1]), bare(m[2])]);
    if (steps.length) item.from = steps[0][0];
    // Dependabot has left the kind out of security repairs. Then the two versions tell it, but only if
    // there is one step: a lockfile can hold the same package twice, and one of them may cross a major.
    const plain = steps.length > 0 && steps.every(([f, t]) => f === item.from && t === item.to);
    const a = parseVersion(item.from), b = parseVersion(item.to);
    if (!item.type && plain && a && b && compareVersions(item.to, item.from) > 0) item.type = a.major !== b.major ? 'major' : a.minor !== b.minor ? 'minor' : 'patch';
  }
  return out;
}

/** The level of one package in one update, with the reason in plain words. */
export function updateLevel(update, policy) {
  const { name, to, type } = update;
  for (const rule of policy.never ?? []) {
    if (!nameMatches(rule.name, name)) continue;
    const order = rule.from ? compareVersions(to, rule.from) : 0;
    if (order === null || order >= 0) return { level: 4, why: `${name}: ${rule.why}` };
  }
  const version = parseVersion(to);
  if (!version || !['patch', 'minor', 'major'].includes(type)) return { level: 3, why: `${name}: the kind of change can't be read` };
  if (version.pre) return { level: 4, why: `${name}: ${to} is a test version` };
  if ((policy.approval ?? []).some((p) => nameMatches(p, name))) return { level: 3, why: `${name}: this project always decides about it` };
  const careful = (policy.careful ?? []).some((p) => nameMatches(p, name));
  if (type === 'major') return { level: 3, why: `${name}: a new major version may break things` };
  // Before 1.0 a minor version may break things, and a patch is as large as a minor.
  const step = version.major === 0 ? (type === 'minor' ? 3 : 2) : type === 'minor' ? 2 : 1;
  const level = careful ? Math.min(step + 1, 3) : step;
  const words = version.major === 0 ? `a ${type} version before 1.0` : type === 'minor' ? 'new features, no announced break' : 'a repair';
  return { level, why: `${name}: ${words}${careful ? ', in a part this project is careful with' : ''}` };
}

const globs = (list, path) => list.some((glob) => new RegExp('^' + glob.split('**/').map((part) =>
  part.split('*').map((s) => s.replace(/[.+^${}()|[\]\\?]/g, '\\$&')).join('[^/]*')).join('(?:.*/)?') + '$').test(path));

/** The level of a whole pull request is that of its most difficult part. */
export function pullLevel(updates, paths, policy) {
  const parts = updates.map((u) => updateLevel(u, policy));
  if (!updates.length) parts.push({ level: 3, why: 'the list of updates is missing' });
  if (!paths.length) parts.push({ level: 3, why: 'the list of changed files is missing' });
  const other = paths.filter((path) => !globs(policy.files, path));
  if (other.length) parts.push({ level: 3, why: `it changes ${other.slice(0, 3).join(', ')}` });
  const level = Math.max(...parts.map((p) => p.level));
  return { level, why: parts.filter((p) => p.level === level).map((p) => p.why) };
}

/** Did Dependabot make every commit, signed by GitHub? A name alone proves nothing. */
export function onlyDependabot(pull, commits) {
  return pull.user?.login === 'dependabot[bot]' && Boolean(pull.head?.repo) && pull.head.repo.full_name === pull.base.repo.full_name
    && commits.length > 0 && commits.length === pull.commits && commits.at(-1).sha === pull.head.sha
    && commits.every((c) => c.author?.login === 'dependabot[bot]' && c.committer?.login === 'web-flow' && c.commit?.verification?.verified === true);
}

/** Every required check passed, and nothing else failed or still runs. Checks are the newest of each name. */
export function checksAnswer(required, checks, statuses) {
  const newest = new Map();
  for (const check of [...checks].sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)))) newest.set(check.name, check.status === 'completed' ? check.conclusion : 'running');
  for (const s of statuses) if (!newest.has(s.context) || s.state !== 'success') newest.set(s.context, { success: 'success', pending: 'running' }[s.state] ?? 'failure');
  const missing = required.filter((name) => !newest.has(name));
  const running = [...newest].filter(([, r]) => r === 'running').map(([name]) => name);
  const failed = [...newest].filter(([name, r]) => r !== 'running' && !(required.includes(name) ? r === 'success' : ['success', 'skipped', 'neutral'].includes(r))).map(([name]) => name);
  if (failed.length) return { state: 'failed', why: `did not pass: ${failed.join(', ')}` };
  if (missing.length || running.length) return { state: 'waiting', why: `waiting for ${[...new Set([...missing, ...running])].join(', ')}` };
  return { state: 'passed', why: 'every check passed' };
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Is it a time at which this project takes updates? */
export function inWindow(window, now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: window.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  const time = `${parts.hour}:${parts.minute}`;
  return window.days.includes(parts.weekday.toLowerCase()) && time >= window.from && time < window.to;
}

/** A pause of this project or of the whole group, or null. */
export function pauseNow(policy, group, repo, now) {
  if (!group || group.stop !== false) return group?.stop === true ? `the group stop is on: ${group.why ?? 'no reason given'}` : 'the group file could not be read';
  for (const pause of [...(policy.pauses ?? []), ...(group.pauses ?? []).filter((p) => !p.projects || p.projects.some((name) => name.toLowerCase() === repo.toLowerCase()))]) {
    const from = Date.parse(pause.from), to = Date.parse(pause.to);
    if (!(from <= to)) return 'a pause has dates that can\'t be read';
    if (now >= from && now < to) return pause.why;
  }
  return null;
}

/** Refuses a policy with a mistake in it, instead of guessing. */
export function checkPolicy(policy) {
  const wrong = [];
  const words = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x);
  if (policy?.version !== 1) wrong.push('version must be 1');
  if (![0, 1, 2].includes(policy?.automatic)) wrong.push('automatic must be 0, 1 or 2: levels 3 and 4 never go by themselves');
  for (const key of ['files', 'required_checks']) if (!words(policy?.[key]) || !policy[key].length) wrong.push(`${key} must be a list with at least one name`);
  for (const key of ['careful', 'approval', 'security_groups']) if (policy?.[key] !== undefined && !words(policy[key])) wrong.push(`${key} must be a list of names`);
  for (const rule of policy?.never ?? []) if (!rule.name || !rule.why || (rule.from && !parseVersion(rule.from))) wrong.push('each entry of never needs name, why and, if given, a readable from');
  const w = policy?.window;
  if (!w || !Array.isArray(w.days) || !w.days.length || !w.days.every((d) => DAYS.includes(d)) || !/^\d\d:\d\d$/.test(w.from) || !/^\d\d:\d\d$/.test(w.to) || w.from >= w.to) wrong.push('window needs days (mon to sun), and from before to, on one day');
  else try { new Intl.DateTimeFormat('en', { timeZone: w.timezone }); if (!w.timezone) throw 0; } catch { wrong.push('window.timezone is unknown'); }
  if (!/^[\w.-]+\.ya?ml$/.test(policy?.verify_workflow ?? '')) wrong.push('verify_workflow must name a workflow file that can be started by hand');
  if (!Number.isInteger(policy?.wait_days ?? 0) || (policy?.wait_days ?? 0) < 0) wrong.push('wait_days must be a whole number');
  for (const env of policy?.environments ?? []) if (!env.name || !/^https:\/\//.test(env.health ?? '')) wrong.push('each environment needs a name and an https health address');
  return wrong;
}

/** What to do with one pull request now: merge it, wait, ask a person, or hold it back. */
export function decide({ pull, updates, paths, commits, checks, policy, pause, now }) {
  const say = (action, level, why) => ({ action, level, why: [why].flat() });
  if (!onlyDependabot(pull, commits)) return say('ask', 3, 'somebody other than Dependabot worked on it');
  if (commits.length !== 1) return say('ask', 3, 'it has more than one commit, and only the last one lists its updates');
  const { level, why } = pullLevel(updates, paths, policy);
  if (level === 4) return say('hold', 4, why);
  if (checks.state === 'failed') return say('hold', 4, checks.why);
  if (level > policy.automatic) return say('ask', level, why);
  if (checks.state !== 'passed') return say('wait', level, checks.why);
  if (pull.draft || pull.mergeable !== true) return say('wait', level, 'it does not fit on the newest code yet');
  if (pause) return say('wait', level, pause);
  // A security repair of level 1 or 2 doesn't wait for its days or its hour. It still needs every check.
  const urgent = updates.every((u) => (policy.security_groups ?? []).includes(u.group));
  const age = (now - Date.parse(pull.created_at)) / 86_400_000;
  if (!urgent && level === 2 && !(age >= (policy.wait_days ?? 0))) return say('wait', level, `it waits until it is ${policy.wait_days} days old`);
  if (!urgent && !inWindow(policy.window, now)) return say('wait', level, 'it waits for the next maintenance hour');
  return say('merge', level, why);
}
