# Anti-Duplicate Execution Protocol

Read before multi-agent dispatch, replacement, ownership arbitration, or
integration. This is a commander-enforced execution agreement, not a runtime
lock, scheduler, or exactly-once transport. Use the selected workflow's actual
identity/status tools; these rules do not authorize extra tasks or external actions.

## Declare before dispatch

Reuse the project's task ID and attempt number. The commander keeps one current
declaration per deliverable in the existing working record; a one-off team can
use the conversation. Do not create a second ledger or require a new scaffold.

| Field | Required content |
| --- | --- |
| Identity | Stable task ID, concrete deliverable, attempt, and current state. |
| Ownership | Verified owner identity and role: one primary for implementation; a reviewer with no implementation grant for read-only work. Name a separate integrator when used. |
| Inputs | Project/workspace, input version or baseline, dependencies and accepted interfaces. Record existing dirty changes before writes. |
| Read set | Allowed input files/artifacts; shared reads use a known version or wait for the producer. |
| Write set | Explicit files/directories and output artifacts, including new files, generated files and test snapshots; exclusions where needed. |
| Contract | Goal, non-goals, acceptance checks, action/budget limits and reply destination. |

Compare the proposed declaration with all active assignments before sending it.
Different task names, branches, worktrees, temporary directories or models do not
make two implementations of the same deliverable independent. Split independent
sub-deliverables explicitly; do not assign the same MVP/foundation twice.

Use the existing lifecycle: planned → dispatched → reported → accepted, with
blocked, cancelled and superseded recorded separately. An uncertain dispatch
reserves its ownership until resolved; silence never releases a write set.
Reported work is stopped for review, but its write set remains reserved until
acceptance or an explicit transfer. Do not restart a reported worker implicitly.

## One writer, including the commander

At any time, each deliverable has at most one active implementation owner across
all attempts. Concurrent write sets must not overlap. Check actual resolved
locations and logical integration targets, including broad directory grants.
Different hunks in the same file are not a safe parallel ownership split.

Serialize a shared-file change or give the whole file to one owner; other workers
return findings or interface requirements. Narrow or transfer grants before
dispatch, and inform affected workers explicitly. Workers stop and request a
scope update before writing outside their grant. Unknown ownership is not permission.

The commander may write its declared planning records while workers implement
disjoint outputs. To fix or integrate a worker-owned file, the commander must
first obtain its stopped handoff and record exclusive ownership of that write
set. The worker cannot resume during integration. Being commander, preparing a
fallback in `/tmp`, or fixing a "small" bug grants no concurrent write exception.

## Replacement and fallback

Fallback is a replacement attempt, never a parallel implementation race. Start
it only after all of the following are established:

1. The primary attempt is explicitly blocked, cancelled or superseded, with the
   reason and available artifact evidence recorded. A timeout, slow progress,
   pending setup, uncertain send or quota message alone does not establish this.
2. The previous writer has stopped: obtain a terminal report/stop acknowledgment
   or confirmed runtime termination. A sent stop request, archive action or edited
   record alone is not proof. If cessation cannot be verified, keep overlapping
   work frozen and report the specific unresolved condition.
3. The commander revokes the old grant, records the ownership transfer and a new
   attempt, checks the actual input/diff left behind, then dispatches the new
   sole owner with its baseline and write set. Reuse reviewable work where it
   meets the contract; do not automatically regenerate the whole deliverable.

A late old report cannot reactivate its grant. Resuming the same worker after a
blocked/cancelled/superseded attempt also needs a new attempt. Review findings
followed by sequential fixes by the same authorized owner are normal hardening,
not duplicate execution: issue an explicit follow-up against the current
artifact revision and verify it again. A new attempt is required when reissuing
a closed/rejected assignment or changing the implementation owner.

## Reviewer is read-only

Reviewer dispatches have an empty project write set and return findings with
file references and evidence. Read-only checks are allowed; checks that rewrite
snapshots, format files or generate project outputs are writes and require an
appropriate separate grant or isolated disposable output location.

A review request does not authorize applying a patch, creating a competing fix
artifact, or silently becoming a second implementer. Send fixes to the current
owner. If the commander chooses the reviewer to implement them, explicitly end
the review role, stop/release any existing writer, and assign a new implementation
attempt with exclusive ownership. Keep it within the user's authorized change
scope; a review-only user request remains review-only.

## Conflict arbitration

On overlapping grants, unexpected edits, competing implementations or a stale
worker still writing, stop affected writes and freeze their integration. Use
available stop controls and verify cessation. Unaffected disjoint work may continue.

Collect task/attempt identities, grants, actual worker states, input/artifact
versions and scoped diffs, distinguishing pre-existing user changes. Preserve
each contribution as evidence; do not automatically reset, stash/pop/drop, delete,
cherry-pick, merge or "rescue" whichever version arrived last.

The commander records one arbitration decision: retain the valid owner, narrow
and serialize independent work, or supersede and transfer using the replacement
procedure. Identify the selected baseline and disposition of competing artifacts,
then notify affected workers before resuming. Unclear provenance or unresolved
overlap blocks integration; destructive cleanup needs its own authorization.

## Integration gate

For implementation, accept only the artifact submitted by the current authorized
implementation owner for the active task/deliverable/attempt. Read-only review
reports require matching identity, scope and evidence, but no write handoff.
Before integrating implementation artifacts, the commander checks:

1. **Identity and authority:** sender, task, attempt, role and current grant match;
   the writer has stopped, competing attempts are inactive, and the integration
   write set is exclusively handed to the integrator.
2. **Provenance and diff:** artifact location/version is accessible and matches
   the report; its baseline and actual changed files fit the declared inputs and
   write set. Existing/parallel user edits are preserved; no unexplained overlap
   or unresolved competing version remains. An out-of-scope diff is returned for resolution.
3. **Evidence:** required checks ran against this artifact revision with actual
   results; inspect rendered outputs where relevant. Missing checks stay visible.
4. **Destination:** apply only the reviewed change within existing authorization,
   inspect the resulting diff, and run appropriate affected checks on the integrated
   result. Record the accepted version/evidence before releasing dependent work.

An old stash, branch or fallback that "passes tests" does not bypass this gate.
Do not auto-merge/cherry-pick or restore it from stash. If useful work is selected
during arbitration, the current owner must explicitly adopt and review it against
the current baseline and submit a new attributable artifact. Repeated reports
must not apply the same artifact twice. A failed gate keeps the deliverable
unaccepted; it does not authorize another concurrent implementation.
