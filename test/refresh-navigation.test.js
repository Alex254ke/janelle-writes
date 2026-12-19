import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function sourceBetween(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `${startMarker} should exist before ${endMarker}`);
  return html.slice(start, end);
}

test('refresh route access is restricted to pages available to the signed-in role', () => {
  const source = sourceBetween('function canRestoreAppPage(page)', 'function getRefreshRoute()');
  const pages = new Set([
    'page-student-dashboard', 'page-emp-tasks', 'page-writer-available',
    'page-admin-control', 'page-task-details'
  ]);
  const document = { getElementById: id => pages.has(id) ? {} : null };

  const forUser = currentUser => new Function(
    'currentUser', 'document', 'isJwAdmin',
    `${source}; return canRestoreAppPage;`
  )(currentUser, document, () => currentUser.role === 'admin');

  assert.equal(forUser({ role: 'student' })('emp-tasks'), true);
  assert.equal(forUser({ role: 'student' })('writer-available'), false);
  assert.equal(forUser({ role: 'writer' })('writer-available'), true);
  assert.equal(forUser({ role: 'writer' })('admin-control'), false);
  assert.equal(forUser({ role: 'admin' })('admin-control'), true);
  assert.equal(forUser({ role: 'student' })('task-details'), true);
});

test('refresh resolves normal sections and dedicated order links from the URL hash', () => {
  const source = sourceBetween('function getRefreshRoute()', 'function appRouteUrl(page)');
  const buildResolver = hash => new Function(
    'window', 'getHomePage', 'canRestoreAppPage',
    `${source}; return getRefreshRoute;`
  )({ location: { hash } }, () => 'writer-dashboard', page => ['writer-available', 'task-details'].includes(page));

  assert.deepEqual(buildResolver('#writer-available')(), { page: 'writer-available', taskId: '' });
  assert.deepEqual(buildResolver('#task=JW-1042')(), { page: 'task-details', taskId: 'JW-1042' });
  assert.deepEqual(buildResolver('#admin-control')(), { page: 'writer-dashboard', taskId: '' });
  assert.deepEqual(buildResolver('#access_token=secret')(), { page: 'writer-dashboard', taskId: '' });
});

test('app launch and browser history preserve the resolved refresh location', () => {
  const launch = sourceBetween('function launchApp(options = {})', 'function buildSidebar()');
  assert.match(launch, /const initialRoute = getRefreshRoute\(\)/);
  assert.match(launch, /navigate\(initialRoute\.page, \{ skipHistory: true \}\)/);
  assert.match(launch, /initBackButtonGuard\(initialRoute\.page\)/);

  const history = sourceBetween('function initBackButtonGuard(initialPage = getHomePage())', 'function handleBackButtonAction(event)');
  assert.match(history, /setAppHistory\(initialPage, 'replace'\)/);
  assert.match(history, /setAppHistory\(initialPage, 'push'\)/);

  const routeUrl = sourceBetween('function appRouteUrl(page)', 'function resetBackLogoutWarning()');
  assert.match(routeUrl, /page === 'task-details'/);
  assert.match(routeUrl, /\^#task=/);
  assert.match(routeUrl, /window\.location\.hash/);
});

test('saved sessions show only a neutral loader until the workspace is restored', () => {
  assert.match(html, /<html[^>]+class="jw-booting"/);
  assert.match(html, /window\.__jwBootHadSavedSession = !!localStorage\.getItem\('jw_session'\)/);
  assert.match(html, /html\.jw-booting #auth-callback-loading \{\s*display:flex !important;/);
  assert.match(html, /if \(window\.__jwBootHadSavedSession\)[\s\S]*?Restoring your workspace/);
  assert.doesNotMatch(html, /html\.jw-booting #landing-page[\s\S]*?display:block !important/);
});

test('startup runs after route handlers and has no delayed loader or hash re-opener',()=>{
  assert.ok(html.indexOf('jwStartApplication();') > html.indexOf('function jwReleaseWorkspaceAnimation()'));
  const launch=sourceBetween('function launchApp(options = {})','function buildSidebar()');
  assert.doesNotMatch(launch,/finishInitialPageBoot|refreshDashboardDataInBackground/);
  const release=sourceBetween('function jwReleaseWorkspaceAnimation()', 'function jwApplyBackgroundWorkspaceResults');
  assert.match(release,/finishInitialPageBoot\(false\)/);
  assert.doesNotMatch(html,/jwStartTaskHashPolling|jwStrictWorkspaceBoot\('existing-session'\)|Loading dashboard data\.\.\.|openTaskDetailsPage\(id, \{ fast:true, skipHistory:true \}\)/);
});

test('recent employer orders are the newest five by creation time, regardless of fetch order',()=>{
  const src=sourceBetween('function jwRecentEmployerOrders','function renderEmpDashboard');
  const recent=new Function(src+';return jwRecentEmployerOrders')();
  const rows=[4,1,6,3,2,5].map(id=>({id,created_at:'2026-10-01T0'+id+':00:00Z'}));
  rows.push({id:7,order_date:'2026-10-02'},{id:0,created_at:'unknown'});
  assert.deepEqual(recent(rows).map(t=>t.id),[7,6,5,4,3]);
  assert.deepEqual(recent([...rows].reverse()).map(t=>t.id),[7,6,5,4,3]);
  assert.equal(rows[0].id,4);
  assert.match(html,/const recent = jwRecentEmployerOrders\(mine\)/);
});
