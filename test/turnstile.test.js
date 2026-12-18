import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = html.slice(html.indexOf('const authWidgets ='), html.indexOf('async function doLogin()'));

test('auth challenges are isolated, single-use and reset after failures', async () => {
  const responses = new Map();
  const elements = ['login','signup','resend','recovery'].map(verification => ({
    dataset:{verification}, getClientRects:()=>[{}], clientWidth:320
  }));
  const window = {};
  const run = new Function('window','document','IntersectionObserver',
    source + '\nreturn verifiedAuth;')(window, {querySelectorAll:()=>elements}, class { observe() {} });
  assert.ok((await run('login', assert.fail)).error);
  window.turnstile = {
    render(el, options) { return options.action; },
    getResponse(id) { return responses.get(id); },
    reset(id) { responses.delete(id); }
  };
  window.jwTurnstileReady();
  for (const {dataset:{verification:action}} of elements) {
    assert.ok(html.includes('data-verification="' + action + '"'));
    assert.ok(html.includes("verifiedAuth('" + action + "', captchaToken"));
    assert.ok((await run(action, assert.fail)).error);
    responses.set(action, action + '-token');
    const first = run(action, token => token);
    assert.ok((await run(action, assert.fail)).error);
    assert.equal(await first, action + '-token');
    assert.ok((await run(action, assert.fail)).error);
    responses.set(action, 'retry');
    await assert.rejects(run(action, async () => { throw Error('offline'); }), /offline/);
    assert.equal(responses.has(action), false);
  }
});
