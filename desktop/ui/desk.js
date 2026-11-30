// Steam Trend Desk: the script for every page the desktop app draws (desktop/src/web). It does what the
// site's React components did before 4.0: the desktop title bar and its update panel, the theme switch,
// the charts (drawn at the container's width, with hover), the pickers, follow stars, research buttons,
// 👍/👎, the category board, the section bar, Copy summary, the report's New report button, Check my
// idea's form and list, and Launch plan's form, charts and plan board. All text from data is set with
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

  // ---- The report's "New report" button (components/UpdateButton.tsx) ----
  function reportRunner() {
    var box = document.querySelector("[data-report-run]");
    if (!box) return;
    var cfg;
    try { cfg = JSON.parse(box.dataset.reportRun); } catch (e) { return; }
    var row = box.querySelector(".update-row"), btn = box.querySelector(".update-btn"), note = box.querySelector(".update-note");
    var st = { state: cfg.running ? "running" : "idle", startedAt: cfg.startedAt, origin: cfg.origin };
    var message = null, timers = [], idleTimer = null, cancel = box.querySelector(".cancel-btn");
    function clear() { timers.forEach(clearInterval); timers = []; }
    function idleText() {
      return message || (cfg.claudeOk ? "Researches a fresh report with Claude Code on your Claude subscription (3–8 minutes)." : "Claude Code needs to be signed in first (see the note below).");
    }
    function draw() {
      var running = st.state === "running";
      btn.disabled = running || !cfg.claudeOk;
      btn.setAttribute("aria-busy", String(running));
      btn.textContent = "";
      if (running) {
        var started = st.startedAt ? new Date(st.startedAt).getTime() : Date.now();
        var s = Math.max(0, Math.floor((Date.now() - started) / 1000));
        btn.append(el("span", { class: "spinner", "aria-hidden": "true" }), " Researching… " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"));
        var step = cfg.steps[Math.min(cfg.steps.length - 1, Math.floor(s / 60))];
        note.textContent = (st.origin === "scheduled" ? "Daily research started automatically. " : "") + step + ". Runs take about 3–8 minutes; you can close this window.";
        if (!cancel) {
          cancel = el("button", { type: "button", class: "cancel-btn", title: "Stop this research now. Usage already spent isn't refunded." }, ["Cancel"]);
          row.append(cancel);
          wireCancel();
        }
      } else {
        btn.append(el("span", { "aria-hidden": "true" }, ["+"]), " New report");
        note.textContent = idleText();
        if (cancel) { cancel.remove(); cancel = null; }
      }
    }
    function poll() {
      fetch("/api/research/status", { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (next) {
        st = next;
        if (next.state !== "running") {
          clear();
          if (next.state === "failed") message = "Research failed: " + (next.error || "unknown error");
          else if (next.cancelled) message = "Research cancelled. The report wasn't changed.";
          else if (next.lastReportId && next.lastReportId !== cfg.latestId) {
            message = "New report ready.";
            location.href = "/";
          }
          draw();
          watchIdle();
        }
      }, function () {});
    }
    function running() {
      if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
      clear();
      draw();
      timers.push(setInterval(draw, 1000));
      timers.push(setInterval(poll, 5000));
    }
    // Notice a run that started without this button: the 6 AM task, or the app's own schedule.
    function watchIdle() {
      if (idleTimer) return;
      idleTimer = setInterval(function () {
        fetch("/api/research/status?light=1", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; }).then(function (next) {
          if (next && next.state === "running") { st = Object.assign({}, st, next); running(); }
        });
      }, 15000);
    }
    function wireCancel() {
      if (!cancel) return;
      cancel.addEventListener("click", function () {
        cancel.disabled = true;
        cancel.textContent = "Stopping…";
        fetch("/api/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ job: "report" }) })
          .then(function (r) { if (!r.ok) throw new Error(); poll(); })
          .catch(function () { if (cancel) { cancel.disabled = false; cancel.textContent = "Couldn't cancel, try again"; } });
      });
    }
    btn.addEventListener("click", function () {
      message = null;
      var passcode;
      if (cfg.passcode) { passcode = window.prompt("Passcode to start a new report:") || undefined; if (!passcode) return; }
      fetch("/api/research", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: passcode }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
        .then(function (res) {
          if (!res.ok) { message = res.j.error || "Couldn't start (" + res.status + ")"; draw(); return; }
          st = res.j.status || { state: "running", startedAt: new Date().toISOString() };
          if (st.state === "running") running(); else draw();
        }, function () { message = "Couldn't start. Try again."; draw(); });
    });
    wireCancel();
    if (st.state === "running") running(); else watchIdle();
  }

  // ---- The report picker (components/HistoryPicker.tsx) and the version line's "Check for updates" ----
  function history() {
    document.querySelectorAll("select[data-history]").forEach(function (s) {
      s.addEventListener("change", function () { location.href = s.value === s.dataset.history ? "/" : "/?run=" + encodeURIComponent(s.value); });
    });
    if (!window.desk) return;
    document.querySelectorAll("[data-check-updates]").forEach(function (p) {
      var b = el("button", { type: "button", class: "link-btn" }, ["Check for updates"]);
      b.addEventListener("click", function () { window.dispatchEvent(new Event(OPEN_EVENT)); });
      p.append(" · ", b);
    });
  }

  // ---- A research button's running state: spinner + timer, Cancel, polling (IdeaForm, LaunchForm) ----
  function pendingRun(btn, verb, job, note, noteText, pollUrl, every, done) {
    var started = Date.now(), cancel = btn.parentNode.querySelector(".cancel-btn");
    btn.disabled = true;
    function show() {
      var s = Math.floor((Date.now() - started) / 1000);
      btn.textContent = "";
      btn.append(el("span", { class: "spinner", "aria-hidden": "true" }), " " + verb + "… " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"));
    }
    show();
    note.textContent = noteText;
    if (!cancel) {
      cancel = el("button", { type: "button", class: "cancel-btn", title: "Stop this research now. Usage already spent isn't refunded." }, ["Cancel"]);
      btn.after(cancel);
    }
    cancel.addEventListener("click", function () {
      cancel.disabled = true;
      cancel.textContent = "Stopping…";
      fetch("/api/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ job: job }) })
        .then(function (r) { if (!r.ok) throw new Error(); }).catch(function () { cancel.disabled = false; cancel.textContent = "Couldn't cancel, try again"; });
    });
    var tick = setInterval(show, 1000);
    var poll = setInterval(function () {
      fetch(pollUrl, { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (x) {
        if (!x || x.state === "running") return;
        clearInterval(tick); clearInterval(poll);
        done(x);
      }, function () {});
    }, every);
  }

  // ---- Check my idea: the form (components/IdeaForm.tsx) ----
  function ideaForm() {
    var form = document.querySelector("form[data-idea-form]");
    if (!form) return;
    var cfg;
    try { cfg = JSON.parse(form.dataset.ideaForm); } catch (e) { return; }
    var KEY = "std:idea-draft";
    var fields = form.querySelectorAll("[data-field]");
    var btn = form.querySelector(".update-btn"), note = form.querySelector(".update-note");
    function values() { var v = {}; fields.forEach(function (f) { v[f.dataset.field] = f.value; }); return v; }
    // Keep an unsent draft across reloads (an "edit and check again" link wins over the draft).
    if (!cfg.prefill && !cfg.running) {
      try {
        var saved = JSON.parse(localStorage.getItem(KEY) || "null");
        if (saved) fields.forEach(function (f) { if (typeof saved[f.dataset.field] === "string") f.value = saved[f.dataset.field]; });
      } catch (e) {}
    }
    fields.forEach(function (f) { f.addEventListener("input", function () { try { localStorage.setItem(KEY, JSON.stringify(values())); } catch (e) {} }); });
    function pending(id) {
      fields.forEach(function (f) { f.disabled = true; });
      pendingRun(btn, "Checking", "idea", note, cfg.disabled || "You can leave this page; you'll get a notification when it's ready.", "/api/idea?id=" + encodeURIComponent(id), 4000, function (x) {
        if (x.state === "failed") note.textContent = x.error || "The check failed.";
        location.href = "/idea?id=" + encodeURIComponent(id);
      });
    }
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      note.textContent = "";
      var passcode;
      if (cfg.passcode) { passcode = window.prompt("Passcode to run an idea check:") || undefined; if (!passcode) return; }
      var v = values(), name = v.name;
      delete v.name;
      fetch("/api/idea", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: v, name: name, passcode: passcode }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
        .then(function (res) {
          if (!res.ok || !res.j.id) { note.textContent = res.j.error || "Couldn't start (" + res.status + ")"; return; }
          try { localStorage.removeItem(KEY); } catch (e) {}
          pending(res.j.id);
        }, function () { note.textContent = "Couldn't start. Try again."; });
    });
    if (cfg.running) pending(cfg.running);
  }

  // ---- Check my idea: renaming a check (components/IdeaName.tsx) ----
  function ideaNames() {
    document.querySelectorAll("[data-idea-name]").forEach(function (box) {
      var cfg;
      try { cfg = JSON.parse(box.dataset.ideaName); } catch (e) { return; }
      box.querySelector(".link-btn").addEventListener("click", function () {
        var input = el("input", { maxlength: "80", placeholder: "e.g. Haunted repair shop", "aria-label": "Name for this idea" });
        input.value = cfg.name;
        var save = el("button", { type: "submit", class: "chip" }, ["Save"]);
        var cancel = el("button", { type: "button", class: "link-btn" }, ["Cancel"]);
        var form = el("form", { class: "idea-name editing" }, [input, save, cancel]);
        function close() { form.replaceWith(box); }
        cancel.addEventListener("click", close);
        input.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });
        form.addEventListener("submit", function (e) {
          e.preventDefault();
          save.disabled = true; save.textContent = "Saving…";
          fetch("/api/idea", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: cfg.id, name: input.value }) })
            .then(function (r) { if (!r.ok) throw new Error(); location.reload(); })
            .catch(function () {
              save.disabled = false; save.textContent = "Save";
              var err = form.querySelector(".idea-name-err") || form.appendChild(el("span", { class: "idea-name-err" }));
              err.textContent = "Couldn't save the name.";
            });
        });
        box.replaceWith(form);
        input.focus();
      });
    });
  }

  // ---- Check my idea: past checks (components/IdeaHistory.tsx) ----
  function ideaHistory() {
    var box = document.querySelector("[data-ih]");
    if (!box) return;
    var MAX = 4, picked = [], filter = "all", query = "";
    var items = Array.prototype.map.call(box.querySelectorAll("li[data-ih-item]"), function (li) {
      return { li: li, d: JSON.parse(li.dataset.ihItem), check: li.querySelector(".ih-check") };
    });
    var list = box.querySelector(".idea-history"), cmp = box.querySelector(".ih-compare");
    var search = box.querySelector(".ih-search"), empty = null;
    function draw() {
      var full = picked.length >= MAX, shown = 0;
      items.forEach(function (it) {
        var on = picked.indexOf(it.d.id) >= 0;
        var vis = (filter === "all" || it.d.verdict === filter) && (!query || it.d.title.indexOf(query) >= 0);
        if (vis) { list.append(it.li); shown++; } else it.li.remove();
        it.check.checked = on;
        it.check.disabled = !it.d.can || (full && !on);
        it.check.title = !it.d.can ? "Only finished checks can be compared" : full && !on ? "Up to " + MAX + " at a time" : "Add to comparison";
        it.li.classList.toggle("picked", on);
        if (!it.li.className) it.li.removeAttribute("class");
      });
      if (empty) { empty.remove(); empty = null; }
      if (!shown) { empty = el("li", { class: "muted" }, ["No checks match."]); list.append(empty); }
      cmp.textContent = "";
      if (picked.length) {
        var clear = el("button", { type: "button", class: "link-btn" }, ["Clear"]);
        clear.addEventListener("click", function () { picked = []; draw(); });
        cmp.append(clear);
      }
      if (picked.length >= 2) cmp.append(el("a", { class: "update-btn", href: "/idea/compare?ids=" + picked.map(encodeURIComponent).join(",") }, ["Compare " + picked.length + " ideas →"]));
      else cmp.append(el("span", { class: "muted small-note" }, [picked.length === 1 ? "Tick one more to compare" : "Tick 2–" + MAX + " finished checks to compare them"]));
      box.querySelectorAll("[data-ih-filter]").forEach(function (b) {
        var on = b.dataset.ihFilter === filter;
        b.className = (b.dataset.ihFilter === "all" ? "chip" : "chip v-" + b.dataset.ihFilter) + (on ? " on" : "");
      });
    }
    items.forEach(function (it) {
      it.check.addEventListener("change", function () {
        var i = picked.indexOf(it.d.id);
        if (i >= 0) picked.splice(i, 1); else if (picked.length < MAX) picked.push(it.d.id);
        draw();
      });
    });
    box.querySelectorAll("[data-ih-filter]").forEach(function (b) { b.addEventListener("click", function () { filter = b.dataset.ihFilter; draw(); }); });
    if (search) search.addEventListener("input", function () { query = search.value.trim().toLowerCase(); draw(); });
    draw();
  }


  // ---- Launch plan (app/launch): charts (components/LaunchCharts.tsx) and the plan board (PlanBoard.tsx) ----
  var STREAMS = { "steam-page": "Steam page & assets", "demo-events": "Demo, Next Fest & events", community: "Community & social", creators: "Creators & press", launch: "Launch", build: "Game & build" };
  var STREAM_ORDER = Object.keys(STREAMS);
  var DAYMS = 86400000;
  function tUtc(d) { return Date.parse(d); }
  function fmtDay(d, year) {
    var o = { month: "short", day: "numeric", timeZone: "UTC" };
    if (year) o.year = "numeric";
    return new Date(tUtc(d)).toLocaleDateString("en-US", o);
  }
  function todayStr() { return new Date().toLocaleDateString("en-CA"); }

  function lpTip(wrap, x, w, kids) {
    var old = wrap.querySelector(".tc-tip");
    if (old) old.remove();
    if (x == null) return;
    var side = x < w * 0.25 ? "l" : x > w * 0.75 ? "r" : "c";
    var tipEl = el("div", { class: "tc-tip tc-tip-" + side, style: "left:" + (x / w) * 100 + "%", role: "status" }, kids);
    var key = wrap.querySelector(".lp-key");
    wrap.insertBefore(tipEl, key);
  }
  function monthTicks(start, end, w) {
    var out = [], d = new Date(start);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + 1);
    while (d.getTime() <= end) { out.push(d.getTime()); d.setUTCMonth(d.getUTCMonth() + 1); }
    var room = Math.max(1, Math.floor(w / 70));
    var every = Math.ceil(out.length / room);
    return out.filter(function (_, i) { return i % every === 0; });
  }
  function phaseTip(p) { return [el("b", {}, [p.name]), el("div", { class: "tc-tip-row" }, [fmtDay(p.start) + " – " + fmtDay(p.end, true)]), el("div", { class: "lp-tip-text" }, [p.goal])]; }
  function eventTip(e) {
    return [el("b", {}, [e.name]), el("div", { class: "tc-tip-row" }, [fmtDay(e.date) + (e.endDate ? " – " + fmtDay(e.endDate, true) : "")]), e.deadline ? el("div", { class: "tc-tip-row" }, ["Submit by " + fmtDay(e.deadline, true)]) : null, el("div", { class: "lp-tip-text" }, [e.fit])];
  }
  function planTimeline(wrap, data) {
    var r = data.r, W = Math.max(280, Math.round(wrap.getBoundingClientRect().width)) || 900;
    var t0 = Math.min.apply(null, [tUtc(data.start)].concat(r.phases.map(function (p) { return tUtc(p.start); })));
    var t1 = Math.max.apply(null, [tUtc(data.end)].concat(r.phases.map(function (p) { return tUtc(p.end); }), r.events.map(function (e) { return tUtc(e.endDate || e.date); })));
    var PL = 8, PR = 8, ROW = 26, top = 6;
    var evY = top + r.phases.length * ROW + 10;
    var H = evY + (r.events.length ? 34 : 6) + 22;
    var x = function (ms) { return PL + ((ms - t0) / Math.max(DAYMS, t1 - t0)) * (W - PL - PR); };
    var now = tUtc(todayStr()), narrow = W < 560;
    var kids = [];
    monthTicks(t0, t1, W).forEach(function (m) {
      var md = new Date(m), o = { month: "short", timeZone: "UTC" };
      if (md.getUTCMonth() === 0) o.year = "2-digit";
      kids.push(sv("g", {}, [sv("line", { x1: x(m), x2: x(m), y1: top, y2: H - 18, class: "tc-grid" }), sv("text", { x: x(m), y: H - 4, class: "tc-axis", "text-anchor": "middle" }, [md.toLocaleDateString("en-US", o)])]));
    });
    function hoverable(g, cx, body) {
      g.addEventListener("mouseenter", function () { lpTip(wrap, cx, W, body()); });
      g.addEventListener("focus", function () { lpTip(wrap, cx, W, body()); });
      g.addEventListener("blur", function () { lpTip(wrap, null); });
    }
    r.phases.forEach(function (p, i) {
      var x0 = x(tUtc(p.start)), x1 = Math.max(x0 + 6, x(tUtc(p.end) + DAYMS)), y = top + i * ROW;
      var textW = p.name.length * 6.4 + 14, fits = x1 - x0 > textW, outLeft = x1 + textW > W - PR;
      var attrs = { x: fits ? x0 + 8 : outLeft ? x0 - 6 : x1 + 6, y: y + ROW / 2 - 2, class: fits ? "lp-phase-label in" : "lp-phase-label", "dominant-baseline": "middle", "text-anchor": !fits && outLeft ? "end" : "start" };
      var g = sv("g", { class: "lp-phase", tabindex: "0" }, [sv("rect", { x: x0, y: y, width: x1 - x0, height: ROW - 6, rx: 3, class: "lp-phase-bar" }), sv("text", attrs, [p.name])]);
      hoverable(g, (x0 + x1) / 2, function () { return phaseTip(p); });
      kids.push(g);
    });
    r.events.forEach(function (e) {
      var ex = x(tUtc(e.date)), ex1 = e.endDate ? x(tUtc(e.endDate) + DAYMS) : ex, dx = e.deadline ? x(tUtc(e.deadline)) : null;
      var parts = [];
      if (dx !== null) parts.push(sv("line", { x1: dx, x2: ex, y1: evY + 8, y2: evY + 8, class: "lp-deadline-link" }), sv("circle", { cx: dx, cy: evY + 8, r: 3.5, class: "lp-deadline" }));
      if (ex1 - ex > 4) parts.push(sv("rect", { x: ex, y: evY + 3, width: ex1 - ex, height: 10, rx: 2, class: "lp-event-span" }));
      parts.push(sv("path", { d: "M" + ex + " " + (evY + 1) + " l7 7 l-7 7 l-7 -7 z", class: "lp-event-mark" }));
      if (!narrow) parts.push(sv("text", { x: ex, y: evY + 28, class: "tc-axis", "text-anchor": ex > W - 80 ? "end" : ex < 80 ? "start" : "middle" }, [e.name.length > 22 ? e.name.slice(0, 21) + "…" : e.name]));
      var g = sv("g", { class: "lp-event", tabindex: "0" }, parts);
      hoverable(g, ex, function () { return eventTip(e); });
      kids.push(g);
    });
    if (now >= t0 && now <= t1) kids.push(sv("g", {}, [sv("line", { x1: x(now), x2: x(now), y1: 0, y2: H - 18, class: "lp-today" }), sv("text", { x: x(now) + 4, y: H - 22, class: "lp-today-label" }, ["Today"])]));
    var label = "Plan timeline: " + r.phases.map(function (p) { return p.name + ", " + fmtDay(p.start) + " to " + fmtDay(p.end); }).join("; ");
    var svg = sv("svg", { viewBox: "0 0 " + W + " " + H, class: "tc-svg", role: "img", "aria-label": label }, kids);
    var key = [el("span", {}, [el("i", { class: "lp-key-phase" }), " Phase"])];
    if (r.events.length) key.push(el("span", {}, [el("i", { class: "lp-key-event" }), " Event"]));
    if (r.events.some(function (e) { return e.deadline; })) key.push(el("span", {}, [el("i", { class: "lp-key-deadline" }), " Submission deadline"]));
    wrap.textContent = "";
    wrap.append(svg, el("p", { class: "lp-key" }, key));
    wrap.onmouseleave = function () { lpTip(wrap, null); };
  }
  function fmtN(n) { return n >= 10000 ? Math.round(n / 1000) + "k" : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(n); }
  function wishlistChart(wrap, data) {
    var points = data.points;
    if (points.length < 1) return;
    var W = Math.max(280, Math.round(wrap.getBoundingClientRect().width)) || 600;
    var H = 190, PL = 40, PR = 14, PT = 12, PB = 24;
    var t0 = tUtc(points[0].date), t1 = Math.max(t0 + DAYMS, tUtc(points[points.length - 1].date));
    var max = Math.max.apply(null, [1].concat(points.map(function (p) { return p.target; }), [data.current == null ? 0 : data.current]));
    var mag = Math.pow(10, Math.floor(Math.log10(max))), niceMax = Math.ceil(max / mag) * mag;
    var x = function (ms) { return PL + ((ms - t0) / (t1 - t0)) * (W - PL - PR); };
    var y = function (n) { return PT + (H - PT - PB) * (1 - n / niceMax); };
    var d = "";
    points.forEach(function (p, i) { var px = x(tUtc(p.date)), py = y(p.target); d += i === 0 ? "M" + px + " " + py : " H" + px + " V" + py; });
    var hover = null;
    function draw() {
      var kids = [];
      [0, niceMax / 2, niceMax].forEach(function (g) {
        kids.push(sv("g", {}, [sv("line", { x1: PL, x2: W - PR, y1: y(g), y2: y(g), class: "tc-grid" }), sv("text", { x: PL - 6, y: y(g) + 4, class: "tc-axis", "text-anchor": "end" }, [fmtN(g)])]));
      });
      kids.push(sv("path", { d: d + " V" + y(0) + " H" + x(t0) + " Z", class: "lp-wl-area" }), sv("path", { d: d, class: "lp-wl-line" }));
      points.forEach(function (p, i) {
        var hit = sv("rect", { x: x(tUtc(p.date)) - 14, y: PT, width: 28, height: H - PT - PB, class: "tc-hit", tabindex: "0", "aria-label": fmtN(p.target) + " wishlists by " + fmtDay(p.date) + ": " + p.basis });
        hit.addEventListener("mouseenter", function () { set(i); });
        hit.addEventListener("focus", function () { set(i); });
        hit.addEventListener("blur", function () { set(null); });
        kids.push(sv("g", {}, [sv("circle", { cx: x(tUtc(p.date)), cy: y(p.target), r: hover === i ? 6 : 4.5, class: p.kind === "data" ? "lp-wl-dot" : "lp-wl-dot open" }), hit]));
      });
      if (points.length <= 6 || W > 700) points.forEach(function (p, i) {
        kids.push(sv("text", { x: x(tUtc(p.date)), y: y(p.target) - 9, class: "lp-wl-label", "text-anchor": i === 0 ? "start" : i === points.length - 1 ? "end" : "middle" }, [fmtN(p.target)]));
      });
      kids.push(sv("text", { x: PL, y: H - 6, class: "tc-axis" }, [fmtDay(points[0].date)]), sv("text", { x: W - PR, y: H - 6, class: "tc-axis", "text-anchor": "end" }, [fmtDay(points[points.length - 1].date, true)]));
      var label = "Wishlist goals: " + points.map(function (p) { return fmtN(p.target) + " by " + fmtDay(p.date); }).join(", ");
      var key = el("p", { class: "lp-key" }, [el("span", {}, [el("i", { class: "lp-key-dot" }), " From a source"]), el("span", {}, [el("i", { class: "lp-key-dot open" }), " Plan's judgement"])]);
      var kidsOut = [sv("svg", { viewBox: "0 0 " + W + " " + H, class: "tc-svg", role: "img", "aria-label": label }, kids)];
      if (hover !== null) {
        var p = points[hover];
        kidsOut.push(el("div", { class: "tc-tip tc-tip-" + (x(tUtc(p.date)) < W * 0.25 ? "l" : x(tUtc(p.date)) > W * 0.75 ? "r" : "c"), style: "left:" + (x(tUtc(p.date)) / W) * 100 + "%", role: "status" }, [
          el("b", {}, [p.target.toLocaleString("en-US") + " by " + fmtDay(p.date, true)]),
          el("div", { class: "tc-tip-row" }, [p.kind === "data" ? "From a source" : "Plan's judgement"]),
          el("div", { class: "lp-tip-text" }, [p.basis]),
        ]));
      }
      kidsOut.push(key);
      wrap.textContent = "";
      kidsOut.forEach(function (k) { wrap.append(k); });
    }
    function set(i) { if (hover === i) return; hover = i; draw(); }
    wrap.onmouseleave = function () { set(null); };
    draw();
  }

  function bucketLabel(date, g) {
    if (g === "overview") return new Date(tUtc(date)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    if (g === "weekly") return "Week of " + fmtDay(date, true);
    return new Date(tUtc(date)).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
  }
  function bucketOf(date, g) {
    if (g === "daily") return date;
    var d = new Date(tUtc(date));
    if (g === "overview") return date.slice(0, 7) + "-01";
    var dow = (d.getUTCDay() + 6) % 7;
    return new Date(d.getTime() - dow * DAYMS).toISOString().slice(0, 10);
  }
  function planBoard(holder, cfg) {
    var result = cfg.result, g = cfg.granularity, items = result.schedule;
    var done = new Set(cfg.done), stream = "all", hideDone = false, saveError = false;
    var today = todayStr(), thisBucket = bucketOf(today, g);
    var groupMap = new Map();
    items.forEach(function (it) { var k = bucketOf(it.date, g); if (!groupMap.has(k)) groupMap.set(k, []); groupMap.get(k).push(it); });
    var groups = Array.from(groupMap.entries()).sort(function (a, b) { return a[0].localeCompare(b[0]); });
    function sectionOf(k) { return g === "daily" ? bucketOf(k, "weekly") : g === "weekly" ? k.slice(0, 7) + "-01" : "all"; }
    var nowSection = sectionOf(thisBucket);
    var open = (function () {
      var keys = Array.from(new Set(groups.map(function (x) { return sectionOf(x[0]); })));
      var i = Math.max(0, keys.findIndex(function (k) { return k >= nowSection; }));
      return new Set(keys.slice(i, i + 2));
    })();
    var nextBucket = (groups.find(function (x) { return x[0] >= thisBucket; }) || [])[0];
    function sectionLabel(k) { return g === "daily" ? "Week of " + fmtDay(k, true) : new Date(tUtc(k)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }); }
    function pct(a, b) { return (b ? (a / b) * 100 : 0) + "%"; }
    function square(it) { var on = done.has(it.id); return el("i", { class: on ? "lp-sq done st-" + it.stream : "lp-sq st-" + it.stream, title: it.title + " (" + STREAMS[it.stream] + ")" + (on ? " · done" : "") }); }
    function cite(n) { var src = result.sources[n] || {}; return el("a", { href: src.url, target: "_blank", rel: "noreferrer", class: "cite", title: src.title }, [String(n + 1)]); }
    var nodes = [];
    function toggle(id, on) {
      if (on) done.add(id); else done.delete(id);
      render();
      fetch("/api/launch", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: cfg.planId, itemId: id, done: on }) })
        .then(function (r) { return r.ok; }, function () { return false; })
        .then(function (ok) { if (saveError !== !ok) { saveError = !ok; render(); } });
    }
    function jump(k) {
      open.add(sectionOf(k));
      render();
      setTimeout(function () { var t = document.getElementById("g-" + k); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); }, 30);
    }
    function checkbox(id, idAttr) {
      var c = el("input", { type: "checkbox", id: idAttr, checked: done.has(id) });
      c.addEventListener("change", function () { toggle(id, c.checked); });
      return c;
    }
    function render() {
      var focusId = document.activeElement && nodes.some(function (n) { return n.contains(document.activeElement); }) ? document.activeElement.id : null;
      var doneCount = items.filter(function (i) { return done.has(i.id); }).length;
      var hours = items.reduce(function (a, i) { return a + (i.hours || 0); }, 0);
      // Progress
      var head = el("div", { class: "lp-head" }, [el("h2", {}, ["Progress"]), saveError ? el("span", { class: "lp-save-err" }, ["Couldn't save the last tick. Check the app is running and try again."]) : null]);
      var total = el("div", { class: "lp-progress-total" }, [
        el("span", { class: "tile-value num" }, [doneCount + " of " + items.length]),
        el("span", { class: "tile-sub" }, ["steps done" + (hours ? " · about " + Math.round(hours) + " hours planned" : "")]),
        el("div", { class: "lp-bar", role: "img", "aria-label": doneCount + " of " + items.length + " steps done" }, [el("span", { style: "width:" + pct(doneCount, items.length) })]),
      ]);
      var prog = [total];
      if (result.phases.length) prog.push(el("ul", { class: "lp-phase-progress" }, result.phases.map(function (p) {
        var mine = items.filter(function (i) { return i.phaseId === p.id; });
        var d = mine.filter(function (i) { return done.has(i.id); }).length;
        var active = today >= p.start && today <= p.end;
        return el("li", { class: active ? "now" : null }, [
          el("span", { class: "lp-pp-name" }, [p.name, active ? el("em", {}, [" · now"]) : null]),
          el("span", { class: "num lp-pp-count" }, [d + "/" + mine.length]),
          el("div", { class: "lp-bar small" }, [el("span", { style: "width:" + pct(d, mine.length) })]),
        ]);
      })));
      var progress = el("section", { class: "panel", id: "progress" }, [head, el("div", { class: "lp-progress" }, prog)]);
      // At a glance
      var glanceHead = el("div", { class: "lp-head" }, [el("h2", {}, ["The plan at a glance"])]);
      if (nextBucket) {
        var jb = el("button", { type: "button", class: "link-btn" }, ["Jump to " + (g === "daily" ? "today" : g === "weekly" ? "this week" : "this month")]);
        jb.addEventListener("click", function () { jump(nextBucket); });
        glanceHead.append(jb);
      }
      var glanceKids = [glanceHead, el("p", { class: "muted small" }, ["Each square is one step, coloured by workstream; filled when done. Click " + (g === "daily" ? "a day" : "a column") + " to jump to it."])];
      if (g === "daily") {
        if (groups.length) {
          var byDay = new Map(groups), first = tUtc(groups[0][0]), last = tUtc(groups[groups.length - 1][0]);
          var startMs = first - ((new Date(first).getUTCDay() + 6) % 7) * DAYMS, days = [];
          for (var ms = startMs; ms <= last || days.length % 7; ms += DAYMS) days.push(new Date(ms).toISOString().slice(0, 10));
          var cal = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(function (d) { return el("span", { class: "lp-cal-dow" }, [d]); });
          days.forEach(function (d) {
            var list = byDay.get(d) || [], dn = new Date(tUtc(d)).getUTCDate();
            if (list.length) {
              var all = list.every(function (i) { return done.has(i.id); });
              var b = el("button", { type: "button", class: "lp-cal-day" + (d === today ? " today" : "") + (all ? " all-done" : "") + (d < today ? " past" : ""), title: fmtDay(d) + ": " + list.map(function (i) { return i.title; }).join("; ") }, [
                el("span", { class: "lp-cal-n" }, [dn === 1 || d === days[0] ? fmtDay(d) : String(dn)]),
                el("span", { class: "lp-sqs" }, list.map(square)),
              ]);
              b.addEventListener("click", function () { jump(d); });
              cal.push(b);
            } else cal.push(el("span", { class: "lp-cal-day empty" + (d === today ? " today" : "") }, [el("span", { class: "lp-cal-n" }, [dn === 1 ? fmtDay(d) : String(dn)])]));
          });
          glanceKids.push(el("div", { class: "lp-cal-wrap" }, [el("div", { class: "lp-cal", role: "grid", "aria-label": "Plan calendar" }, cal)]));
        }
      } else {
        glanceKids.push(el("div", { class: "lp-cols-wrap" }, [el("div", { class: "lp-cols" }, groups.map(function (grp) {
          var k = grp[0], list = grp[1];
          var b = el("button", { type: "button", class: "lp-col" + (k === thisBucket ? " now" : "") + (k < thisBucket ? " past" : ""), title: (g === "weekly" ? "Week of " + fmtDay(k) : bucketLabel(k, g)) + ": " + list.length + " step" + (list.length === 1 ? "" : "s") }, [
            el("span", { class: "lp-col-stack" }, list.slice().reverse().map(square)),
            el("span", { class: "lp-col-label" }, [g === "weekly" ? fmtDay(k) : new Date(tUtc(k)).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })]),
          ]);
          b.addEventListener("click", function () { jump(k); });
          return b;
        }))]));
      }
      var keyKids = STREAM_ORDER.filter(function (s2) { return items.some(function (i) { return i.stream === s2; }); }).map(function (s2) { return el("span", { class: "st-" + s2 }, [el("i", { class: "lp-sq done" }), " " + STREAMS[s2]]); });
      keyKids.push(el("span", {}, [el("i", { class: "lp-sq" }), " Not done yet"]));
      glanceKids.push(el("p", { class: "lp-key" }, keyKids));
      var glanceSec = el("section", { class: "panel", id: "glance" }, glanceKids);
      // Schedule
      var hide = el("input", { type: "checkbox", id: "lp-hide-done", checked: hideDone });
      hide.addEventListener("change", function () { hideDone = hide.checked; render(); });
      var chips = [el("button", { type: "button", class: stream === "all" ? "chip on" : "chip" }, ["All ", el("span", {}, [String(items.length)])])];
      chips[0].addEventListener("click", function () { stream = "all"; render(); });
      STREAM_ORDER.filter(function (s2) { return items.some(function (i) { return i.stream === s2; }); }).forEach(function (s2) {
        var b = el("button", { type: "button", class: stream === s2 ? "chip on st-" + s2 : "chip st-" + s2 }, [el("i", { class: "lp-dot", "aria-hidden": "true" }), " " + STREAMS[s2] + " ", el("span", {}, [String(items.filter(function (i) { return i.stream === s2; }).length)])]);
        b.addEventListener("click", function () { stream = s2; render(); });
        chips.push(b);
      });
      var shown = groups.map(function (grp) { return [grp[0], grp[1].filter(function (i) { return (stream === "all" || i.stream === stream) && !(hideDone && done.has(i.id)); })]; }).filter(function (x) { return x[1].length; });
      var sectionMap = new Map();
      shown.forEach(function (x) { var k = sectionOf(x[0]); if (!sectionMap.has(k)) sectionMap.set(k, []); sectionMap.get(k).push(x); });
      var schedKids = [el("div", { class: "lp-head" }, [el("h2", {}, ["Schedule"]), el("label", { class: "lp-hide" }, [hide, " Hide done"])]), el("nav", { class: "chips", "aria-label": "Filter by workstream" }, chips)];
      if (shown.length) {
        var secs = Array.from(sectionMap.entries()).map(function (entry) {
          var sk = entry[0], secGroups = entry[1];
          var secItems = [].concat.apply([], secGroups.map(function (x) { return x[1]; }));
          var secDone = secItems.filter(function (i) { return done.has(i.id); }).length;
          var body = el("div", { class: "lp-groups" }, secGroups.map(function (x) {
            var k = x[0], list = x[1];
            return el("div", { class: k === thisBucket ? "lp-group-day now" : k < thisBucket ? "lp-group-day past" : "lp-group-day", id: "g-" + k }, [
              el("h3", {}, [bucketLabel(k, g), k === thisBucket ? el("em", {}, [g === "daily" ? " · today" : g === "weekly" ? " · this week" : " · this month"]) : null]),
              el("ul", { class: "lp-steps" }, list.map(function (i) {
                var meta = [el("span", { class: "lp-stream" }, [el("i", { class: "lp-dot", "aria-hidden": "true" }), " " + STREAMS[i.stream]])];
                if (g !== "daily" && i.date !== k) meta.push(el("span", {}, [fmtDay(i.date)]));
                if (i.hours) meta.push(el("span", {}, ["~" + i.hours + " h"]));
                (i.sources || []).forEach(function (n) { meta.push(cite(n)); });
                return el("li", { class: done.has(i.id) ? "done st-" + i.stream : "st-" + i.stream }, [
                  checkbox(i.id, "step-" + i.id),
                  el("div", { class: "lp-step-body" }, [el("label", { for: "step-" + i.id, class: "lp-step-title" }, [i.title]), el("p", { class: "lp-step-meta" }, meta), i.detail ? el("p", { class: "lp-step-detail" }, [i.detail]) : null]),
                ]);
              })),
            ]);
          }));
          if (sk === "all") return el("div", {}, [body]);
          var det = el("details", { class: sk === nowSection ? "lp-section now" : "lp-section", open: open.has(sk) }, [
            el("summary", {}, [el("b", {}, [sectionLabel(sk)]), sk === nowSection ? el("em", {}, [g === "daily" ? " · this week" : " · this month"]) : null, el("span", { class: "muted num" }, [secDone + "/" + secItems.length + " done"]), el("span", { class: "lp-bar small", "aria-hidden": "true" }, [el("span", { style: "width:" + pct(secDone, secItems.length) })])]),
            body,
          ]);
          det.addEventListener("toggle", function () { if (det.open) open.add(sk); else open.delete(sk); });
          return det;
        });
        schedKids.push(el("div", { class: "lp-sections" }, secs));
      } else schedKids.push(el("p", { class: "muted" }, ["Nothing left in this view. " + (hideDone ? 'Untick "Hide done" to see finished steps.' : "")]));
      var sched = el("section", { class: "panel", id: "schedule" }, schedKids);
      var out = [progress, glanceSec, sched];
      if (result.checklists.length) out.push(el("section", { class: "panel", id: "checklists" }, [el("h2", {}, ["Checklists"]), el("div", { class: "lp-checklists" }, result.checklists.map(function (c) {
        var d = c.items.filter(function (i) { return done.has(i.id); }).length;
        return el("div", { class: "lp-checklist" }, [
          el("h3", {}, [c.title + " ", el("span", { class: "num muted" }, [d + "/" + c.items.length])]),
          el("ul", {}, c.items.map(function (i) {
            return el("li", { class: done.has(i.id) ? "done" : null }, [checkbox(i.id, "chk-" + i.id), el("label", { for: "chk-" + i.id }, [i.text, i.why ? el("span", { class: "muted" }, [" " + i.why]) : null])]);
          })),
        ]);
      }))]));
      // Swap the board in place, keeping the page's scroll position (each section replaces its old copy,
      // so the browser's scroll anchoring has nothing to shift).
      var y = window.scrollY;
      if (!nodes.length) holder.replaceWith.apply(holder, out);
      else {
        out.forEach(function (n, i) { if (nodes[i]) nodes[i].replaceWith(n); else out[i - 1].after(n); });
        nodes.slice(out.length).forEach(function (n) { n.remove(); });
      }
      nodes = out;
      if (window.scrollY !== y) window.scrollTo(0, y);
      // Keyboard focus stays on the box that was ticked.
      var f = focusId && document.getElementById(focusId);
      if (f) f.focus({ preventScroll: true });
    }
    render();
  }
  function launchPlan() {
    document.querySelectorAll("[data-lp-chart]").forEach(function (wrap) {
      var data;
      try { data = JSON.parse(wrap.dataset.lpData); } catch (e) { return; }
      var draw = function () { if (wrap.dataset.lpChart === "timeline") planTimeline(wrap, data); else wishlistChart(wrap, data); };
      draw();
      var lastW = wrap.getBoundingClientRect().width;
      if (window.ResizeObserver) new ResizeObserver(function () { var w = wrap.getBoundingClientRect().width; if (Math.round(w) !== Math.round(lastW)) { lastW = w; draw(); } }).observe(wrap);
    });
    var holder = document.querySelector("[data-plan-board]");
    if (holder) { try { planBoard(holder, JSON.parse(holder.dataset.planBoard)); } catch (e) {} }
  }

  // ---- Launch plan: the form (components/LaunchForm.tsx) ----
  function launchForm() {
    var form = document.querySelector("form[data-lp-form]");
    if (!form) return;
    var cfg;
    try { cfg = JSON.parse(form.dataset.lpForm); } catch (e) { return; }
    var KEY = "std:launch-draft";
    function $(id) { return form.querySelector("#" + id); }
    var nameEl = $("lp-name"), ideaSel = $("lp-idea"), spanSel = $("lp-span"), startEl = $("lp-start"), ends = form.querySelector(".lp-ends");
    var btn = form.querySelector(".update-btn"), note = form.querySelector(".update-note");
    var ideaId = ideaSel ? ideaSel.value : "";
    var DEFAULT_SPAN = { overview: 365, weekly: 84, daily: 56 };
    function gran() { var r = form.querySelector("input[name=granularity]:checked"); return r ? r.id.slice(5) : "weekly"; }
    function values() {
      var v = { ideaId: ideaId };
      form.querySelectorAll("[data-field]").forEach(function (f) { if (f.dataset.field !== "name" && f.dataset.field !== "ideaId") v[f.dataset.field] = f.value; });
      v.granularity = gran();
      v.spanDays = Number(spanSel.value);
      v.start = startEl.value;
      v.focus = Array.prototype.filter.call(form.querySelectorAll(".lp-focus input"), function (c) { return c.checked; }).map(function (c) { return c.id.slice(5); });
      return v;
    }
    function save() { try { localStorage.setItem(KEY, JSON.stringify(values())); } catch (e) {} }
    function endDay() {
      var t = Date.parse(startEl.value || todayStr());
      ends.textContent = "Runs to " + (isNaN(t) ? "" : new Date(t + Number(spanSel.value) * DAYMS).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })) + ".";
    }
    function spanOptions(g, days) {
      spanSel.textContent = "";
      cfg.spans[g].forEach(function (o) { spanSel.append(el("option", { value: String(o[0]) }, [o[1]])); });
      spanSel.value = String(days);
    }
    function marks() {
      form.querySelectorAll(".lp-opt").forEach(function (l) { l.className = l.querySelector("input").checked ? "lp-opt on" : "lp-opt"; });
      form.querySelectorAll(".lp-focus label").forEach(function (l) { l.className = l.querySelector("input").checked ? "chip on" : "chip"; });
    }
    function apply(v) {
      form.querySelectorAll("[data-field]").forEach(function (f) { if (f.dataset.field !== "name" && typeof v[f.dataset.field] === "string") f.value = v[f.dataset.field]; });
      if (typeof v.ideaId === "string") { ideaId = v.ideaId; if (ideaSel) ideaSel.value = v.ideaId; }
      var g = cfg.spans[v.granularity] ? v.granularity : gran();
      var radio = $("lp-g-" + g);
      if (radio) radio.checked = true;
      spanOptions(g, typeof v.spanDays === "number" ? v.spanDays : Number(spanSel.value));
      if (typeof v.start === "string") startEl.value = v.start;
      if (Array.isArray(v.focus)) form.querySelectorAll(".lp-focus input").forEach(function (c) { c.checked = v.focus.indexOf(c.id.slice(5)) >= 0; });
      marks();
      endDay();
    }
    // Keep an unsent draft across reloads (a refresh or idea link wins over the draft).
    if (!cfg.prefill && !cfg.running) {
      try {
        var saved = JSON.parse(localStorage.getItem(KEY) || "null");
        if (saved) { saved.start = todayStr(); apply(saved); }
      } catch (e) {}
    }
    if (ideaSel) ideaSel.addEventListener("change", function () {
      var idea = cfg.ideas.find(function (i) { return i.id === ideaSel.value; });
      ideaId = ideaSel.value;
      if (idea) {
        ["pitch", "genre", "team", "price"].forEach(function (k) { if (idea[k] != null) form.querySelector("[data-field=" + k + "]").value = idea[k]; });
        if (!nameEl.value) nameEl.value = idea.title;
      }
    });
    form.querySelectorAll("input[name=granularity]").forEach(function (r) {
      r.addEventListener("change", function () {
        var g = gran(), cur = Number(spanSel.value);
        var fits = cfg.spans[g].some(function (o) { return o[0] === cur; });
        spanOptions(g, fits ? cur : DEFAULT_SPAN[g]);
        marks(); endDay(); save();
      });
    });
    ["lp-wl", "lp-hours"].forEach(function (id) { var f = $(id); f.addEventListener("input", function () { f.value = f.value.replace(/[^\d]/g, ""); }); });
    form.querySelectorAll(".lp-focus input").forEach(function (c) { c.addEventListener("change", marks); });
    spanSel.addEventListener("change", endDay);
    startEl.addEventListener("change", endDay);
    form.addEventListener("input", function (e) { if (e.target !== nameEl) save(); });
    form.addEventListener("change", function (e) { if (e.target !== nameEl) save(); });
    function pending(id) {
      form.querySelectorAll("fieldset").forEach(function (f) { f.disabled = true; });
      pendingRun(btn, "Planning", "plan", note, cfg.disabled || "You can leave this page; you'll get a notification when it's ready.", "/api/launch?id=" + encodeURIComponent(id), 5000, function (x) {
        if (x.state === "failed") note.textContent = x.error || "The plan failed.";
        location.href = "/launch?id=" + encodeURIComponent(id);
      });
    }
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      note.textContent = "";
      var passcode;
      if (cfg.passcode) { passcode = window.prompt("Passcode to make a launch plan:") || undefined; if (!passcode) return; }
      var v = values();
      if (!v.ideaId) delete v.ideaId;
      fetch("/api/launch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: v, name: nameEl.value, previousId: cfg.from || undefined, passcode: passcode }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
        .then(function (res) {
          if (!res.ok || !res.j.id) { note.textContent = res.j.error || "Couldn't start (" + res.status + ")"; return; }
          try { localStorage.removeItem(KEY); } catch (e) {}
          pending(res.j.id);
        }, function () { note.textContent = "Couldn't start. Try again."; });
    });
    if (cfg.running) pending(cfg.running);
  }

  function start() {
    themeSwitch();
    launchPlan();
    launchForm();
    ideaForm();
    ideaNames();
    ideaHistory();
    reportRunner();
    history();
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
