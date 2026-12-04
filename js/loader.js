/* NEXO loading screen: the "N" draws itself while the page loads.
   Classic (non-module) script: load it in <head> so it shows immediately. */
(function () {
  var me = document.currentScript;
  if (me && me.getAttribute("data-session-only")) { var has = false; try { has = !!localStorage.getItem("nx_login_at"); } catch (e) {} if (!has) { window.NXLoader = { hide: function () {} }; return; } }
  var s = document.createElement("style");
  s.textContent =
    "#nxLoader{position:fixed;inset:0;z-index:99999;background:#f7f7f8;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;transition:opacity .35s}" +
    "#nxLoader.off{opacity:0;pointer-events:none}" +
    "#nxLoader svg{width:96px;height:96px;overflow:visible}" +
    "#nxLoader .n{fill:none;stroke:#8b5cf6;stroke-width:7;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:100;stroke-dashoffset:100;animation:nxDraw 1.8s ease-in-out infinite}" +
    "#nxLoader .t{font:600 13px Poppins,system-ui,sans-serif;letter-spacing:.2em;color:#8a8a93;text-transform:uppercase}" +
    "@keyframes nxDraw{0%{stroke-dashoffset:100}55%{stroke-dashoffset:0}80%{stroke-dashoffset:0}100%{stroke-dashoffset:-100}}";
  document.head.appendChild(s);
  var d = document.createElement("div");
  d.id = "nxLoader";
  d.innerHTML = '<svg viewBox="0 0 60 60"><path class="n" pathLength="100" d="M12 50V10L48 50V10"/></svg><div class="t">Loading…</div>';
  document.documentElement.appendChild(d);

  var t0 = Date.now(), done = false;
  function hide() {
    if (done) return; done = true;
    setTimeout(function () {
      d.classList.add("off");
      setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 400);
    }, Math.max(0, 350 - (Date.now() - t0))); // show at least 0.35s so it never just flashes
  }
  window.NXLoader = { hide: hide };
  setTimeout(hide, 8000); // safety: never block the page forever
})();
