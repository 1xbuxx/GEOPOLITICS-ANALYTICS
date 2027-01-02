// Split-side overflow: boxes fill the right half first; any that do not fit move to a matching group on the left.
(() => {
  'use strict';
  const bar = document.getElementById('topbar');
  const left = document.getElementById('boxes-left');
  const right = document.getElementById('boxes-right');
  const logo = bar.querySelector('.logo-block');
  const boxes = [...right.children];
  const GAP = 4;

  function layout() {
    boxes.forEach((b) => right.appendChild(b));
    const room = bar.clientWidth / 2 - 8;
    let used = 0;
    let cut = 0;
    // Walk from the far right so the first boxes (the navigation) are the ones that move left last.
    for (let i = 0; i < boxes.length; i++) {
      used += boxes[i].offsetWidth + GAP;
      if (used > room) break;
      cut = i + 1;
    }
    boxes.slice(cut).forEach((b) => left.appendChild(b));
    left.style.maxWidth = `${Math.max(80, bar.clientWidth / 2 - logo.offsetWidth - 8)}px`;
    right.style.maxWidth = `${Math.max(80, room)}px`;
    document.getElementById('root').style.setProperty('--top-h', `${Math.max(50, left.scrollHeight + 8, right.scrollHeight + 8)}px`);
    window.OSINT_MAP_BRIDGE?.getMap()?.resize();
  }

  let queued = 0;
  const queue = () => { cancelAnimationFrame(queued); queued = requestAnimationFrame(layout); };
  window.addEventListener('resize', queue);
  window.addEventListener('hud:boxes', queue);
  document.fonts?.ready.then(queue);
  queue();

  // Layers drawer and theatre-times show/hide.
  const lp = document.getElementById('lp');
  document.getElementById('box-layers').addEventListener('click', () => { lp.hidden = !lp.hidden; });
  if (window.innerWidth <= 1100) lp.hidden = true;
  const tz = document.getElementById('tz');
  const tzOpen = document.getElementById('tz-open');
  const setTz = (show) => { tz.hidden = !show; if (tzOpen) tzOpen.hidden = show; };
  document.getElementById('tz-close').addEventListener('click', (e) => { e.stopPropagation(); setTz(false); });
  tzOpen?.addEventListener('click', () => setTz(true));
})();
