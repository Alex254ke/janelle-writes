// Only the mobile public page changes. Cache both trees so resizing preserves form state.
(() => {
  const landing = document.getElementById('landing-page');
  const template = document.getElementById('mobile-landing-template');
  if (!landing || !template) return;
  const mobile = window.matchMedia('(max-width:760px)');
  const desktopTree = document.createDocumentFragment();
  const mobileTree = template.content.cloneNode(true);
  let showingMobile = false;

  function bindDemo(root) {
    const demo = root.querySelector('[data-order-demo]');
    if (!demo) return;
    const tabs = Array.from(demo.querySelectorAll('[role="tab"]'));
    const panels = Array.from(demo.querySelectorAll('[role="tabpanel"]'));
    function activate(index, focus = false) {
      tabs.forEach((tab, i) => {
        tab.setAttribute('aria-selected', String(i === index));
        tab.tabIndex = i === index ? 0 : -1;
        panels[i].hidden = i !== index;
      });
      if (focus) tabs[index].focus();
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(index));
      tab.addEventListener('keydown', event => {
        let next;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        else return;
        event.preventDefault();
        activate(next, true);
      });
    });
  }
  bindDemo(mobileTree);

  function updateLayout() {
    if (mobile.matches === showingMobile) return;
    if (typeof closeLandingMenu === 'function') closeLandingMenu();
    const cached = showingMobile ? mobileTree : desktopTree;
    while (landing.firstChild) cached.appendChild(landing.firstChild);
    landing.appendChild(mobile.matches ? mobileTree : desktopTree);
    showingMobile = mobile.matches;
  }
  mobile.addEventListener('change', updateLayout);
  updateLayout();

  document.querySelectorAll('.auth-role-select .role-card').forEach(card => {
    card.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      card.click();
    });
  });

  // Add labels without replacing rows or handlers; the CSS changes only phones.
  const compact = matchMedia('(max-width:900px)');
  const original = '#page-emp-tasks,#page-writer-tasks,#page-writer-available,#page-writer-bids,#page-bid-requests';
  function labelOrderTables() {
    const selector = compact.matches ? '#app-shell .page.active table' : `#app-shell :is(${original}) table`;
    document.querySelectorAll(selector).forEach(table => {
      if (table.closest('#invoice-print-area,dialog') || table.tHead?.rows.length !== 1) return;
      const headings = Array.from(table.tHead.rows[0].cells, cell => cell.textContent.trim());
      if (!headings.length || table.querySelector('thead [colspan], [rowspan]')) return;
      table.classList.add('mobile-order-table');
      table.querySelectorAll(':scope > tbody > tr').forEach(row => {
        Array.from(row.cells).forEach((cell, index) => {
          const label = cell.colSpan > 1 ? '' : (headings[index] || '');
          if (cell.dataset.mobileOrderLabel !== label) cell.dataset.mobileOrderLabel = label;
        });
      });
    });
  }
  labelOrderTables();
  const workspace = document.getElementById('app-shell');
  let frame;
  function scheduleLabels() {
    if (frame || !matchMedia('(width < 1024px)').matches) return;
    frame = requestAnimationFrame(() => { frame = null; labelOrderTables(); });
  }
  compact.addEventListener('change', () => {
    if (!compact.matches) document.querySelectorAll('#app-shell table.mobile-order-table').forEach(table => {
      if (!table.closest(original)) table.classList.remove('mobile-order-table');
    });
    scheduleLabels();
  });
  matchMedia('(width < 1024px)').addEventListener('change', scheduleLabels);
  if (workspace) {
    const observer = new MutationObserver(scheduleLabels);
    workspace.querySelectorAll('.page').forEach(page => {
      observer.observe(page, { attributes:true, attributeFilter:['class'] });
    });
    new MutationObserver(scheduleLabels).observe(workspace, { childList:true, subtree:true });
  }
})();
