(() => {
  const screen = document.getElementById('auth-screen');
  const stage = screen.querySelector('.studio-stage');
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  function updatePose() {
    const field = document.activeElement;
    const pose = !screen.contains(field) || !field.matches('input') ? 'wave'
      : field.type === 'password' ? 'privacy'
      : field.id.includes('password') ? 'peek' : 'typing';
    screen.dataset.pose = pose;
  }
  screen.addEventListener('focusin', updatePose);
  screen.addEventListener('focusout', () => {
    if (screen.dataset.pose !== 'error') updatePose();
  });
  screen.addEventListener('input', updatePose);
  new MutationObserver(updatePose).observe(screen, { subtree:true, attributeFilter:['type'] });
  screen.addEventListener('pointermove', event => {
    if (!motion.matches || event.pointerType !== 'mouse') return;
    stage.style.setProperty('--x', (event.clientX / innerWidth - .5) * 14 + 'px');
    stage.style.setProperty('--y', (event.clientY / innerHeight - .5) * 10 + 'px');
  }, { passive:true });
  screen.addEventListener('auth-result', event => {
    if (!event.detail) {
      screen.dataset.pose = 'error';
      return;
    }
    if (!motion.matches) return;
    const badge = document.createElement('div');
    badge.className = 'studio-success';
    badge.setAttribute('aria-hidden','true');
    badge.innerHTML = '<div class="studio-actor"></div>';
    document.body.append(badge);
    setTimeout(() => badge.remove(), 1700);
  });
  window.visualViewport?.addEventListener('resize', () => {
    if (visualViewport.scale !== 1) return;
    screen.style.setProperty('--studio-visible', visualViewport.height + 'px');
    const field = document.activeElement;
    if (!screen.contains(field) || !field.matches('input,select')) return;
    field.scrollIntoView({ block:'nearest', behavior:'instant' });
  });
})();
