# Automatic updates for every project

One way to keep all our software current. The rules are shared and live here. **Each project keeps its own policy, its own tests and its own releases.** The owner asked for it on 1 January 2027: automatic, scheduled and controlled, and not simply switched on everywhere.

**State, 1 January 2027: a proposal in code.** The rules are tested, and were tried read-only on Matlao's open updates. Nothing has merged anything yet.

## How it works

| Step | What does it | Where it is set |
| --- | --- | --- |
| 1. Find updates, weekly; security repairs at once | GitHub's Dependabot | The project's `.github/dependabot.yml` |
| 2. Test every update | The project's own checks | The project's workflows |
| 3. Judge it: level 1 to 4 | The update keeper, [rules.mjs](keeper/rules.mjs) | Shared rules, and the project's `.github/update-policy.json` |
| 4. Merge what may go by itself, one at a time, in the project's hours, then test the main line again | The keeper | The project's policy |
| 5. Release to staging, check, go back if it fails | The project's own release | The project |
| 6. Release to production | The project's own rule. **The keeper never does this** | The project |
| 7. Write down what was seen, merged, tested and where it arrived | The keeper, on the branch `update-records` of the project | - |
| 8. Look at all projects together, every day | [collect.mjs](collect.mjs) and a private page for the owner | A private list of the projects |

## The four levels

| Level | What | What happens |
| --- | --- | --- |
| **1. Fully automatic** | Repairs (1.2.3 to 1.2.4) of ordinary packages | Merged once every check passed, in the project's hours |
| **2. Automatic after testing** | New features without an announced break (1.2 to 1.3), and repairs in a part the project is careful with | The same, after the pull request has also been open for the project's waiting days |
| **3. Needs approval** | Major versions, minor versions before 1.0 or in a careful part, base images, workflows, databases, anything that touches another file | Waits for a person. An agent reads the release notes and prepares it |
| **4. Restricted or deferred** | Versions the project can't use, test versions, updates whose checks fail | Held back, with the reason |

A pull request gets the level of its most difficult part. What can't be read gets level 3, never a lower one. A **security repair** of level 1 or 2 skips the waiting days and the project's days, so it merges within about a day. It never skips the checks or a pause.

**It merges nothing when** the newest code of the main line has no finished, passed test run (it then starts one), a site of the project does not answer, a pause is on, the policy has a mistake, somebody other than Dependabot touched the pull request, or the group file can't be read.

## Stopping it

- **Everywhere:** set `"stop": true` with a `why` in [group.json](group.json) on `main`. Every keeper reads it at its next run.
- **For some days:** add a pause there, for all or for named `projects`, or in one project's own policy.
- **One project:** `"automatic": 0` in its policy, or `mode: report` in its workflow.

## When something goes wrong

1. **Before the merge:** a failing check is level 4. Nothing happened.
2. **After the merge:** the keeper starts the project's tests on the main line. If they fail it merges nothing more and opens one issue that names the pull request to revert. It does not revert by itself: GitHub does not test a pull request made with a workflow's own token until a person allows it.
3. **On staging or production:** the project's own release goes back to the version before. **A database change can't be undone this way,** which is why databases and anything with migrations are level 3.

## Joining, for a project

1. Have tests that run on every pull request, and a workflow that can also be started by hand on the main line (`workflow_dispatch`).
2. Copy [dependabot.yml](templates/dependabot.yml), [update-policy.json](templates/update-policy.json) and [update-keeper.yml](templates/update-keeper.yml), and fill in your own names. Pin the action to a commit.
3. Leave `mode: report` for a week. It judges and records, and merges nothing. Read the branch `update-records`.
4. Agree with your project's owner, then set `mode: act`. Start with `"automatic": 1`.

**Keep what you already have.** A project whose main line has a merge queue, or its own merge rule, stays on `report` and uses the level as advice: GitHub does not let a workflow's own token add to a queue.

| Setting in the policy | Meaning |
| --- | --- |
| `automatic` | Highest level that merges by itself: 0, 1 or 2 |
| `wait_days` | How long a level 2 pull request stays open first |
| `files` | The only files an automatic update may change |
| `required_checks` | Checks that must exist and pass |
| `verify_workflow` | The workflow started on the main line after a merge |
| `window` | Days and hours, in the project's own time zone |
| `careful`, `approval`, `never` | Packages that count one level higher, always wait for a person, or are refused (from a version on) |
| `security_groups` | Names of the Dependabot groups with `applies-to: security-updates` |
| `environments` | Addresses that answer 200 when healthy and name the running commit as `revision` |
| `pauses`, `tell` | Own pauses; GitHub names for the issue when it stops |
| `branch`, `merge_method` | When not the default branch, or not `squash` |

## Why these tools

| Looked at | Result |
| --- | --- |
| **Dependabot** | **Chosen.** Six of our projects use it already. Nothing to install or pay, its pull requests start the normal checks, and it writes a signed list of what changed |
| **Renovate** | Stronger: shared settings, its own merging, more kinds of files. It needs an app or a key with write access to every project, and would replace what six teams have set up. Worth another look for what Dependabot can't read |
| **GitHub's own auto-merge with `pull_request_target`** | GitHub blocks that trigger in public repositories since [2 December 2026](https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2). It also knows no levels, hours or pauses |
| **Scheduled GitHub workflow** | Chosen for the keeper, with several starts a night, because GitHub starts many late. Its token starts no tests by merging, so the keeper [starts them itself](https://docs.github.com/en/actions/concepts/security/github_token) |
| **A server of our own** | Not needed |

## Not covered yet

- **Frappe and ERPNext** keep their monthly comparison and their own steps: a new version changes the database.
- **WordPress, WooCommerce and their plugins** on the live shops. Nothing in GitHub knows their versions.
- **Servers:** Ubuntu, Docker, Dokploy, and the images in this repository. These need somebody with access to a server.
- **Python and PHP packages** are found by Dependabot where it is switched on, but the daily look counts known weaknesses only for npm and pnpm.
- **Speed after an update** is watched by each project's own alarms, not by the keeper.

## Working on it

`node --test updates/test/*.test.mjs` needs nothing installed. A project takes a new version of the rules by moving the commit in its own workflow. `group.json` is read live by every keeper, so it holds only the stop and the pauses. **This repository is public:** the reason of a pause stays neutral, and the list of projects and the output of `collect.mjs` never go here, because the output names open weaknesses.
