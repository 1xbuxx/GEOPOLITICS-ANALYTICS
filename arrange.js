// Arranged dashboard: one news feed with tabs, one Layers drawer, clean globe.
// Scout/X bodies are produced by polish.js in a hidden host band and moved into
// the feed panes; theatre clocks move into the feed header. Nothing pops up unasked.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function showFeed(key) {
    document.querySelectorAll('[data-feed-tab]').forEach((b) => b.classList.toggle('on', b.dataset.feedTab === key));
    document.querySelectorAll('[data-feed-pane]').forEach((p) => { p.hidden = p.dataset.feedPane !== key; p.classList.toggle('on', p.dataset.feedPane === key); });
  }
  document.querySelectorAll('[data-feed-tab]').forEach((b) => b.addEventListener('click', () => showFeed(b.dataset.feedTab)));
  window.OSINT_FEED_TAB = showFeed;
  function place() {
    const band = $('bottom-band');
    if (band) band.hidden = true;
    const scout = $('bb-news-body'), scoutPane = $('scout-pane');
    if (scout && scoutPane && scout.parentNode !== scoutPane) scoutPane.replaceChildren(scout);
    const x = $('bb-x-body'), xPane = $('x-pane');
    if (x && xPane && x.parentNode !== xPane) xPane.replaceChildren(x);
    const clocks = document.querySelector('.th-clockwrap'), host = $('feed-clocks');
    if (clocks && host && clocks.parentNode !== host) host.appendChild(clocks);
    const tz = $('tz'); if (tz) tz.hidden = true;
    const xb = $('box-briefing'); if (xb) xb.hidden = true;
    document.body.classList.remove('desk-band');
  }
  place();
  const iv = setInterval(place, 500);
  setTimeout(() => clearInterval(iv), 20000);
  window.addEventListener('resize', place);
})();
