// Pure logic: URL parsing, gh argv builders and evaluation of gh JSON.
// It has no Shell imports, so it can be unit-tested with plain `gjs -m`.

export const Kind = {PR: 'pr', RUN: 'run'};

const PR_FIELDS = 'number,title,state,isDraft,reviewDecision,latestReviews,statusCheckRollup,mergeStateStatus,url';
const RUN_FIELDS = 'status,conclusion,displayTitle,workflowName,workflowDatabaseId,url,jobs,createdAt,startedAt,updatedAt,attempt';

/**
 * Parse a pasted PR / Actions run reference.
 * Accepts full URLs (any host, so GitHub Enterprise works too), URLs
 * without a scheme, and the `owner/repo#123` shorthand.
 *
 * @param {string} text
 * @returns {object|null} a new item skeleton, or null if not recognised
 */
export function parseRef(text) {
    const s = (text ?? '').trim();
    if (!s || s.length > 500)
        return null;

    const short = s.match(/^([\w.-]+)\/([\w.-]+)#(\d+)$/);
    if (short)
        return _make(Kind.PR, 'github.com', short[1], short[2], Number(short[3]));

    const m = s.match(
        /^(?:https?:\/\/)?([\w.-]+\.[\w.-]+(?::\d+)?)\/([\w.-]+)\/([\w.-]+)\/(pull|actions\/runs)\/(\d+)(?:\/attempts\/(\d+))?(?:[/?#].*)?$/i);
    if (!m)
        return null;

    const kind = m[4].toLowerCase() === 'pull' ? Kind.PR : Kind.RUN;
    const item = _make(kind, m[1].toLowerCase(), m[2], m[3], Number(m[5]));
    if (kind === Kind.RUN && m[6])
        item.attempt = Number(m[6]);
    return item;
}

function _make(kind, host, owner, repo, number) {
    const path = kind === Kind.PR ? `pull/${number}` : `actions/runs/${number}`;
    return {
        id: `${kind}:${host}/${owner}/${repo}/${number}`.toLowerCase(),
        kind,
        host,
        owner,
        repo,
        number,
        url: `https://${host}/${owner}/${repo}/${path}`,
        title: kind === Kind.PR ? `#${number}` : `Run ${number}`,
        active: true,
        addedAt: Date.now(),
    };
}

export function repoArg(item) {
    return item.host === 'github.com'
        ? `${item.owner}/${item.repo}`
        : `${item.host}/${item.owner}/${item.repo}`;
}

export function shortRef(item) {
    return item.kind === Kind.PR
        ? `${item.owner}/${item.repo}#${item.number}`
        : `${item.owner}/${item.repo} · run ${item.number}`;
}

/** argv (without the gh binary) for one status poll of an item. */
export function viewArgs(item) {
    if (item.kind === Kind.PR)
        return ['pr', 'view', String(item.number), '-R', repoArg(item), '--json', PR_FIELDS];
    const args = ['run', 'view', String(item.number), '-R', repoArg(item), '--json', RUN_FIELDS];
    if (item.attempt)
        args.push('--attempt', String(item.attempt));
    return args;
}

/** argv for the one-off ETA lookup: recent successful runs of the same workflow. */
export function etaArgs(item, workflowId) {
    return ['run', 'list', '-R', repoArg(item), '--workflow', String(workflowId),
        '--status', 'success', '-L', '5', '--json', 'startedAt,createdAt,updatedAt'];
}

/** Median duration, in seconds, of a `gh run list` result. */
export function medianDuration(runs) {
    const d = (runs ?? [])
        .map(r => (Date.parse(r.updatedAt) - Date.parse(r.startedAt || r.createdAt)) / 1000)
        .filter(x => Number.isFinite(x) && x > 0)
        .sort((a, b) => a - b);
    if (!d.length)
        return null;
    const mid = Math.floor(d.length / 2);
    return d.length % 2 ? d[mid] : (d[mid - 1] + d[mid]) / 2;
}

/** Turn gh stderr into a short message a person can act on. */
export function friendlyError(stderr) {
    const s = (stderr ?? '').trim();
    if (/gh auth login|not logged in|authentication/i.test(s))
        return 'Not logged in: run gh auth login';
    if (/Could not resolve|not found|HTTP 404/i.test(s))
        return 'Not found, or no access to this repo';
    if (/error connecting|dial tcp|timeout|network|no such host/i.test(s))
        return 'Offline: will retry';
    if (/rate limit/i.test(s))
        return 'GitHub rate limit: will retry';
    const first = s.split('\n').find(l => l.trim()) ?? 'gh failed';
    return first.length > 90 ? `${first.slice(0, 87)}…` : first;
}

// ---------------------------------------------------------------------------
// Evaluation. Each function takes the previous item and gh's parsed JSON and
// returns {patch, events}. patch is merged into the item. events are the
// notifications to send ({title, body, outcome}).
// ---------------------------------------------------------------------------

const FAILED_CONCLUSIONS = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);

/** Summarise statusCheckRollup into {total, done, failed, pending}. */
export function summarizeChecks(rollup) {
    const out = {total: 0, done: 0, failed: 0, pending: 0};
    for (const c of rollup ?? []) {
        out.total++;
        if (c.__typename === 'StatusContext' || ('state' in c && !('status' in c))) {
            const st = (c.state ?? '').toUpperCase();
            if (st === 'PENDING' || st === 'EXPECTED') {
                out.pending++;
            } else {
                out.done++;
                if (st === 'FAILURE' || st === 'ERROR')
                    out.failed++;
            }
        } else if ((c.status ?? '').toUpperCase() !== 'COMPLETED') {
            out.pending++;
        } else {
            out.done++;
            if (FAILED_CONCLUSIONS.has((c.conclusion ?? '').toUpperCase()))
                out.failed++;
        }
    }
    return out;
}

function plural(n, word) {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function evaluatePr(item, pr) {
    const events = [];
    const ref = shortRef(item);
    const title = pr.title || item.title;
    const reviews = pr.latestReviews ?? [];
    const approvals = reviews.filter(r => r.state === 'APPROVED').length;
    const decision = pr.reviewDecision || '';
    const approved = decision === 'APPROVED' || (!decision && approvals > 0);
    const changesRequested = decision === 'CHANGES_REQUESTED';
    const checks = summarizeChecks(pr.statusCheckRollup);
    const checksDone = checks.pending === 0;
    const checksText = checks.total === 0
        ? 'no checks'
        : checksDone
            ? (checks.failed ? `${checks.failed}/${checks.total} checks failed` : `${checks.total}/${checks.total} checks passed`)
            : `${checks.done}/${checks.total} checks`;

    const patch = {
        title,
        approvals,
        approved,
        checks,
        draft: !!pr.isDraft,
        status: 'running',
        detail: [
            approved ? `approved (${approvals || '✓'})` : changesRequested ? 'changes requested' : plural(approvals, 'approval'),
            checksText,
            pr.isDraft ? 'draft' : null,
        ].filter(Boolean).join(' · '),
        error: null,
    };

    const state = (pr.state || '').toUpperCase();
    if (state === 'MERGED' || state === 'CLOSED') {
        patch.active = false;
        patch.status = state === 'MERGED' ? 'merged' : 'closed';
        patch.detail = state === 'MERGED' ? 'merged' : 'closed without merging';
        events.push({
            title: state === 'MERGED' ? `🟣 Merged: ${ref}` : `⚪ Closed: ${ref}`,
            body: title,
            outcome: state === 'MERGED' ? 'success' : 'neutral',
        });
        return {patch, events};
    }

    const newlyApproved = approved && !item.approvedNotified;
    const newlyChecks = checksDone && !item.checksNotified;
    patch.approvedNotified = approved;  // reset when approvals get dismissed
    patch.checksNotified = checksDone;  // reset when a new push restarts CI

    if (changesRequested && !item.changesNotified) {
        events.push({title: `✋ Changes requested: ${ref}`, body: title, outcome: 'failure'});
    }
    patch.changesNotified = changesRequested;

    if (approved && checksDone) {
        patch.active = false;
        patch.status = checks.failed ? 'failure' : 'success';
        if (newlyApproved || newlyChecks) {
            events.push(checks.failed
                ? {title: `⚠️ Approved, but ${plural(checks.failed, 'check')} failed: ${ref}`, body: title, outcome: 'failure'}
                : {title: `🚀 Ready to merge: ${ref}`, body: `${title}\n${patch.detail}`, outcome: 'success'});
        }
    } else if (newlyApproved) {
        events.push({
            title: `👍 Approved: ${ref}`,
            body: `${title}\nWaiting on checks (${checksText})`,
            outcome: 'success',
        });
    } else if (newlyChecks && checks.total > 0) {
        events.push(checks.failed
            ? {title: `❌ ${plural(checks.failed, 'check')} failed: ${ref}`, body: `${title}\nStill waiting for approval`, outcome: 'failure'}
            : {title: `✅ Checks passed: ${ref}`, body: `${title}\nStill waiting for approval`, outcome: 'success'});
    }
    return {patch, events};
}

export function evaluateRun(item, run) {
    const events = [];
    const jobs = run.jobs ?? [];
    const jobsDone = jobs.filter(j => j.status === 'completed').length;
    const jobsFailed = jobs.filter(j => FAILED_CONCLUSIONS.has((j.conclusion ?? '').toUpperCase())).length;
    const startedAt = Date.parse(run.startedAt || run.createdAt) || null;
    const title = run.workflowName
        ? `${run.workflowName}: ${run.displayTitle ?? ''}`.replace(/: $/, '')
        : (run.displayTitle || item.title);

    const patch = {
        title,
        workflowId: run.workflowDatabaseId ?? item.workflowId ?? null,
        startedAt,
        jobs: {total: jobs.length, done: jobsDone, failed: jobsFailed},
        status: run.status === 'completed' ? 'done' : (run.status === 'queued' || run.status === 'waiting' || run.status === 'pending') ? 'queued' : 'running',
        error: null,
    };

    if (run.status === 'completed') {
        const c = (run.conclusion || '').toLowerCase();
        const took = startedAt ? (Date.parse(run.updatedAt) - startedAt) / 1000 : null;
        patch.active = false;
        patch.duration = took;
        patch.status = c === 'success' ? 'success' : (c === 'cancelled' || c === 'skipped' || c === 'neutral') ? 'neutral' : 'failure';
        patch.detail = `${c || 'completed'}${took ? ` in ${formatDuration(took)}` : ''}`;
        const icon = {success: '✅', neutral: '⚪', failure: '❌'}[patch.status];
        events.push({
            title: `${icon} ${run.workflowName || 'Workflow'} ${c || 'completed'}`,
            body: `${run.displayTitle ?? ''}\n${item.owner}/${item.repo}${took ? ` · took ${formatDuration(took)}` : ''}`.trim(),
            outcome: patch.status === 'success' ? 'success' : patch.status === 'neutral' ? 'neutral' : 'failure',
        });
    } else {
        patch.detail = [
            patch.status === 'queued' ? 'queued' : 'running',
            jobs.length ? `${jobsDone}/${jobs.length} jobs` : null,
            jobsFailed ? `${jobsFailed} failing` : null,
        ].filter(Boolean).join(' · ');
    }
    return {patch, events};
}

// ---------------------------------------------------------------------------
// Formatting helpers (used by the UI too)
// ---------------------------------------------------------------------------

export function formatDuration(secs) {
    secs = Math.max(0, Math.round(secs));
    if (secs < 60)
        return `${secs}s`;
    const m = Math.round(secs / 60);
    if (m < 60)
        return `${m}m`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function formatAgo(ts, now = Date.now()) {
    if (!ts)
        return 'not checked yet';
    const s = (now - ts) / 1000;
    return s < 45 ? 'just now' : `${formatDuration(s)} ago`;
}

/** Progress line for a running workflow: elapsed time and ETA. */
export function runTiming(item, now = Date.now()) {
    if (!item.startedAt || !item.active)
        return null;
    const elapsed = (now - item.startedAt) / 1000;
    if (!item.eta)
        return `${formatDuration(elapsed)} elapsed`;
    const left = item.eta - elapsed;
    return left > 30
        ? `${formatDuration(elapsed)} elapsed · ~${formatDuration(left)} left`
        : `${formatDuration(elapsed)} elapsed · past usual ${formatDuration(item.eta)}`;
}
