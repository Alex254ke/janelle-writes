// Some mobile browsers pan the visible area instead of resizing the page.
(() => {
  const viewport = window.visualViewport;
  let frame, active;
  function fit() {
    frame = null;
    const field = document.activeElement;
    const container = field?.closest?.('.message-room-composer,.message-composer,.jw-bid-chat form')
      ?.closest('.page.active .message-room-shell,.page.active .message-panel,dialog[open].jw-bid-chat');
    const mobile = window.matchMedia('(max-width:820px), (pointer:coarse)').matches;
    const next = mobile && (!viewport || viewport.scale === 1) ? container : null;
    if (active && active !== next) {
      active.classList.remove('chat-typing');
      active.style.removeProperty('--visible-top');
      active.style.removeProperty('--visible-height');
    }
    active = next;
    if (!active) return;
    const thread = active.querySelector('.message-room-thread,.message-thread,.bid-chat-history');
    const following = thread && thread.scrollHeight - thread.clientHeight - thread.scrollTop < 60;
    active.style.setProperty('--visible-top', (viewport?.offsetTop || 0) + 'px');
    active.style.setProperty('--visible-height', (viewport?.height || window.innerHeight) + 'px');
    active.classList.add('chat-typing');
    if (following) thread.scrollTop = thread.scrollHeight;
  }
  function schedule() {
    if (frame == null) frame = requestAnimationFrame(fit);
  }
  document.addEventListener('focusin', schedule);
  document.addEventListener('focusout', schedule);
  window.addEventListener('resize', schedule);
  viewport?.addEventListener('resize', schedule);
  viewport?.addEventListener('scroll', schedule);
})();
