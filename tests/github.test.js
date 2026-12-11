import * as GH from '../github-watch@gustavo.local/lib/github.js';
let fails = 0;
const eq = (a, b, m) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { fails++; print(`FAIL ${m}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); } };

// parsing
eq(GH.parseRef('https://github.com/o/r/pull/12/files').id, 'pr:github.com/o/r/12', 'pr url');
eq(GH.parseRef('github.com/o/r/actions/runs/999/job/5').kind, 'run', 'run job url');
eq(GH.parseRef('https://github.com/o/r/actions/runs/999/attempts/2').attempt, 2, 'attempt');
eq(GH.parseRef('o/r#7').url, 'https://github.com/o/r/pull/7', 'shorthand');
eq(GH.parseRef('https://ghe.corp.io/a/b/pull/3').host, 'ghe.corp.io', 'ghe');
eq(GH.parseRef('hello'), null, 'junk');
eq(GH.parseRef('https://github.com/o/r/issues/3'), null, 'issue');
eq(GH.viewArgs(GH.parseRef('https://ghe.corp.io/a/b/pull/3')).slice(0, 5), ['pr','view','3','-R','ghe.corp.io/a/b'], 'ghe args');

// PR milestones
const pr = GH.parseRef('o/r#1');
const cr = (status, conclusion) => ({__typename: 'CheckRun', status, conclusion});
let r = GH.evaluatePr(pr, {title: 'T', state: 'OPEN', reviewDecision: 'REVIEW_REQUIRED', latestReviews: [], statusCheckRollup: [cr('IN_PROGRESS', ''), cr('COMPLETED', 'SUCCESS')]});
eq([r.patch.active, r.events.length], [undefined, 0], 'pending pr');
Object.assign(pr, r.patch);
r = GH.evaluatePr(pr, {title: 'T', state: 'OPEN', reviewDecision: 'APPROVED', latestReviews: [{state: 'APPROVED'}], statusCheckRollup: [cr('IN_PROGRESS', ''), cr('COMPLETED', 'SUCCESS')]});
eq(r.events.map(e => e.title.split(':')[0]), ['👍 Approved'], 'approved first');
Object.assign(pr, r.patch);
r = GH.evaluatePr(pr, {title: 'T', state: 'OPEN', reviewDecision: 'APPROVED', latestReviews: [{state: 'APPROVED'}], statusCheckRollup: [cr('COMPLETED', 'SUCCESS'), {__typename: 'StatusContext', state: 'SUCCESS'}]});
eq([r.patch.active, r.patch.status, r.events[0].title.split(':')[0]], [false, 'success', '🚀 Ready to merge'], 'ready');
// checks first, then approval with failure
const pr2 = GH.parseRef('o/r#2');
r = GH.evaluatePr(pr2, {title: 'T', state: 'OPEN', reviewDecision: '', latestReviews: [], statusCheckRollup: [cr('COMPLETED', 'FAILURE')]});
eq(r.events[0].title.split(':')[0], '❌ 1 check failed', 'checks failed');
Object.assign(pr2, r.patch);
r = GH.evaluatePr(pr2, {title: 'T', state: 'OPEN', reviewDecision: '', latestReviews: [{state: 'APPROVED'}], statusCheckRollup: [cr('COMPLETED', 'FAILURE')]});
eq([r.patch.status, r.events.length], ['failure', 1], 'approved after failure');
r = GH.evaluatePr(GH.parseRef('o/r#3'), {title: 'T', state: 'MERGED', latestReviews: [], statusCheckRollup: []});
eq([r.patch.active, r.patch.status], [false, 'merged'], 'merged');

// run
const run = GH.parseRef('github.com/o/r/actions/runs/5');
r = GH.evaluateRun(run, {status: 'in_progress', workflowName: 'CI', displayTitle: 'fix', startedAt: '2026-01-01T00:00:00Z', jobs: [{status: 'completed', conclusion: 'success'}, {status: 'in_progress'}]});
eq([r.patch.detail, r.events.length], ['running · 1/2 jobs', 0], 'run progress');
r = GH.evaluateRun(run, {status: 'completed', conclusion: 'failure', workflowName: 'CI', displayTitle: 'fix', startedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:07:00Z', jobs: []});
eq([r.patch.active, r.patch.status, r.patch.detail], [false, 'failure', 'failure in 7m'], 'run done');
eq(GH.medianDuration([{startedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:04:00Z'}, {startedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:06:00Z'}]), 300, 'median');
eq(GH.friendlyError('To get started with GitHub CLI, please run:  gh auth login'), 'Not logged in: run gh auth login', 'auth err');
print(fails ? `${fails} failures` : 'all tests passed');
