import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const api = readFileSync(new URL('../api/auth/profile.js', import.meta.url), 'utf8');
const migration = readFileSync(
  new URL('../supabase/migrations/20261009073000_platform_workflow_polish.sql', import.meta.url),
  'utf8'
);

test('platform fee is five percent in the client and database defaults', () => {
  assert.match(html, /const COMMISSION_RATE = 0\.05/);
  assert.match(migration, /jw_tasks[\s\S]*commission_rate set default 0\.05/i);
  assert.match(migration, /jw_commission_ledger[\s\S]*commission_rate set default 0\.05/i);
  assert.match(migration, /where not coalesce\(commission_paid, false\)/i);
});

test('disputes use authenticated RPCs and task-row action clicks are not swallowed', () => {
  assert.match(html, /jwWorkflowRpc\('jw_open_dispute'/);
  assert.match(html, /jwWorkflowRpc\('jw_resolve_dispute'/);
  assert.match(html, /interactive=e\.target\.closest/);
  assert.match(html, /interactive&&!interactive\.classList\.contains\('order-link'\)\)return/);
  assert.match(migration, /Only task participants can open a dispute/i);
  assert.match(migration, /Only the dispute opener or admin can withdraw it/i);
});

test('deadline changes are available to owners and requestable by assigned writers', () => {
  assert.match(html, />Extend Deadline<\/button>/);
  assert.match(html, />Request Deadline Extension<\/button>/);
  assert.match(html, /jw_request_deadline_extension/);
  assert.match(html, /jw_respond_deadline_extension/);
  assert.match(migration, /actor_email = lower\(coalesce\(task_row\.posted_by/i);
  assert.match(migration, /actor_email <> lower\(coalesce\(task_row\.taken_by/i);
  assert.match(migration, /A deadline extension request is already pending/i);
});

test('task details retain authorized orders across partial background refreshes', () => {
  const start = html.indexOf('function findTask(id)');
  const end = html.indexOf('function idFromText', start);
  const lookup = html.slice(start, end);
  assert.match(lookup, /__jwTaskDetailMemory/);
  assert.match(lookup, /jwMergeTaskDetailRecord\(previous,found\)/);
  assert.match(html, /function jwMergeTaskDetailRecord\(previous, incoming\)/);
  assert.match(html, /incomingIsSummary && priorIsFull/);
  assert.match(lookup, /return remembered/);
  assert.match(html, /let _jwModuleTaskDetailSnapshot = null/);
  assert.match(html, /const t = jwTaskForModuleDetail\(_activeTaskDetailId\)/);
  assert.match(html, /function jwOpenDedicatedTaskPageOnly[\s\S]*?return window\.openTaskDetailsPage\(id, options\)/);
  assert.match(html, /window\.__jwTaskDetailMemory\.set\(String\(merged\.id\)/);
  assert.match(html, /var snapshot=findTask\(id\)/);
  assert.match(html, /jwRememberModuleTaskDetail\(snapshot\)/);
  assert.match(html, /var __jwTaskDetailRendererWithMemory=window\.renderTaskDetailsPage/);
  assert.match(html, /remembered=jwTaskForModuleDetail\(detailId\)/);
  assert.match(html, /remembered=_jwActiveTaskSnapshot\.task/);
  assert.match(html, /jwRememberActiveTaskSnapshot\(snapshot\)/);

  const actionsStart = html.indexOf('window.taskDetailActionsHtml=function');
  const actionsEnd = html.indexOf('function partner', actionsStart);
  const actions = html.slice(actionsStart, actionsEnd);
  assert.match(actions, /openDeadlineExtensionModal/);
  assert.match(actions, /Request Deadline Extension/);
  assert.match(actions, /data-jw-detail-deadline-action="1"/);

  const workflowStart = html.indexOf("if (typeof window.taskDetailActionsHtml === 'function' && !window.taskDetailActionsHtml.__jwWorkflowActions)");
  const workflowEnd = html.indexOf("if (typeof window.renderTaskDetailsPage === 'function'", workflowStart);
  const workflowActions = html.slice(workflowStart, workflowEnd);
  assert.match(workflowActions, /if \(!html\.includes\('data-jw-detail-deadline-action'\)\)/);
  assert.match(workflowActions, /else if \(jwCanWriterRequestExtension\(t\)\)/);
});

test('account switching restores the workspace and reusable workflow dialogs', () => {
  const start = html.indexOf('function jwRestoreAuthenticatedWorkspaceShell()');
  const end = html.indexOf('function jwReleaseWorkspaceAnimation', start);
  const restore = html.slice(start, end);
  assert.match(restore, /app\.style\.visibility = 'visible'/);
  assert.match(restore, /app\.removeAttribute\('aria-hidden'\)/);
  assert.match(restore, /document\.querySelectorAll\('\.modal-overlay'\)/);
  assert.match(restore, /modal\.style\.display = ''/);
  assert.match(html, /launchApp\.__jwWorkspaceVisibilityPatched/);
  assert.match(html, /setTimeout\(jwRestoreAuthenticatedWorkspaceShell, 1800\)/);
});

test('expired pending orders are not offered for new writer bids', () => {
  assert.match(html, /function taskDeadlineOpenForBids\(t, now = Date\.now\(\)\)/);
  assert.equal((html.match(/let list = tasks\.filter\(isPublicAvailableTask\)/g) || []).length, 2);
  assert.match(html, /const available = tasks\.filter\(isPublicAvailableTask\)\.length/);
  assert.match(html, /This order deadline has passed and it is no longer open for requests\./);
});

test('writer revision badges count only active revision tasks', () => {
  assert.match(html, /c\.revisions = assigned\.filter\(t => String\(t\.status \|\| ''\)\.toLowerCase\(\) === 'revision'\)\.length/);
  assert.doesNotMatch(html, /c\.revisions = assigned\.filter\([^\n]*\|\| t\.revision_notes/);
});

test('completed unassigned orders do not expose assignment or participant-only actions', () => {
  assert.match(html, /const assignable = !t\.taken_by && String\(t\.status \|\| ''\)\.toLowerCase\(\) === 'pending'/);
  assert.match(html, /t\.status==='completed' && t\.taken_by/);
  assert.equal((html.match(/This order is no longer open for writer assignment/g) || []).length, 2);
  assert.match(html, /if \(t\.taken_by && typeof openDisputeModal/);
  assert.match(html, /String\(t\.status \|\| ''\)\.toLowerCase\(\) === 'pending' && !isCancelledTask\(t\) && bidCountForTask\(t\) > 0/);
});

test('task detail deadline action survives partial owner task records', () => {
  assert.match(html, /var visibleToOwner=!!\(currentUser&&\['employer','student'\]\.includes\(currentUser\.role\)/);
  assert.match(html, /ownerCanExtend=.*visibleToOwner/);
  assert.match(html, /data-jw-detail-deadline-action/);
  assert.match(html, /const rememberedTask = window\.__jwTaskDetailMemory instanceof Map/);
  assert.match(html, /var __jwTaskDetailRendererWithActions=window\.renderTaskDetailsPage/);
  assert.match(html, /const pendingExtension = Array\.isArray\(t\.deadline_extensions\)/);
});

test('cross-script workflow helpers use explicit window exports', () => {
  assert.match(html, /window\.jwHydratePartnerProfileButtons = jwHydratePartnerProfileButtons/);
  assert.match(html, /window\.jwIsMobileDeviceView = jwIsMobileDeviceView/);
  assert.match(html, /window\.jwIsMobileDeviceView\?\.\(\) \? 120 : 500/);
  assert.doesNotMatch(html, /window\._activeTaskDetailId \|\| activeTaskId/);
});

test('ratings are persisted through a participant-aware RPC and exposed as aggregates', () => {
  assert.match(html, /jwWorkflowRpc\('jw_rate_task'/);
  assert.match(migration, /Only task participants can rate this task/i);
  assert.match(migration, /'rating_summary'/i);
  assert.doesNotMatch(migration.slice(migration.indexOf('create or replace function public.jw_get_public_writer_profile_v2')), /'comment'/i);
  assert.match(api, /jw_get_public_writer_profile_v2/);
  assert.match(api, /'rating_summary'/);
  const finalBidPanelStart = html.lastIndexOf('renderEmployerBidPanel = function(t)');
  const finalBidPanelEnd = html.indexOf('function jwReviewPanelHtml', finalBidPanelStart);
  const finalBidPanel = html.slice(finalBidPanelStart, finalBidPanelEnd);
  assert.match(finalBidPanel, /openWriterProfileModal/);
  assert.doesNotMatch(finalBidPanel, /jwBidWriterRatingInline|jwBidWriterRatingPanel|rating_avg|Top rated advantage/);
  assert.match(html, /window\.jwHydrateBidWriterRatings = jwHydrateBidWriterRatings/);
});

test('new workflow RPCs are denied to anonymous users', () => {
  for (const name of [
    'jw_open_dispute',
    'jw_resolve_dispute',
    'jw_extend_task_deadline',
    'jw_request_deadline_extension',
    'jw_respond_deadline_extension',
    'jw_rate_task'
  ]) {
    assert.match(migration, new RegExp(`revoke all on function public\\.${name}\\(`, 'i'));
    assert.match(migration, new RegExp(`grant execute on function public\\.${name}\\(.*authenticated`, 'i'));
  }
});
