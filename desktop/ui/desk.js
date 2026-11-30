// Steam Trend Desk: the script for pages the desktop app draws itself (desktop/src/web). It does what the
// site's React components do on its own pages: the desktop title bar and its update panel
// (components/DeskTitleBar.tsx), the theme switch (components/ThemeSwitch.tsx), the two charts on /trends
// (components/TrendCharts.tsx), the month picker and the follow stars. All text from data is set with
// textContent, never as HTML.
(function () {
  "use strict";
  var LABEL = { build: "Build", consider: "Consider", careful: "Careful", avoid: "Avoid" };
  var ORDER = ["build", "consider", "careful", "avoid"];
  var SVGNS = "http://www.w3.org/2000/svg";

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) if (attrs[k] != null && attrs[k] !== false) e.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    (kids || []).forEach(function (c) { if (c != null) e.append(c); });
    return e;
  }
  function sv(tag, attrs, kids) {
    var e = document.createElementNS(SVGNS, tag);
    for (var k in attrs || {}) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    (kids || []).forEach(function (c) { if (c != null) e.append(c); });
    return e;
  }
  function relative(iso) {
    var mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return mins + " min ago";
    var hrs = Math.round(mins / 60);
    if (hrs < 48) return hrs + " h ago";
    return Math.round(hrs / 24) + " days ago";
  }

  // ---- Theme switch (footer) ----
  function themeSwitch() {
    var buttons = document.querySelectorAll(".theme-switch button[data-theme-choice]");
    var saved = "system";
    try { var t = localStorage.getItem("std:theme"); if (t === "light" || t === "dark") saved = t; } catch (e) {}
    function mark(t) { buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.themeChoice === t)); }); }
    mark(saved);
    buttons.forEach(function (b) {
      b.addEventListener("click", function () {
        var t = b.dataset.themeChoice, root = document.documentElement;
        if (t === "system") delete root.dataset.theme; else root.dataset.theme = t;
        try { if (t === "system") localStorage.removeItem("std:theme"); else localStorage.setItem("std:theme", t); } catch (e) {}
        mark(t);
      });
    });
  }

  // ---- Desktop title bar (only inside the desktop app) ----
  var TABS = [["/", "Report"], ["/trends", "Trends"], ["/ideas", "Game ideas"], ["/china", "China"], ["/idea", "Check my idea"], ["/launch", "Launch plan"]];
  var OPEN_EVENT = "desk:open-update-panel";

  function titleBar() {
    var desk = window.desk;
    if (!desk) return;
    var path = location.pathname;
    var active = function (href) {
      return href === "/" ? path === "/" || path.indexOf("/weekly") === 0 || path.indexOf("/monthly") === 0 : path === href || path.indexOf(href + "/") === 0;
    };
    var u = null, open = false, applying = false, error = null, researchBusy = false;

    var arrows = el("div", { class: "desk-nav-arrows" }, [
      navButton("back", "Back", "Back (Alt+Left)", "M10 3 5 8l5 5"),
      navButton("forward", "Forward", "Forward (Alt+Right)", "m6 3 5 5-5 5"),
    ]);
    function navButton(dir, label, title, d) {
      var b = el("button", { type: "button", "aria-label": label, title: title }, [sv("svg", { viewBox: "0 0 16 16", "aria-hidden": "true" }, [sv("path", { d: d })])]);
      b.addEventListener("click", function () { desk.nav(dir); });
      return b;
    }
    var tabs = el("nav", { class: "desk-tabs", "aria-label": "App sections" }, TABS.map(function (t) {
      var on = active(t[0]);
      return el("a", { href: t[0], class: on ? "on" : null, "aria-current": on ? "page" : null }, [t[1]]);
    }));
    var right = el("div", { class: "desk-right", "data-tauri-drag-region": true });
    var bar = el("header", { class: "desk-bar", "data-tauri-drag-region": true }, [arrows, tabs, right]);
    if (desk.win) bar.append(windowControls(desk.win));
    var panel = null;
    document.body.prepend(bar);

    function renderRight() {
      right.textContent = "";
      var available = u && u.status === "available";
      var b;
      if (available) {
        b = el("button", { type: "button", class: "desk-update", "aria-expanded": String(open), "aria-haspopup": "dialog" }, [
          sv("svg", { viewBox: "0 0 16 16", "aria-hidden": "true" }, [sv("path", { d: "M8 2v8m-3.5-3.5L8 10l3.5-3.5M3 13h10" })]),
          u.queued ? "Update queued" : "Update available",
        ]);
        b.addEventListener("click", function () { setOpen(!open); });
      } else {
        var checking = u && u.status === "checking";
        b = el("button", {
          type: "button", class: checking ? "desk-check checking" : "desk-check", "aria-expanded": String(open), "aria-haspopup": "dialog",
          title: u && u.checkedAt ? "Last checked " + relative(u.checkedAt) : "Check GitHub for a newer version",
        }, [sv("svg", { viewBox: "0 0 16 16", "aria-hidden": "true" }, [sv("path", { d: "M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" })]), el("span", {}, [checking ? "Checking…" : "Check for updates"])]);
        b.addEventListener("click", function () { if (open) setOpen(false); else window.dispatchEvent(new Event(OPEN_EVENT)); });
      }
      right.append(b);
      pill = b;
    }
    var pill = null;

    function setU(next) { u = next; renderRight(); renderPanel(); }
    function setOpen(v) { open = v; renderRight(); renderPanel(); }

    function renderPanel() {
      if (panel) { panel.remove(); panel = null; }
      if (!open || !u) return;
      panel = el("div", { class: "desk-panel", role: "dialog", "aria-label": "App updates" });
      var available = u.status === "available";
      if (available) {
        panel.append(el("h2", { class: "desk-panel-title" }, ["Update available"]));
        panel.append(el("p", { class: "desk-panel-sub" }, [u.behind + " new change" + (u.behind === 1 ? "" : "s") + " on GitHub since your version (" + u.head + ")."]));
        var list = el("ol", { class: "desk-changes" });
        (u.changes || []).forEach(function (c) { list.append(el("li", {}, [el("span", {}, [c.subject]), el("time", { datetime: c.date }, [relative(c.date)])])); });
        if (u.behind > (u.changes || []).length) list.append(el("li", { class: "desk-more" }, ["and " + (u.behind - u.changes.length) + " older"]));
        panel.append(list);
        if (u.dirty) panel.append(el("p", { class: "desk-note warn" }, ["Files in the app folder were edited on this PC. Commit or undo those edits before updating, so they aren't lost."]));
        if (u.needsReinstall && !u.dirty) panel.append(el("p", { class: "desk-note" }, ["This update installs new components too, so it takes a few minutes. The app shows each step and opens again by itself."]));
        if (u.queued) panel.append(el("p", { class: "desk-note" }, ["The update starts by itself as soon as the research run finishes, then the app restarts."]));
        else if (error) panel.append(el("p", { class: "desk-note warn" }, [error]));
        var actions = el("div", { class: "desk-actions" });
        if (!u.queued) {
          var go = researchBusy
            ? el("button", { type: "button", class: "desk-btn-go", disabled: applying }, ["Update when research finishes"])
            : el("button", { type: "button", class: "desk-btn-go", disabled: applying || u.dirty }, [applying ? "Updating…" : "Update and restart"]);
          go.addEventListener("click", function () { apply(researchBusy); });
          actions.append(go);
        }
        var later = el("button", { type: "button", class: "desk-btn-later", disabled: applying }, [u.queued ? "Close" : "Not now"]);
        later.addEventListener("click", function () { setOpen(false); });
        actions.append(later);
        panel.append(actions);
      } else {
        panel.append(el("h2", { class: "desk-panel-title" }, [u.status === "current" ? "You're up to date" : u.status === "checking" ? "Checking for updates…" : "Updates"]));
        panel.append(el("p", { class: "desk-panel-sub" }, [(u.message || (u.head ? "Version " + u.head + "." : "")) + " " + (u.checkedAt && u.status !== "checking" ? "Checked " + relative(u.checkedAt) + "." : "")]));
        if (u.status === "error") panel.append(el("p", { class: "desk-note" }, ['To install the latest version by hand, close the app and double-click "Update.cmd" in the app folder.']));
        var again = el("button", { type: "button", class: "desk-btn-later", disabled: u.status === "checking" }, ["Check again"]);
        again.addEventListener("click", function () { window.dispatchEvent(new Event(OPEN_EVENT)); });
        panel.append(el("div", { class: "desk-actions" }, [again]));
      }
      bar.append(panel);
    }

    function apply(whenFree) {
      applying = true; error = null; renderPanel();
      desk.applyUpdate({ whenFree: whenFree }).catch(function (e) { return { ok: false, message: String(e && e.message || e) }; }).then(function (r) {
        if (r.queued) applying = false;
        if (!r.ok) { applying = false; researchBusy = Boolean(r.research); error = r.message || "The update didn't finish."; }
        renderPanel();
      });
    }

    desk.getUpdate().then(setU);
    desk.onUpdate(setU);
    desk.onOpenUpdate(function () { setOpen(true); });
    window.addEventListener(OPEN_EVENT, function () {
      open = true;
      if (u && u.status !== "available") u = Object.assign({}, u, { status: "checking", message: "" });
      setU(u);
      desk.checkUpdate().then(setU);
    });
    document.addEventListener("keydown", function (e) { if (open && e.key === "Escape") setOpen(false); });
    document.addEventListener("mousedown", function (e) {
      if (open && !(panel && panel.contains(e.target)) && !(pill && pill.contains(e.target))) setOpen(false);
    });
    renderRight();

    var onScroll = function () { bar.className = window.scrollY > 2 ? "desk-bar scrolled" : "desk-bar"; };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    // Keep the window's own colours in the page's theme.
    var mq = matchMedia("(prefers-color-scheme: light)");
    var sendTheme = function () { var t = document.documentElement.dataset.theme; desk.setTheme(t === "light" || t === "dark" ? t : mq.matches ? "light" : "dark"); };
    sendTheme();
    mq.addEventListener("change", sendTheme);
    new MutationObserver(sendTheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  function windowControls(win) {
    function b(action, label, cls, shape) {
      var btn = el("button", { type: "button", class: cls, "aria-label": label, title: label }, [sv("svg", { viewBox: "0 0 10 10", "aria-hidden": "true" }, [shape])]);
      btn.addEventListener("click", function () { win(action); });
      return btn;
    }
    return el("div", { class: "desk-winctl" }, [
      b("minimize", "Minimize", null, sv("path", { d: "M0 5h10" })),
      b("maximize", "Maximize", null, sv("rect", { x: "0.5", y: "0.5", width: "9", height: "9" })),
      b("close", "Close", "close", sv("path", { d: "M0 0l10 10M10 0 0 10" })),
    ]);
  }

  // ---- Charts on /trends (drawn at the container's real width so text stays readable) ----
  function ticks(n, w) {
    if (n <= 1) return [0];
    var want = Math.min(n, w < 500 ? 3 : 6), out = [];
    for (var k = 0; k < want; k++) { var i = Math.round((k * (n - 1)) / (want - 1)); if (out.indexOf(i) < 0) out.push(i); }
    return out;
  }
  function tip(wrap, x, w, rows) {
    var side = x < w * 0.25 ? "l" : x > w * 0.75 ? "r" : "c";
    var t = el("div", { class: "tc-tip tc-tip-" + side, style: "left: " + (x / w) * 100 + "%", role: "status" }, rows);
    wrap.append(t);
    return t;
  }
  function tipRow(v, extra) {
    return el("span", { class: "tc-tip-row v-" + v }, [el("i", { "aria-hidden": "true" }), " " + LABEL[v]].concat(extra ? [" ", extra] : []));
  }

  function mixChart(wrap, data) {
    var days = data.days, labels = data.labels, mix = data.mix.map(function (m) { var o = {}; ORDER.forEach(function (v, i) { o[v] = m[i]; }); return o; });
    var hover = null, tipEl = null;
    function draw(W) {
      wrap.textContent = "";
      var H = W < 500 ? 170 : 200, PL = 28, PB = 24, PT = 8;
      var max = Math.max.apply(null, [1].concat(mix.map(function (m) { return ORDER.reduce(function (s, v) { return s + m[v]; }, 0); })));
      var step = (W - PL) / Math.max(days.length, 1), bw = Math.max(2, Math.min(28, step - 2));
      var y = function (n) { return PT + (H - PT - PB) * (1 - n / max); };
      var svg = sv("svg", { viewBox: "0 0 " + W + " " + H, class: "tc-svg", role: "img", "aria-label": "Board mix by day: number of categories at each verdict" });
      [0, Math.round(max / 2), max].filter(function (g, i, a) { return a.indexOf(g) === i; }).forEach(function (g) {
        svg.append(sv("g", {}, [sv("line", { x1: PL, x2: W, y1: y(g), y2: y(g), class: "tc-grid" }), sv("text", { x: PL - 6, y: y(g) + 4, class: "tc-axis", "text-anchor": "end" }, [String(g)])]));
      });
      var cols = mix.map(function (m, i) {
        var x = PL + i * step + (step - bw) / 2, acc = 0;
        var g = sv("g", { class: "tc-col" });
        ORDER.forEach(function (v) {
          var n = m[v];
          if (!n) return;
          var y0 = y(acc); acc += n; var y1 = y(acc);
          g.append(sv("rect", { x: x, y: y1 + 1, width: bw, height: Math.max(1, y0 - y1 - 2), rx: Math.min(3, bw / 3), class: "tc-seg v-" + v }));
        });
        var hit = sv("rect", { x: PL + i * step, y: 0, width: step, height: H - PB, class: "tc-hit", tabindex: "0" }, [sv("title", {}, [labels[i] + ": " + ORDER.map(function (v) { return LABEL[v] + " " + m[v]; }).join(", ")])]);
        hit.addEventListener("mouseenter", function () { show(i); });
        hit.addEventListener("focus", function () { show(i); });
        g.append(hit);
        svg.append(g);
        return g;
      });
      ticks(days.length, W).forEach(function (i) { svg.append(sv("text", { x: PL + i * step + step / 2, y: H - 6, class: "tc-axis", "text-anchor": "middle" }, [labels[i]])); });
      svg.addEventListener("mouseleave", function () { show(null); });
      wrap.append(svg);
      function show(i) {
        hover = i;
        cols.forEach(function (g, k) { g.setAttribute("class", k === i ? "tc-col on" : "tc-col"); });
        if (tipEl) { tipEl.remove(); tipEl = null; }
        if (i == null) return;
        tipEl = tip(wrap, PL + i * step + step / 2, W, [el("b", {}, [labels[i]])].concat(ORDER.map(function (v) { return tipRow(v, el("b", { class: "num" }, [String(mix[i][v])])); })));
      }
      if (hover != null) show(hover);
    }
    sized(wrap, draw);
  }

  function stepChart(wrap, data) {
    var days = data.days, labels = data.labels, cells = data.cells, name = data.name;
    var hover = null;
    function draw(W) {
      wrap.textContent = "";
      var H = 170, PL = W < 500 ? 70 : 78, PB = 24, PT = 12;
      var step = (W - PL - 10) / Math.max(days.length - 1, 1);
      var x = function (i) { return days.length < 2 ? PL + (W - PL) / 2 : PL + i * step; };
      var lane = (H - PT - PB) / 3;
      var y = function (v) { return PT + ORDER.indexOf(v) * lane; };
      var segs = [], cur = "";
      cells.forEach(function (v, i) {
        if (!v) { if (cur) segs.push(cur); cur = ""; return; }
        cur = cur ? cur + " H" + x(i) + " V" + y(v) : "M" + x(i) + "," + y(v);
      });
      if (cur) segs.push(cur);
      var changes = cells.map(function (v, i) { return v && ((cells[i - 1] && cells[i - 1] !== v) || (!cells[i - 1] && !cells[i + 1])) ? i : -1; }).filter(function (i) { return i >= 0; });
      var lastI = cells.length - 1;
      var svg = sv("svg", { viewBox: "0 0 " + W + " " + H, class: "tc-svg", role: "img", "aria-label": name + ": verdict by day" });
      ORDER.forEach(function (v) {
        svg.append(sv("g", {}, [sv("line", { x1: PL, x2: W, y1: y(v), y2: y(v), class: "tc-grid" }), sv("text", { x: PL - 10, y: y(v) + 4, class: "tc-lane v-" + v, "text-anchor": "end" }, [LABEL[v]])]));
      });
      segs.forEach(function (d) { svg.append(sv("path", { d: d, class: "tc-step" })); });
      changes.forEach(function (i) { svg.append(sv("circle", { cx: x(i), cy: y(cells[i]), r: 5, class: "tc-dot v-" + cells[i] })); });
      if (cells[lastI]) svg.append(sv("circle", { cx: x(lastI), cy: y(cells[lastI]), r: 6, class: "tc-dot now v-" + cells[lastI] }));
      var cross = null;
      days.forEach(function (d, i) {
        var w = Math.max(step, 8);
        var hit = sv("rect", { x: x(i) - w / 2, y: 0, width: w, height: H - PB, class: "tc-hit" }, [sv("title", {}, [labels[i] + ": " + (cells[i] ? LABEL[cells[i]] : "not on the board")])]);
        hit.addEventListener("mouseenter", function () { show(i); });
        svg.append(hit);
      });
      ticks(days.length, W).forEach(function (i) {
        svg.append(sv("text", { x: x(i), y: H - 6, class: "tc-axis", "text-anchor": i === 0 ? "start" : i === days.length - 1 ? "end" : "middle" }, [labels[i]]));
      });
      svg.addEventListener("mouseleave", function () { show(null); });
      wrap.append(svg);
      var tipEl = null;
      function show(i) {
        hover = i;
        if (cross) { cross.remove(); cross = null; }
        if (tipEl) { tipEl.remove(); tipEl = null; }
        if (i == null) return;
        cross = sv("line", { x1: x(i), x2: x(i), y1: PT - 6, y2: H - PB + 2, class: "tc-cross" });
        svg.insertBefore(cross, svg.querySelector(".tc-hit"));
        tipEl = tip(wrap, x(i), W, [el("b", {}, [labels[i]]), cells[i] ? tipRow(cells[i]) : el("span", { class: "tc-tip-row muted" }, ["Not on the board"])]);
      }
      if (hover != null) show(hover);
    }
    sized(wrap, draw);
  }

  function sized(wrap, draw) {
    var last = 0;
    var go = function (w) { w = Math.max(280, Math.round(w)); if (w !== last) { last = w; draw(w); } };
    go(wrap.getBoundingClientRect().width || 900);
    new ResizeObserver(function (entries) { go(entries[0].contentRect.width); }).observe(wrap);
  }

  function charts() {
    document.querySelectorAll("[data-chart]").forEach(function (wrap) {
      var data;
      try { data = JSON.parse(wrap.dataset.chartData); } catch (e) { return; }
      if (wrap.dataset.chart === "mix") mixChart(wrap, data);
      else if (wrap.dataset.chart === "step") stepChart(wrap, data);
    });
  }

  // ---- Month picker, follow stars ----
  function pickers() {
    document.querySelectorAll(".wk-picker button[data-href]").forEach(function (b) {
      b.addEventListener("click", function () { location.href = b.dataset.href; });
    });
    document.querySelectorAll("select[data-go]").forEach(function (s) {
      s.addEventListener("change", function () { location.href = s.dataset.go + encodeURIComponent(s.value); });
    });
  }

  function stars() {
    document.querySelectorAll("button[data-watch]").forEach(function (b) {
      var item;
      try { item = JSON.parse(b.dataset.watch); } catch (e) { return; }
      var what = item.type === "game" ? item.label : item.label + " (" + item.type + ")";
      function mark(on) {
        b.className = on ? "watch-star on" : "watch-star";
        b.setAttribute("aria-pressed", String(on));
        b.title = on ? "Stop following " + what : "Follow " + what + " in the weekly review";
        var sr = b.querySelector(".sr-only");
        if (sr) sr.textContent = on ? "Following" : "Follow";
      }
      b.addEventListener("click", function () {
        var next = b.getAttribute("aria-pressed") !== "true";
        b.disabled = true;
        mark(next);
        fetch("/api/watchlist", { method: next ? "POST" : "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(item) })
          .then(function (r) { if (!r.ok) mark(!next); }, function () { mark(!next); })
          .then(function () { b.disabled = false; });
      });
    });
  }

  // ---- "Write…" research buttons (ReviewRunner, PitchRunner, ChinaRunner) ----
  function runners() {
    document.querySelectorAll("[data-runner]").forEach(function (box) {
      var cfg;
      try { cfg = JSON.parse(box.dataset.runner); } catch (e) { return; }
      var btn = box.querySelector(".update-btn"), note = box.querySelector(".update-note");
      var cancel = box.querySelector(".cancel-btn");
      var timers = [];
      function setNote(t) { note.textContent = t || ""; }
      function cancelButton() {
        if (cancel) return;
        cancel = el("button", { type: "button", class: "cancel-btn", title: "Stop this research now. Usage already spent isn't refunded." }, ["Cancel"]);
        btn.after(cancel);
        wireCancel();
      }
      function wireCancel() {
        if (!cancel) return;
        cancel.addEventListener("click", function () {
          cancel.disabled = true;
          cancel.textContent = "Stopping…";
          fetch("/api/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ job: cfg.job }) })
            .then(function (r) { if (!r.ok) throw new Error(); }, function () { throw new Error(); })
            .catch(function () { cancel.disabled = false; cancel.textContent = "Couldn't cancel, try again"; });
        });
      }
      function pending() {
        var started = Date.now();
        btn.disabled = true;
        var show = function () {
          var s = Math.floor((Date.now() - started) / 1000);
          btn.textContent = "";
          btn.append(el("span", { class: "spinner", "aria-hidden": "true" }), " " + (cfg.verb || "Writing") + "… " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"));
        };
        show();
        cancelButton();
        setNote(cfg.note);
        timers.push(setInterval(show, 1000));
        timers.push(setInterval(function () {
          fetch(cfg.pollUrl, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; }).then(function (json) {
            if (!json || json.busy) return;
            var st = json[cfg.pollKey] && json[cfg.pollKey].state;
            if (!st || st === "running") return;
            timers.forEach(clearInterval);
            location.reload();
          });
        }, 5000));
      }
      btn.addEventListener("click", function () {
        setNote("");
        var passcode;
        if (cfg.passcode) { passcode = window.prompt(cfg.prompt) || undefined; if (!passcode) return; }
        var body = Object.assign({}, cfg.startBody, { passcode: passcode });
        fetch(cfg.startUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
          .then(function (res) {
            if (!res.ok) return setNote(res.j.error || "Couldn't start (" + res.status + ")");
            pending();
          }, function () { setNote("Couldn't start. Try again."); });
      });
      wireCancel();
      if (cfg.running) pending();
    });
  }

  // ---- 👍/👎 with a reason on game ideas (components/IdeaParts.tsx IdeaReact) ----
  var THUMB = "M2 7h2.5v7H2zM6 14V7l3-5c1 0 1.8.8 1.6 1.8L10 6.5h3.4c.9 0 1.5.8 1.3 1.7l-1.1 4.7c-.2.7-.8 1.1-1.5 1.1z";
  function reactions() {
    document.querySelectorAll("[data-react]").forEach(function (box) {
      var cfg;
      try { cfg = JSON.parse(box.dataset.react); } catch (e) { return; }
      var reaction = cfg.reaction || null, why = cfg.why || "", saved = cfg.why || "", state = "idle";
      var up = box.querySelector(".gi-up"), down = box.querySelector(".gi-down");
      var form = null, input = null, save = null, err = null;
      function send(next, reason) {
        state = "saving"; render();
        fetch("/api/ideas", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: cfg.id, index: cfg.index, reaction: next, why: reason }) })
          .then(function (r) { if (!r.ok) throw new Error(); state = "idle"; saved = reason; render(); })
          .catch(function () { state = "error"; render(); });
      }
      function render() {
        box.className = "gi-react" + (reaction ? " on-" + reaction : "");
        up.className = "chip gi-up" + (reaction === "up" ? " picked" : "");
        up.setAttribute("aria-pressed", String(reaction === "up"));
        down.className = "chip gi-down" + (reaction === "down" ? " picked" : "");
        down.setAttribute("aria-pressed", String(reaction === "down"));
        form = box.querySelector("form.gi-why");
        if (reaction && !form) {
          var fid = "why-" + cfg.id + "-" + cfg.index;
          input = el("input", { id: fid, maxlength: "300" });
          input.value = why;
          input.addEventListener("input", function () { why = input.value; render(); });
          save = el("button", { type: "submit", class: "chip" });
          form = el("form", { class: "gi-why" }, [el("label", { class: "sr-only", for: fid }, ["Why"]), input, save]);
          form.addEventListener("submit", function (e) { e.preventDefault(); send(reaction, why); });
          down.after(form);
        } else if (!reaction && form) {
          form.remove(); form = null;
        }
        if (form) {
          input = form.querySelector("input"); save = form.querySelector("button");
          input.placeholder = reaction === "up" ? "What do you like about it? (optional, steers the next ideas)" : "What puts you off? (optional, steers the next ideas)";
          save.disabled = state === "saving" || why.trim() === saved.trim();
          save.textContent = why.trim() && why.trim() === saved.trim() ? "Saved" : "Save";
        }
        err = box.querySelector(".lp-save-err");
        if (state === "error" && !err) box.append(el("span", { class: "lp-save-err" }, ["Couldn't save. Try again."]));
        else if (state !== "error" && err) err.remove();
      }
      function pick(r) {
        var next = reaction === r ? null : r;
        reaction = next;
        if (!next) why = "";
        render();
        send(next, next ? why : "");
      }
      up.addEventListener("click", function () { pick("up"); });
      down.addEventListener("click", function () { pick("down"); });
      var f0 = box.querySelector("form.gi-why");
      if (f0) {
        input = f0.querySelector("input");
        input.addEventListener("input", function () { why = input.value; render(); });
        f0.addEventListener("submit", function (e) { e.preventDefault(); send(reaction, why); });
      }
    });
  }

  // ---- The category board's verdict filter and fold-outs (components/CategoryBoard.tsx) ----
  function boards() {
    document.querySelectorAll("[data-board]").forEach(function (board) {
      var chips = board.querySelectorAll(".chips [data-filter]");
      var cats = board.querySelectorAll(".cats > .cat");
      function choose(v, save) {
        chips.forEach(function (c) {
          var on = c.dataset.filter === v;
          c.setAttribute("aria-selected", String(on));
          c.className = (c.dataset.filter === "all" ? "chip" : "chip v-" + c.dataset.filter) + (on ? " on" : "");
        });
        cats.forEach(function (c) { c.style.display = v === "all" || c.dataset.verdict === v ? "" : "none"; });
        if (save) try { localStorage.setItem("std:verdict-filter", v); } catch (e) {}
      }
      chips.forEach(function (c) { c.addEventListener("click", function () { choose(c.dataset.filter, true); }); });
      try { var saved = localStorage.getItem("std:verdict-filter"); if (saved) choose(saved, false); } catch (e) {}
      board.querySelectorAll(".cat-toggle").forEach(function (t) {
        t.addEventListener("click", function () {
          var cat = t.closest(".cat"), open = !cat.classList.contains("open");
          cat.classList.toggle("open", open);
          t.setAttribute("aria-expanded", String(open));
          t.textContent = open ? "Less ▴" : t.dataset.more;
        });
      });
    });
  }

  // ---- Sticky section bar: marks the section in view (components/SectionNav.tsx) ----
  function sectionNav() {
    document.querySelectorAll("[data-secnav]").forEach(function (nav) {
      var links = [].slice.call(nav.querySelectorAll("a"));
      var els = links.map(function (a) { return document.getElementById(a.getAttribute("href").slice(1)); }).filter(Boolean);
      if (!els.length) return;
      function onScroll() {
        var current = els[0].id;
        els.forEach(function (e) { if (e.getBoundingClientRect().top - 120 <= 0) current = e.id; });
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = els[els.length - 1].id;
        links.forEach(function (a) {
          var on = a.getAttribute("href") === "#" + current;
          if (on) { a.className = "on"; a.setAttribute("aria-current", "location"); } else { a.removeAttribute("class"); a.removeAttribute("aria-current"); }
        });
      }
      onScroll();
      window.addEventListener("scroll", onScroll, { passive: true });
    });
  }

  // ---- "Copy summary" (components/CopySummary.tsx) ----
  function copyButtons() {
    document.querySelectorAll("button[data-copy]").forEach(function (b) {
      var label = b.querySelector("span"), timer = null;
      b.addEventListener("click", function () {
        var text = b.dataset.copy;
        var done = function (ok) {
          label.textContent = ok ? "✓ Copied" : "Couldn't copy";
          clearTimeout(timer);
          timer = setTimeout(function () { label.textContent = "Copy summary"; }, 2500);
        };
        var fallback = function () {
          var ta = el("textarea", { readonly: true, style: "position:fixed;opacity:0" });
          ta.value = text;
          document.body.append(ta);
          ta.select();
          var ok = false;
          try { ok = document.execCommand("copy"); } catch (e) {}
          ta.remove();
          done(ok);
        };
        if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
        else fallback();
      });
    });
  }

  function start() {
    themeSwitch();
    boards();
    sectionNav();
    copyButtons();
    reactions();
    runners();
    titleBar();
    charts();
    pickers();
    stars();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
