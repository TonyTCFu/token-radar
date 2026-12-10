/* Token Launch Radar v2 — real-data board (DefiLlama snapshot 2026-11-14, 342 rows). No network: data from data.js only.
   Creative angles: ripeness clock, peer-multiple pricing, farm-as-a-quest,
   radar quadrant scatter (TVL vs age, colour = 7d growth). */
(function () {
  var rows = window.BOARD || [];
  var peers = window.PEER_MULTIPLES || {};
  var fmt$ = function (n) { return "$" + Math.round(n).toLocaleString("en-US"); };
  var fmtPct = function (n) { return n == null ? "—" : (n >= 0 ? "+" : "") + n.toFixed(1) + "%"; };
  var $ = function (id) { return document.getElementById(id); };
  var state = { q: "", cat: "", chain: "", minTvl: 0, watchOnly: false, sort: "rank", dir: 1, quad: "all" };

  function cats() { var s = {}; rows.forEach(function (r) { s[r.category] = 1; }); return Object.keys(s).sort(); }
  function chains() { var s = {}; rows.forEach(function (r) { r.chains.forEach(function (c) { s[c] = 1; }); }); return Object.keys(s).sort(); }
  function fill(sel, vals) { vals.forEach(function (v) { var o = document.createElement("option"); o.value = v; o.textContent = v; sel.appendChild(o); }); }
  fill($("cat"), cats()); fill($("chain"), chains());

  function growthAdj(r) { return 1 + Math.max(-25, Math.min(50, r.change_7d)) / 100; }
  function ageAdj(r) { return 1 + 0.35 * (1 - Math.exp(-r.days_without_token / 365)); }
  function median(xs) { var s = xs.slice().sort(function (a, b) { return a - b; }); var m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  var medTvl = median(rows.map(function (r) { return r.tvl_usd; }));
  var medDays = median(rows.map(function (r) { return r.days_without_token; }));

  function quadrant(r) {
    var big = r.tvl_usd >= medTvl, old = r.days_without_token >= medDays;
    return big && old ? "lr" : big ? "by" : old ? "os" : "sy";
  }
  function quadLabel(q) { return { lr: "Launch-ready", by: "Big but young", os: "Old but small", sy: "Small & young" }[q]; }

  function filtered() {
    var out = rows.filter(function (r) {
      if (state.quad !== "all" && quadrant(r) !== state.quad) return false;
      if (state.watchOnly && !r.watchlist) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.indexOf(state.q) < 0) return false;
      return true;
    });
    var key = { rank: "rank", ripeness: "ripeness_score", implied: "implied_value_usd", tvl: "tvl_usd", chg: "change_7d", days: "days_without_token", crowd: "crowdedness_score", name: "name" }[state.sort] || "rank";
    out.sort(function (a, b) {
      var d = (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0);
      if (key === "name") return d * state.dir;
      return (state.sort === "rank" ? d : -d);
    });
    return out;
  }

  function crowdPill(r) {
    var cls = r.crowdedness_label === "Crowded" ? "crowded" : r.crowdedness_label === "Busy" ? "busy" : "";
    return "<span class='pill " + cls + "'>" + r.crowdedness_label + " " + r.crowdedness_score + "</span>";
  }

  function render() {
    var list = filtered();
    var tb = $("rows"); tb.innerHTML = "";
    list.forEach(function (r) {
      var tr = document.createElement("tr");
      var chgCls = r.change_7d >= 0 ? "pos" : "neg";
      tr.innerHTML =
        "<td class='num'>" + r.rank + "</td>" +
        "<td><b>" + r.name + "</b><br><span class='small'>" + r.category + " · " + r.chains.join(", ") + "</span></td>" +
        "<td><div class='meter'><i style='width:" + r.ripeness_score + "%'></i></div><span class='meter-label'>" + r.ripeness_score + " · " + r.ripeness_label + " · " + r.days_without_token + "d</span></td>" +
        "<td class='num'>" + fmt$(r.tvl_usd) + "</td>" +
        "<td class='num " + chgCls + "'>" + fmtPct(r.change_7d) + "</td>" +
        "<td class='num'><b>" + fmt$(r.implied_value_usd) + "</b><br><span class='small'>peer ×" + r.peer_multiple.toFixed(2) + "</span></td>" +
        "<td>" + crowdPill(r) + "<br><span class='small'>" + quadLabel(quadrant(r)) + "</span></td>" +
        "<td>" + (r.watchlist ? "<span class='pill watch'>Watchlist</span>" : "<span class='pill'>Below floor</span>") + "</td>";
      tr.style.cursor = "pointer";
      tr.addEventListener("click", function () { showDetail(r); });
      tb.appendChild(tr);
    });
    $("count").textContent = "Showing " + list.length + " of " + rows.length + " protocols. Quadrant: " +
      (state.quad === "all" ? "all" : quadLabel(state.quad)) + ". Click any row for its detail view and farm quest.";
    var w = rows.filter(function (r) { return r.watchlist; }).length;
    var lr = rows.filter(function (r) { return quadrant(r) === "lr"; }).length;
    $("stats").innerHTML = "<div><b>" + rows.length + "</b><span>Protocols</span></div>" +
      "<div><b>" + w + "</b><span>Watchlist</span></div>" +
      "<div><b>" + lr + "</b><span>Launch-ready</span></div>" +
      "<div><b>" + fmt$(rows[0].implied_value_usd) + "</b><span>Top implied</span></div>";
    renderScatter(list);
  }

  /* Radar scatter: x = days without token, y = log TVL, colour = 7d growth,
     bubble size = implied value. Quadrant split at median TVL / median days. */
  function renderScatter(list) {
    var svg = $("scatter"), W = 720, H = 420, padL = 58, padB = 34, padT = 26, padR = 14;
    /* Axes scale to the snapshot, not to fixed caps: the real snapshot's
       top rows (TVL up to $13.8B, up to 1845 days) sit outside the old
       1150-day / $900M bounds and would render off-chart. */
    var maxDays = Math.ceil(Math.max.apply(null, rows.map(function (r) { return r.days_without_token; })) / 100) * 100;
    var minTvl = 5000000, maxTvl = Math.ceil(Math.max.apply(null, rows.map(function (r) { return r.tvl_usd; })) / 1e9) * 1e9;
    var x = function (d) { return padL + (d / maxDays) * (W - padL - padR); };
    var y = function (t) { var l = (Math.log(t) - Math.log(minTvl)) / (Math.log(maxTvl) - Math.log(minTvl)); return H - padB - l * (H - padB - padT); };
    var col = function (c) { return c >= 10 ? "#22c55e" : c >= 0 ? "#2dd4a7" : c >= -10 ? "#fbbf24" : "#ef4444"; };
    var s = "";
    s += "<rect x='" + x(medDays) + "' y='" + padT + "' width='" + (W - padR - x(medDays)) + "' height='" + (y(medTvl) - padT) + "' fill='rgba(45,212,167,0.10)'/>";
    s += "<line x1='" + x(medDays) + "' y1='" + padT + "' x2='" + x(medDays) + "' y2='" + (H - padB) + "' stroke='#2b5a73' stroke-dasharray='4 4'/>";
    s += "<line x1='" + padL + "' y1='" + y(medTvl) + "' x2='" + (W - padR) + "' y2='" + y(medTvl) + "' stroke='#2b5a73' stroke-dasharray='4 4'/>";
    s += "<text x='" + (W - padR - 4) + "' y='" + (padT + 14) + "' fill='#2dd4a7' font-size='12' text-anchor='end' font-weight='700'>LAUNCH-READY</text>";
    s += "<text x='" + padL + "' y='" + (H - 10) + "' fill='#b9d2e0' font-size='11'>0 days with no recorded token</text>";
    s += "<text x='" + (W - padR) + "' y='" + (H - 10) + "' fill='#b9d2e0' font-size='11' text-anchor='end'>" + maxDays + " days →</text>";
    s += "<text x='10' y='" + (padT + 4) + "' fill='#b9d2e0' font-size='11'>$" + (maxTvl / 1e9) + "B TVL</text>";
    s += "<text x='10' y='" + (H - padB) + "' fill='#b9d2e0' font-size='11'>$5M</text>";
    var maxImp = rows[0].implied_value_usd;
    list.forEach(function (r) {
      var rad = 3 + 9 * Math.sqrt(r.implied_value_usd / maxImp);
      s += "<circle cx='" + x(r.days_without_token).toFixed(1) + "' cy='" + y(r.tvl_usd).toFixed(1) + "' r='" + rad.toFixed(1) +
        "' fill='" + col(r.change_7d) + "' fill-opacity='0.85' data-slug='" + r.slug + "'><title>#" + r.rank + " " + r.name + " — TVL " + fmt$(r.tvl_usd) + ", " + r.days_without_token + "d, 7d " + fmtPct(r.change_7d) + ", implied " + fmt$(r.implied_value_usd) + "</title></circle>";
    });
    svg.innerHTML = s;
    svg.querySelectorAll("circle").forEach(function (c) {
      c.style.cursor = "pointer";
      c.addEventListener("click", function () {
        var hit = rows.filter(function (r) { return r.slug === c.getAttribute("data-slug"); })[0];
        if (hit) showDetail(hit);
      });
    });
  }

  function showDetail(r) {
    $("detail").hidden = false;
    $("dName").textContent = "#" + r.rank + " — " + r.name;
    $("dMeta").textContent = r.category + " · " + r.chains.join(", ") + " · TVL " + fmt$(r.tvl_usd) +
      " · 7-day " + fmtPct(r.change_7d) + " · " + r.days_without_token + " days with no recorded token · " +
      (r.watchlist ? "Watchlist (TVL at or above $50M)" : "Below the $50M watchlist floor") + " · " + quadLabel(quadrant(r));
    $("dMeters").innerHTML =
      "<div><span class='small'>Ripeness clock</span><br><b>" + r.ripeness_score + " / 100 · " + r.ripeness_label + "</b><div class='meter'><i style='width:" + r.ripeness_score + "%'></i></div></div>" +
      "<div><span class='small'>Farm crowd</span><br><b>" + r.crowdedness_label + " · " + r.crowdedness_score + " / 100</b><br><span class='small'>High TVL + fast growth = more farmers already there.</span></div>" +
      "<div><span class='small'>Peer multiple</span><br><b>×" + r.peer_multiple.toFixed(2) + "</b><br><span class='small'>Median listed mcap/TVL in " + r.category + ".</span></div>";
    $("dWhy").textContent = "Why this rank: implied value " + fmt$(r.implied_value_usd) + " = TVL " + fmt$(r.tvl_usd) +
      " × peer multiple " + r.peer_multiple.toFixed(2) + " × growth factor " + growthAdj(r).toFixed(3) +
      " × age factor " + ageAdj(r).toFixed(3) + ". The peer multiple comes from listed protocols in the same category in this snapshot — no hardcoded name list.";
    $("dPeers").innerHTML = "Priced against these listed peers in " + r.category + ": " +
      r.peer_comps.map(function (p) { return "<b>" + p.name + "</b> (TVL " + fmt$(p.tvl_usd) + ", mcap " + fmt$(p.mcap_usd) + ", ×" + p.multiple.toFixed(2) + ")"; }).join(" · ") +
      ". Category median ×" + r.peer_multiple.toFixed(2) + " (all category medians: " +
      Object.keys(peers).map(function (k) { return k + " ×" + peers[k].toFixed(2); }).join(", ") + ").";
    var capital = r.tvl_usd >= 50000000 ? 600 : 300;
    $("dQuest").textContent = "Quest budget: about $" + capital + " capital ($" + (capital - 100) + " in, $100 top-up in week 2) + about $10–30 total gas, about 40 minutes of active work spread over 30 days. Reward at the end: a complete 30-day activity log plus whatever the position itself earned.";
    var ol = $("dSteps"); ol.innerHTML = "";
    r.farm_steps.forEach(function (s) { var li = document.createElement("li"); li.textContent = s; ol.appendChild(li); });
    $("detail").scrollIntoView({ behavior: "smooth", block: "start" });
    try { var u = new URL(window.location.href); u.searchParams.set("slug", r.slug); window.history.replaceState(null, "", u.toString()); } catch (e) {}
  }

  $("q").addEventListener("input", function (e) { state.q = e.target.value.trim().toLowerCase(); render(); });
  $("cat").addEventListener("change", function (e) { state.cat = e.target.value; render(); });
  $("chain").addEventListener("change", function (e) { state.chain = e.target.value; render(); });
  $("minTvl").addEventListener("change", function (e) { state.minTvl = +e.target.value; render(); });
  $("watchOnly").addEventListener("change", function (e) { state.watchOnly = e.target.checked; render(); });
  $("sort").addEventListener("change", function (e) { state.sort = e.target.value; render(); });
  $("closeDetail").addEventListener("click", function () { $("detail").hidden = true; });
  $("quads").querySelectorAll("button").forEach(function (b) {
    b.addEventListener("click", function () {
      state.quad = b.getAttribute("data-q");
      $("quads").querySelectorAll("button").forEach(function (x) { x.classList.toggle("on", x === b); });
      render();
    });
  });
  document.querySelectorAll("th[data-k]").forEach(function (th) {
    th.addEventListener("click", function () {
      var k = th.getAttribute("data-k");
      if (state.sort === k && k !== "rank") { state.dir = -state.dir; } else { state.sort = k; state.dir = 1; }
      $("sort").value = state.sort; render();
    });
  });

  // Deep links: ?slug=... opens a detail, ?cat=... / ?watchlist=1 / ?quad=lr pre-filters.
  var params = new URLSearchParams(window.location.search);
  if (params.get("cat")) { state.cat = params.get("cat"); $("cat").value = state.cat; }
  if (params.get("chain")) { state.chain = params.get("chain"); $("chain").value = state.chain; }
  if (params.get("watchlist") === "1") { state.watchOnly = true; $("watchOnly").checked = true; }
  if (params.get("quad")) {
    state.quad = params.get("quad");
    $("quads").querySelectorAll("button").forEach(function (x) { x.classList.toggle("on", x.getAttribute("data-q") === state.quad); });
  }
  render();
  if (params.get("slug")) {
    var hit = rows.filter(function (r) { return r.slug === params.get("slug"); })[0];
    if (hit) showDetail(hit);
  }
})();
