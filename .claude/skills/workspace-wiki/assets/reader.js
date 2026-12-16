// The same script runs in the standalone wiki and in OmniTool's bridge for older wikis.
(function () {
  function start() {
    var side = document.querySelector("nav.side");
    if (!side || !window.WIKI_ROOT || window.omniReaderReady) return;
    window.omniReaderReady = true;
    var root = new URL(window.WIKI_ROOT, location.href).href;
    var navKey = "wiki:nav:" + root;
    var pageKey = "wiki:page:" + location.pathname;
    function load(key) {
      try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (_) { return {}; }
    }
    function save(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
    }
    var nav = load(navKey), page = load(pageKey);
    function remember(parent, state, key) {
      state.open = state.open || {};
      var counts = new Map();
      parent.querySelectorAll("details").forEach(function (item) {
        var path = [], el = item;
        while (el) {
          var summary = el.querySelector(":scope > summary");
          var label = summary && summary.cloneNode(true);
          if (label) {
            var count = label.querySelector(".count");
            if (count) count.remove();
            path.unshift(label.textContent.trim());
          }
          el = el.parentElement && el.parentElement.closest("details");
        }
        var name = JSON.stringify(path);
        var index = counts.get(name) || 0;
        counts.set(name, index + 1);
        var id = name + index;
        if (typeof state.open[id] === "boolean") item.open = state.open[id];
        item.addEventListener("toggle", function () {
          state.open[id] = item.open;
          save(key, state);
        });
      });
    }
    remember(side, nav, navKey);
    var content = document.querySelector("main.content");
    if (content) remember(content, page, pageKey);
    document.body.classList.toggle("navopen", !!nav.menu);
    var menu = document.getElementById("navtoggle");
    if (menu) menu.addEventListener("click", function () {
      nav.menu = document.body.classList.contains("navopen");
      save(navKey, nav);
    });
    if (typeof nav.y === "number") side.scrollTop = nav.y;
    var scrollTimer;
    function flush() {
      clearTimeout(scrollTimer);
      if (!side.getClientRects().length) return;
      nav.y = side.scrollTop;
      page.y = window.scrollY;
      page.hash = location.hash;
      save(navKey, nav);
      save(pageKey, page);
    }
    function schedule() {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(flush, 150);
    }
    var y = page.y;
    if (typeof y === "number" && page.hash === location.hash) {
      history.scrollRestoration = "manual";
      window.scrollTo(0, y);
      if (document.readyState !== "complete") {
        var cancel = false;
        ["wheel", "pointerdown", "keydown", "touchstart"].forEach(function (event) {
          window.addEventListener(event, function () { cancel = true; }, { once: true });
        });
        window.addEventListener("load", function () {
          if (!cancel) requestAnimationFrame(function () { window.scrollTo(0, y); });
        }, { once: true });
      }
    }
    side.addEventListener("scroll", schedule);
    window.addEventListener("scroll", schedule);
    window.addEventListener("pagehide", flush);
    window.addEventListener("message", function (event) {
      if (event.source === window.parent && event.data && event.data.__omnitoolWikiCmd === "reload") flush();
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
