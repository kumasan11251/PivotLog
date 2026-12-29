(() => {
  if (location.origin !== 'https://pivotlog.app' || navigator.globalPrivacyControl) return;
  const referrer = document.referrer && new URL(document.referrer).hostname;
  const hosts = ['chatgpt.com', 'perplexity.ai', 'claude.ai', 'gemini.google.com', 'copilot.microsoft.com'];
  const utm = new URLSearchParams(location.search).get('utm_source');
  let source = hosts.find(host => referrer === host || referrer.endsWith('.' + host) || utm === host);
  if (!source) {
    if (/^(www\.)?google\.(com|co\.jp|co\.uk|[a-z]{2})$/.test(referrer)) source = 'google';
    else if (referrer === 'www.bing.com' || referrer === 'bing.com') source = 'bing';
    else source = referrer ? 'other' : 'direct';
  }
  // Only carry a coarse category within this tab. Never store a visitor ID.
  try {
    if (referrer === location.hostname && !utm) {
      const previous = sessionStorage.getItem('pivot_source');
      if ([...hosts, 'google', 'bing', 'direct', 'other'].includes(previous)) source = previous;
    }
    sessionStorage.setItem('pivot_source', source);
  } catch {
    // Storage may be disabled.
  }
  const page = location.pathname;
  function count(action) {
    const event = action === 'view' ? (page.startsWith('/en') ? 'english_page_view' : 'page_view') : 'store_click';
    (window.dataLayer ||= []).push({ event, page, source, platform: action === 'view' ? undefined : action });
    fetch('/api/stats', {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
      body: JSON.stringify({ page, source, action }),
    }).catch(() => {});
  }
  count('view');
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-store]');
    if (link) count(link.dataset.store);
  });
})();
