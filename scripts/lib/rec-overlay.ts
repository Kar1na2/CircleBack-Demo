/**
 * Recording-only overlays for `pnpm record:demos`. Injected by the recorder with `page.addInitScript`, never
 * shipped in the app. Plain JavaScript in a string so the page gets exactly this source (no bundler helpers).
 *
 * Everything lives in one shadow root appended to <html> on first use (after hydration, outside <body>), so the
 * app's CSS can't style it and React never sees it. The host has `pointer-events: none`, so real clicks and
 * `elementFromPoint` go straight through to the app.
 *
 * - cursor: a dot that glides to a point (CSS transition), plus a click ripple;
 * - ring: a soft pulsing outline that follows its element every frame, clipped to the element's scroll panes;
 * - caption bar: 22px white on near-black, at most 2 lines, at the bottom (just above the honesty footer) or at
 *   the top. `place` picks the side from every rect it must not cover and reports any overlap left;
 * - card: a full-screen title / end card.
 */

export type CaptionPlacement = {
  pos: "top" | "bottom";
  /** Names of the protected rects the bar still overlaps (must be empty). */
  conflicts: string[];
  /** Rendered line count of the caption text (must be ≤ 2). */
  lines: number;
};

export type RecApi = {
  card(text: string, sub: string | null, fadeMs: number): Promise<void>;
  hideCard(fadeMs: number): Promise<void>;
  caption(text: string, avoid: string[]): CaptionPlacement;
  place(avoid: string[]): CaptionPlacement;
  hideCaption(): Promise<void>;
  /** Marks the element being pointed at (protected from the caption); `ring` also shows the pulsing outline. */
  point(el: Element, ring: boolean): void;
  /** Marks the element about to be clicked (protected from the caption), or clears it. */
  setClick(el: Element | null): void;
  anchor(el: Element, mode: "point" | "click"): { x: number; y: number } | null;
  ensureVisible(el: Element): Promise<void>;
  settle(el: Element): Promise<void>;
  cursorTo(x: number, y: number, ms: number): Promise<void>;
  ripple(x: number, y: number): void;
  hits(el: Element, x: number, y: number): boolean;
  painted(): Promise<void>;
};

declare global {
  interface Window {
    __rec: RecApi;
  }
}

export const OVERLAY_JS = String.raw`(function () {
  if (window.__rec) return;
  var FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  var ACCENT = '234, 88, 12';
  var CSS = [
    ':host{all:initial}',
    '.layer{position:fixed;inset:0;pointer-events:none;font-family:' + FONT + ';-webkit-font-smoothing:antialiased}',
    '.cursor{position:fixed;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;',
    '  background:rgba(15,23,42,.55);border:2px solid #fff;box-sizing:border-box;box-shadow:0 1px 5px rgba(0,0,0,.4);',
    '  transition-property:transform;transition-timing-function:cubic-bezier(.45,0,.2,1);z-index:5}',
    '.ripple{position:fixed;left:0;top:0;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;',
    '  border:3px solid rgba(' + ACCENT + ',.95);box-sizing:border-box;animation:rip .55s ease-out forwards;z-index:4}',
    '@keyframes rip{from{transform:var(--at) scale(.3);opacity:1}to{transform:var(--at) scale(1.35);opacity:0}}',
    '.ring{position:fixed;left:0;top:0;border-radius:10px;border:2.5px solid rgba(' + ACCENT + ',.95);box-sizing:border-box;',
    '  opacity:0;transition:opacity .25s ease;animation:pulse 1.5s ease-in-out infinite;z-index:3}',
    '@keyframes pulse{0%,100%{box-shadow:0 0 0 2px rgba(' + ACCENT + ',.10)}50%{box-shadow:0 0 0 8px rgba(' + ACCENT + ',.26)}}',
    '.bar{position:fixed;left:0;right:0;bottom:0;padding:13px 48px 14px;background:#0b0e13;color:#fff;',
    '  font-size:22px;line-height:30px;font-weight:500;text-align:center;opacity:0;transition:opacity .25s ease;z-index:2}',
    '.bar .t{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-width:1240px;margin:0 auto}',
    '.card{position:fixed;inset:0;background:#0b0e13;color:#fff;display:flex;flex-direction:column;align-items:center;',
    '  justify-content:center;gap:20px;opacity:0;z-index:6}',
    '.card .h{font-size:40px;line-height:1.3;font-weight:600;letter-spacing:-.01em;text-align:center;max-width:1340px;padding:0 50px;text-wrap:balance}',
    '.card .s{font-size:21px;color:#9aa5b4;text-align:center}'
  ].join('\n');

  var host, cursor, ring, bar, barText, card, cardH, cardS;
  var target = null, clickEl = null, ringOn = false, rafId = 0, barPos = 'bottom', barShown = false;
  var currentAvoid = [], watchId = 0;
  var cur = { x: 720, y: 450 };

  function el(cls) { var e = document.createElement('div'); e.className = cls; return e; }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function painted() {
    return new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(function () { r(); }); }); });
  }

  function ensure() {
    if (host && host.isConnected) return;
    host = document.createElement('div');
    host.setAttribute('data-recording-overlay', '');
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    var shadow = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent = CSS;
    var layer = el('layer');
    ring = el('ring'); bar = el('bar'); barText = el('t'); bar.appendChild(barText);
    cursor = el('cursor'); card = el('card'); cardH = el('h'); cardS = el('s');
    card.appendChild(cardH); card.appendChild(cardS);
    layer.appendChild(ring); layer.appendChild(bar); layer.appendChild(cursor); layer.appendChild(card);
    shadow.appendChild(style); shadow.appendChild(layer);
    cursor.style.transform = 'translate(' + cur.x + 'px,' + cur.y + 'px)';
    document.documentElement.appendChild(host);
  }

  /** The element's rect, intersected with every clipping ancestor and the viewport (null when nothing shows). */
  function clipRect(e) {
    var r = e.getBoundingClientRect();
    var L = r.left, T = r.top, R = r.right, B = r.bottom;
    for (var p = e.parentElement; p; p = p.parentElement) {
      var cs = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(cs.overflowX + ' ' + cs.overflowY)) {
        var pr = p.getBoundingClientRect();
        L = Math.max(L, pr.left); T = Math.max(T, pr.top); R = Math.min(R, pr.right); B = Math.min(B, pr.bottom);
      }
    }
    L = Math.max(L, 0); T = Math.max(T, 0); R = Math.min(R, innerWidth); B = Math.min(B, innerHeight);
    return R - L > 1 && B - T > 1 ? { left: L, top: T, right: R, bottom: B, width: R - L, height: B - T } : null;
  }

  function scroller(e) {
    for (var p = e.parentElement; p; p = p.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 1) return p;
    }
    return null;
  }

  function track() {
    rafId = 0;
    var r = ringOn && target && target.isConnected ? clipRect(target) : null;
    if (!r) {
      ring.style.opacity = '0';
    } else {
      // 5px outside the element, but never past the viewport's edge (full-width bars keep all four sides).
      var L = Math.max(2, r.left - 5), T = Math.max(2, r.top - 5);
      var R = Math.min(innerWidth - 2, r.right + 5), B = Math.min(innerHeight - 2, r.bottom + 5);
      ring.style.transform = 'translate(' + L + 'px,' + T + 'px)';
      ring.style.width = R - L + 'px';
      ring.style.height = B - T + 'px';
      ring.style.opacity = '1';
    }
    if (ringOn) rafId = requestAnimationFrame(track);
  }

  function footerOffset() {
    var f = document.querySelector('[data-honesty-footer]');
    if (!f) return 0;
    var r = f.getBoundingClientRect();
    return r.bottom >= innerHeight - 2 && r.top < innerHeight ? Math.max(0, Math.round(innerHeight - r.top)) : 0;
  }

  function protectedRects(avoid) {
    var out = [];
    function add(name, e) { var r = e && e.isConnected ? clipRect(e) : null; if (r) out.push({ name: name, r: r }); }
    add('pointed', target);
    add('clicked', clickEl);
    (avoid || []).forEach(function (sel) {
      document.querySelectorAll(sel).forEach(function (e) { add(sel, e); });
    });
    return out;
  }

  function place(avoid) {
    ensure();
    if (avoid) currentAvoid = avoid;
    var vh = innerHeight, fo = footerOffset();
    var items = protectedRects(currentAvoid);
    var B = zone('bottom'), T = zone('top');
    function hits(z) {
      return items.filter(function (a) { return a.r.bottom > z.top + 0.5 && a.r.top < z.bottom - 0.5; }).map(function (a) { return a.name; });
    }
    var lowerThird = items.some(function (a) { return (a.r.top + a.r.bottom) / 2 > (vh * 2) / 3; });
    var pos = lowerThird || hits(B).length ? 'top' : 'bottom';
    if (pos === 'top' && hits(T).length && !hits(B).length) pos = 'bottom';
    if (pos === 'top') { bar.style.top = '0px'; bar.style.bottom = 'auto'; }
    else { bar.style.top = 'auto'; bar.style.bottom = fo + 'px'; }
    if (barShown && pos !== barPos) {
      bar.style.transition = 'none'; bar.style.opacity = '0'; void bar.offsetHeight;
      bar.style.transition = 'opacity .25s ease'; bar.style.opacity = '1';
    }
    barPos = pos;
    return { pos: pos, conflicts: hits(pos === 'top' ? T : B), lines: Math.round(barText.scrollHeight / 30) };
  }

  function zone(pos) {
    var vh = innerHeight, h = bar.offsetHeight, fo = footerOffset();
    return pos === 'top' ? { top: 0, bottom: h } : { top: vh - fo - h, bottom: vh - fo };
  }

  /** While a caption is up: if anything protected moves or appears under the bar (a toast), re-place it at once. */
  function watch() {
    watchId = 0;
    if (!barShown) return;
    var z = zone(barPos);
    var covered = protectedRects(currentAvoid).some(function (a) { return a.r.bottom > z.top + 0.5 && a.r.top < z.bottom - 0.5; });
    if (covered) place(currentAvoid);
    watchId = requestAnimationFrame(watch);
  }

  function settle(e, minMs) {
    var min = minMs || 150;
    return new Promise(function (resolve) {
      var start = performance.now(), last = '', stable = 0;
      function tick() {
        var r = e.getBoundingClientRect();
        var k = Math.round(r.top) + ',' + Math.round(r.left);
        if (k === last) stable++; else { stable = 0; last = k; }
        var t = performance.now() - start;
        if ((t > min && stable >= 8) || t > 3500) resolve(); else requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });
  }

  window.__rec = {
    painted: painted,
    card: function (text, sub, fadeMs) {
      ensure();
      cardH.textContent = text;
      cardS.textContent = sub || '';
      cardS.style.display = sub ? '' : 'none';
      card.style.transition = fadeMs ? 'opacity ' + fadeMs + 'ms ease' : 'none';
      void card.offsetHeight;
      card.style.opacity = '1';
      return wait(fadeMs || 0).then(painted);
    },
    hideCard: function (fadeMs) {
      ensure();
      card.style.transition = 'opacity ' + fadeMs + 'ms ease';
      card.style.opacity = '0';
      return wait(fadeMs + 30);
    },
    caption: function (text, avoid) {
      ensure();
      barText.textContent = text;
      bar.style.transition = 'none'; bar.style.opacity = '0'; barShown = false;
      var placed = place(avoid);
      void bar.offsetHeight;
      bar.style.transition = 'opacity .25s ease'; bar.style.opacity = '1'; barShown = true;
      if (!watchId) watchId = requestAnimationFrame(watch);
      return placed;
    },
    place: place,
    hideCaption: function () {
      ensure();
      bar.style.transition = 'opacity .25s ease'; bar.style.opacity = '0'; barShown = false;
      ringOn = false; target = null; clickEl = null; currentAvoid = [];
      ring.style.opacity = '0';
      return wait(260);
    },
    point: function (e, showRing) {
      ensure();
      target = e;
      ringOn = !!showRing;
      if (ringOn && !rafId) rafId = requestAnimationFrame(track);
      if (!ringOn) ring.style.opacity = '0';
    },
    setClick: function (e) { clickEl = e; },
    anchor: function (e, mode) {
      var r = clipRect(e);
      if (!r) return null;
      if (mode === 'click') return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      // Just outside the element's left edge (and its ring), level with its first line.
      return { x: Math.round(Math.max(12, r.left - 17)), y: Math.round(r.top + Math.min(r.height / 2, 16)) };
    },
    ensureVisible: function (e) {
      var full = e.getBoundingClientRect(), sc = scroller(e);
      var lim = sc ? sc.getBoundingClientRect() : { top: 0, bottom: innerHeight };
      var room = lim.bottom - lim.top, fits = full.height <= room - 16;
      var inView = fits
        ? full.top >= lim.top + 6 && full.bottom <= lim.bottom - 6
        : full.top >= lim.top - 1 && full.top <= lim.top + 80;
      // Prefer the upper two thirds when the pane can still scroll that far (keeps the caption at the bottom).
      var canLift = sc && lim.top < innerHeight / 2 && sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2;
      var low = fits && full.bottom > (innerHeight * 2) / 3 && canLift;
      if (inView && !low) return Promise.resolve();
      e.scrollIntoView({ behavior: 'smooth', block: fits ? 'center' : 'start' });
      return settle(e, 200);
    },
    settle: function (e) { return settle(e, 150); },
    cursorTo: function (x, y, ms) {
      ensure();
      cursor.style.transitionDuration = ms + 'ms';
      cursor.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      cur = { x: x, y: y };
      return wait(ms + 40);
    },
    ripple: function (x, y) {
      ensure();
      var r = el('ripple');
      r.style.setProperty('--at', 'translate(' + x + 'px,' + y + 'px)');
      r.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      host.shadowRoot.querySelector('.layer').appendChild(r);
      setTimeout(function () { r.remove(); }, 700);
    },
    hits: function (e, x, y) {
      var h = document.elementFromPoint(x, y);
      return !!h && (h === e || e.contains(h));
    }
  };
})();`;
