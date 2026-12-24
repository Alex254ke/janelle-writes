import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
test('mobile shortcuts respect each workspace and highlight dedicated chat rooms', () => {
  const src = source('syncMobileTab','recoveryEmailTemplateHtml');
  for (const [role,home,orders] of [
    ['writer','writer-dashboard','writer-available'],['student','student-dashboard','emp-tasks'],
    ['employer','emp-dashboard','emp-tasks'],['admin','admin-control','admin-all-orders']
  ]) {
    const nav = {};
    const tabs = [home,orders,'messages'].map(mobilePage=>({
      dataset:{mobilePage},classList:{toggle(){}},
      setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]}
    }));
    const context = {
      currentUser:{role},isJwAdmin:()=>role==='admin',_currentPage:home,
      document:{getElementById:()=>nav,querySelectorAll:()=>tabs},
      setUnreadBadge(){},totalUnreadMessages:()=>0
    };
    vm.runInNewContext(src+';renderMobileAppNav()',context);
    assert.ok(nav.innerHTML.includes('data-mobile-page="'+orders+'"'));
    assert.equal(tabs[0]['aria-current'],'page');
    context.syncMobileTab(role==='admin'?'admin-student-messages':'message-room');
    assert.equal(tabs[0]['aria-current'],undefined);
    assert.equal(tabs[2]['aria-current'],'page');
  }
});

test('chat follows a panned keyboard viewport, preserves reading position and resets on blur', () => {
  const src=readFileSync(new URL('../assets/chat-viewport.js',import.meta.url),'utf8');
  const handlers={}, styles=new Map(), classes=new Set();
  const thread={scrollHeight:850,clientHeight:300,scrollTop:112};
  const container={
    querySelector:()=>thread, classList:{add:key=>classes.add(key),remove:key=>classes.delete(key)},
    style:{setProperty:(key,v)=>styles.set(key,v),removeProperty:key=>styles.delete(key)}
  };
  const addEventListener=(name,fn)=>{handlers[name]=fn};
  const viewport={height:740,scale:1,offsetTop:0,addEventListener};
  const document={addEventListener,activeElement:{closest:()=>({closest:()=>container})}};
  const win={visualViewport:viewport,matchMedia:()=>({matches:true}),addEventListener};
  let frame;
  vm.runInNewContext(src,{window:win,document,requestAnimationFrame:fn=>{frame=fn;return 1}});
  handlers.focusin();frame();
  assert.ok(classes.has('chat-typing'));
  viewport.height=362;viewport.offsetTop=51;
  handlers.resize();handlers.scroll();frame();
  assert.equal(styles.get('--visible-height'),'362px');
  assert.equal(styles.get('--visible-top'),'51px');
  assert.equal(thread.scrollTop,112);
  document.activeElement=null;
  handlers.focusout();frame();
  assert.equal(styles.size,0);
  assert.equal(classes.size,0);
});
function source(name, next) {
  const start = html.indexOf(`function ${name}(`);
  assert.ok(start >= 0);
  return html.slice(start, html.indexOf(`\nfunction ${next}(`, start));
}

test('an incoming update refreshes only the open chat and preserves its draft and cursor', () => {
  let renders = 0;
  let input = { value:'Unsent feedback', selectionStart:4, selectionEnd:10, disabled:false };
  let thread = { scrollTop:120 };
  const originalInput = input;
  const scheduled = [];
  const context = {
    _activeMessageRoomTaskId:'QA-1', _currentPage:'message-room', _activeTaskModalId:null,
    document: {
      activeElement:originalInput,
      getElementById(id) { return id === 'message-room-input' ? input : id === 'message-room-thread' ? thread : null; },
      querySelector() { return { id:'page-message-room' }; }
    },
    updateBadges() {},
    renderMessageRoomPage() {
      renders += 1;
      input = { value:'', focus() { this.focused = true; }, setSelectionRange(start, end) { this.selection = [start, end]; } };
      thread = { scrollTop:0 };
    },
    jwSetMessageComposerBusy(field, busy) { field.disabled = busy; },
    setTimeout(fn) { scheduled.push(fn); }, console
  };
  vm.createContext(context);
  vm.runInContext(source('jwRefreshMessageRoomPreservingDraft', 'renderMessageRoomPage') + source('jwRenderLiveWorkspace', 'jwSetLiveState'), context);
  context.jwRenderLiveWorkspace('OTHER-ORDER');
  assert.equal(renders, 0);
  context.jwRenderLiveWorkspace('QA-1');
  assert.equal(renders, 1);
  assert.equal(input.value, 'Unsent feedback');
  assert.equal(input.focused, true);
  assert.deepEqual(input.selection, [4, 10]);
  scheduled.forEach(fn => fn());
  assert.equal(thread.scrollTop, 120);
});

test('copyright-only text does not trigger another icon replacement mutation', () => {
  const context = { JW_VISUAL_EMOJI_RE:/\p{Extended_Pictographic}\uFE0F?/gu };
  vm.createContext(context);
  vm.runInContext(source('jwIconifyTextNode', 'jwIconifyTree'), context);
  let replaced = false;
  context.jwIconifyTextNode({ nodeValue:'© 2026 Janelle Writes', parentElement:{}, replaceWith() { replaced = true; } });
  assert.equal(replaced, false);
});

test('revision orders remain selectable when the submission list refreshes', () => {
  const select = { value:'QA-REVISION', innerHTML:'' };
  const context = {
    document:{ getElementById() { return select; } },
    currentUser:{ email:'writer@test.invalid', role:'writer' },
    esc:String,
    sameEmail:(a, b) => a.toLowerCase() === b.toLowerCase(),
    tasks:[
      { id:'QA-REVISION', subject:'Revise introduction', taken_by:'writer@test.invalid', status:'revision' },
      { id:'OTHER-WRITER', subject:'Private task', taken_by:'other@test.invalid', status:'progress' },
      { id:'UNDER-REVIEW', subject:'Already submitted', taken_by:'writer@test.invalid', status:'submitted',revision_notes:'Earlier request' },
      { id:'ACTIVE', subject:'Assigned', taken_by:'writer@test.invalid', status:'in_progress' }
    ]
  };
  vm.createContext(context);
  vm.runInContext(source('writerTaskNeedsSubmitButton', 'openWriterSubmitForTask'), context);
  vm.runInContext(source('populateWriterSubmitSelect', 'toggleSubmitSection'), context);
  context.populateWriterSubmitSelect();
  assert.match(select.innerHTML, /value="ACTIVE"/);
  assert.equal(context.writerTaskNeedsSubmitButton(context.tasks[2]),false);
  assert.match(select.innerHTML, /value="QA-REVISION"/);
  assert.doesNotMatch(select.innerHTML, /OTHER-WRITER|UNDER-REVIEW/);
  assert.equal(select.value, 'QA-REVISION');
});
