// ximera-chrome runtime entry — drives the navbar progress bar from the
// number ximera-core publishes on <html data-ximera-progress> after every
// render (core/boot.js). That is the same value core sends to
// agent.setProgress(), so the bar and the reported grade cannot disagree,
// and page progress works whether or not a Modulus backend is connected.
//
// The attribute is:
//   absent       — core has not booted yet
//   ""           — no problem environments on the page
//   "0" … "1"    — progress over the existing problem tree

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', hydrateProgress, { once: true });
  } else {
    hydrateProgress();
  }
}

function hydrateProgress() {
  const bar = document.getElementById('ximera-progress');
  if (!bar) return;

  const fill = bar.querySelector('.ximera-progress-fill');
  const value = bar.querySelector('.ximera-progress-value');
  if (!fill) return;

  const root = document.documentElement;

  function update() {
    const progress = pageProgress(root);
    if (progress === undefined) return;   // core not booted — keep the 0% placeholder
    if (progress === null) {
      // No problem environments on page — hide the bar entirely rather than showing 100%.
      bar.style.display = 'none';
      return;
    }
    bar.style.display = '';
    const pct = Math.round(progress * 100);
    fill.style.width = `${pct}%`;
    if (value) value.textContent = `${pct}%`;
    bar.setAttribute('aria-valuenow', String(pct));
  }

  update();

  // React to every progress change — ximera-core rewrites the attribute
  // as answers come in.
  new MutationObserver(update)
    .observe(root, { attributes: true, attributeFilter: ['data-ximera-progress'] });
}

// Read the progress ximera-core published. Returns [0,1]; null when the
// page has no problem environments (so the caller can hide the bar); undefined
// while core has not published anything yet. A page with no problem
// environments at all is known to have no progress bar without waiting for core.
function pageProgress(root) {
  const raw = root.dataset.ximeraProgress;
  if (raw === undefined) {
    return document.querySelector('.problem-environment') ? undefined : null;
  }
  const progress = raw === '' ? NaN : Number(raw);
  return Number.isFinite(progress) ? progress : null;
}
