/* Ticker Arena client: game loop + MagicBlock/Solana devnet integration. */
(function () {
  "use strict";
  var E = window.TickerArena;
  var $ = function (id) { return document.getElementById(id); };
  var fmt = function (n) {
    return "$" + n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  };
  var fmtPx = function (n) { return n >= 100 ? n.toFixed(1) : n.toFixed(2); };

  var PROGRAM_ID = "CP1Pfe71wboM1BBwhx9YFb5PhmCz4zhZEGWRVf1QfbCZ";
  var VRF_PROGRAM = "Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz";
  var ORACLE_QUEUE = "Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh"; // DEFAULT_QUEUE (devnet)
  var BASE_RPC = "https://rpc.magicblock.app/devnet";
  $("programLink").href =
    "https://explorer.solana.com/address/" + PROGRAM_ID + "?cluster=devnet";

  /* ---------- game state ---------- */
  var state = E.createState();
  var openPrices = state.prices.slice();
  var selected = 0;
  var amount = 500;
  var playing = false;
  var ticksLeft = E.ROUND_SECONDS * 4;
  var timer = null;
  var shockCooldownUntil = 0;
  var bots = [];
  var equityHistory = [E.START_CASH];

  function newBots() {
    return [
      { name: "Momentum Mia", equity: E.START_CASH, drift: 0.00045, vol: 0.004 },
      { name: "Dip-Buyer Dan", equity: E.START_CASH, drift: 0.0002, vol: 0.003 },
      { name: "Random Rex", equity: E.START_CASH, drift: 0.0, vol: 0.006 },
    ];
  }
  bots = newBots();

  /* ---------- rendering ---------- */
  function renderAssets() {
    var html = "";
    E.ASSETS.forEach(function (a, i) {
      var chg = (state.prices[i] / openPrices[i] - 1) * 100;
      var pos = state.positions[i];
      html +=
        '<button class="asset' + (i === selected ? " sel" : "") + '" data-i="' + i + '">' +
        '<div class="sym" style="color:' + a.color + '">' + a.sym +
        (pos.qty > 0 ? ' <span class="muted">· ' + fmt(pos.qty * state.prices[i]) + "</span>" : "") +
        '</div><div class="px">$' + fmtPx(state.prices[i]) + '</div>' +
        '<div class="chg ' + (chg >= 0 ? "up" : "down") + '">' +
        (chg >= 0 ? "▲ " : "▼ ") + Math.abs(chg).toFixed(1) + "%</div></button>";
    });
    $("assets").innerHTML = html;
    Array.prototype.forEach.call($("assets").children, function (el) {
      el.addEventListener("click", function () {
        selected = Number(el.getAttribute("data-i"));
        renderAll();
      });
    });
    $("chartTitle").textContent = E.ASSETS[selected].sym + " · " + E.ASSETS[selected].name;
    $("tradeSym").textContent = E.ASSETS[selected].sym;
  }

  function drawChart() {
    var c = $("chart"), ctx = c.getContext("2d");
    var W = c.width, H = c.height, pad = 14;
    ctx.clearRect(0, 0, W, H);
    var hist = state.history[selected];
    if (hist.length < 2) return;
    var min = Math.min.apply(null, hist), max = Math.max.apply(null, hist);
    var span = Math.max(max - min, max * 0.01);
    min -= span * 0.15; max += span * 0.15;
    // open-price line
    var oy = H - pad - ((openPrices[selected] - min) / (max - min)) * (H - 2 * pad);
    ctx.strokeStyle = "#33406b"; ctx.setLineDash([5, 5]);
    ctx.beginPath(); ctx.moveTo(pad, oy); ctx.lineTo(W - pad, oy); ctx.stroke();
    ctx.setLineDash([]);
    // price line + fill
    var col = E.ASSETS[selected].color;
    ctx.beginPath();
    hist.forEach(function (p, i) {
      var x = pad + (i / 239) * (W - 2 * pad);
      var y = H - pad - ((p - min) / (max - min)) * (H - 2 * pad);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.strokeStyle = col; ctx.lineWidth = 2.4; ctx.stroke();
    ctx.lineTo(pad + ((hist.length - 1) / 239) * (W - 2 * pad), H - pad);
    ctx.lineTo(pad, H - pad); ctx.closePath();
    ctx.fillStyle = col + "22"; ctx.fill();
    // avg-cost marker
    var pos = state.positions[selected];
    if (pos.qty > 0 && pos.avg >= min && pos.avg <= max) {
      var ay = H - pad - ((pos.avg - min) / (max - min)) * (H - 2 * pad);
      ctx.strokeStyle = "#fbbf24"; ctx.setLineDash([2, 4]);
      ctx.beginPath(); ctx.moveTo(pad, ay); ctx.lineTo(W - pad, ay); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#fbbf24"; ctx.font = "12px system-ui";
      ctx.fillText("avg $" + fmtPx(pos.avg), pad + 4, ay - 5);
    }
    ctx.fillStyle = "#93a0c2"; ctx.font = "12px system-ui";
    ctx.fillText("$" + fmtPx(max), pad + 2, pad + 4);
    ctx.fillText("$" + fmtPx(min), pad + 2, H - 4);
  }

  function renderStats() {
    var eq = E.equity(state);
    $("equity").textContent = fmt(eq);
    $("cash").textContent = fmt(state.cash);
    var ret = (eq / E.START_CASH - 1) * 100;
    var r = $("ret");
    r.textContent = (ret >= 0 ? "+" : "") + ret.toFixed(1) + "%";
    r.className = ret >= 0 ? "up" : "down";
    $("trades").textContent = state.trades;
    var rows = bots.map(function (b) { return { name: b.name, equity: b.equity }; });
    rows.push({ name: "You", equity: eq });
    rows.sort(function (a, b) { return b.equity - a.equity; });
    $("bots").innerHTML = rows.map(function (r2) {
      return "<li" + (r2.name === "You" ? ' style="color:var(--accent);font-weight:800"' : "") +
        ">" + r2.name + " — " + fmt(r2.equity) + "</li>";
    }).join("");
    var posHtml = "";
    state.positions.forEach(function (p, i) {
      if (p.qty > 0) {
        var pnl = (state.prices[i] - p.avg) * p.qty;
        posHtml += "<li><strong>" + E.ASSETS[i].sym + "</strong> " + p.qty.toFixed(2) +
          " @ $" + fmtPx(p.avg) + ' · <span class="' + (pnl >= 0 ? "up" : "down") + '">' +
          (pnl >= 0 ? "+" : "−") + fmt(Math.abs(pnl)) + "</span></li>";
      }
    });
    $("positions").innerHTML = posHtml || '<li class="muted">Flat. No positions yet.</li>';
    var secs = Math.max(0, ticksLeft / 4);
    $("timer").textContent = secs.toFixed(1);
    $("timer").parentElement.className = "timer-wrap" + (secs <= 10 && playing ? " danger" : "");
  }

  function renderAll() { renderAssets(); drawChart(); renderStats(); }
  function news(msg) { $("news").textContent = msg; }

  /* ---------- round flow ---------- */
  var FLAVOR = [
    "Analysts are split. The arena is not.",
    "Volume spikes on the tape. Bots are circling.",
    "Someone just market-bought. Was it Rex?",
    "Momentum is a loan shark: generous, then sudden.",
    "Cash is a position too — but it never wins rounds.",
  ];

  function startRound() {
    state = E.createState();
    openPrices = state.prices.slice();
    bots = newBots();
    equityHistory = [E.START_CASH];
    ticksLeft = E.ROUND_SECONDS * 4;
    playing = true;
    $("resultModal").classList.add("hidden");
    $("startBtn").textContent = "↻ Restart round";
    news("Round live! 60 seconds, six tickers, three bots. Fire a VRF shock when you're positioned — or to wreck a bot's day.");
    clearInterval(timer);
    timer = setInterval(function () {
      E.tickMarket(state);
      bots.forEach(function (b) {
        b.equity *= 1 + b.drift + (Math.random() * 2 - 1) * b.vol;
      });
      equityHistory.push(E.equity(state));
      ticksLeft -= 1;
      if (state.tick % 48 === 0 && ticksLeft > 40) {
        news(FLAVOR[Math.floor(Math.random() * FLAVOR.length)]);
      }
      renderAll();
      if (ticksLeft <= 0) endRound();
    }, 250);
    renderAll();
  }

  function endRound() {
    playing = false;
    clearInterval(timer);
    var eq = E.equity(state);
    var g = E.grade(eq);
    var rank = 1 + bots.filter(function (b) { return b.equity > eq; }).length;
    $("grade").textContent = g;
    $("resultTitle").textContent =
      rank === 1 ? "🏆 You beat every bot" : "Round over — #" + rank + " of 4";
    $("resultText").textContent =
      "Final equity " + fmt(eq) + " (" + ((eq / E.START_CASH - 1) * 100).toFixed(1) +
      "%), " + state.trades + " trades, " + state.shocks.length + " VRF shock(s) fired.";
    $("settleStatus").textContent = wallet
      ? "Settle to record this score in your on-chain arena account."
      : "Connect a wallet (devnet) to settle this score on-chain.";
    saveScore(eq, g);
    $("resultModal").classList.remove("hidden");
    renderAll();
  }

  function saveScore(eq, g) {
    var key = "ticker-arena-scores";
    var scores = [];
    try { scores = JSON.parse(localStorage.getItem(key) || "[]"); } catch (e) {}
    scores.push({ equity: Math.round(eq), grade: g, at: new Date().toISOString() });
    scores.sort(function (a, b) { return b.equity - a.equity; });
    scores = scores.slice(0, 5);
    try { localStorage.setItem(key, JSON.stringify(scores)); } catch (e) {}
    renderLeaderboard(scores);
  }
  function renderLeaderboard(scores) {
    if (!scores) {
      try { scores = JSON.parse(localStorage.getItem("ticker-arena-scores") || "[]"); }
      catch (e) { scores = []; }
    }
    $("leaderboard").innerHTML = scores.length
      ? scores.map(function (s) {
          return "<li>" + fmt(s.equity) + " · grade " + s.grade + " · " +
            new Date(s.at).toLocaleDateString() + "</li>";
        }).join("")
      : '<li class="muted">Finish a round to set a score.</li>';
  }

  /* ---------- trading ---------- */
  $("amounts").addEventListener("click", function (ev) {
    var b = ev.target.closest("button");
    if (!b) return;
    Array.prototype.forEach.call($("amounts").children, function (el) {
      el.classList.toggle("sel", el === b);
    });
    amount = b.getAttribute("data-amt") === "max" ? "max" : Number(b.getAttribute("data-amt"));
  });
  function doTrade(side) {
    if (!playing) { news("Start a round first — the market is closed."); return; }
    var amt = amount === "max"
      ? (side === "buy" ? state.cash : state.positions[selected].qty * state.prices[selected])
      : amount;
    var fill = E.trade(state, selected, side, amt);
    if (!fill) {
      news(side === "buy" ? "Not enough cash for that size." : "Nothing to sell there.");
      return;
    }
    news((side === "buy" ? "Bought " : "Sold ") + fill.qty.toFixed(2) + " " +
      E.ASSETS[selected].sym + " @ $" + fmtPx(fill.price) + " (" + fmt(fill.cash) + ").");
    renderAll();
  }
  $("buyBtn").addEventListener("click", function () { doTrade("buy"); });
  $("sellBtn").addEventListener("click", function () { doTrade("sell"); });
  $("startBtn").addEventListener("click", startRound);
  $("againBtn").addEventListener("click", startRound);
  document.addEventListener("keydown", function (ev) {
    if (ev.key >= "1" && ev.key <= "6") { selected = Number(ev.key) - 1; renderAll(); }
    if (ev.key === "b" || ev.key === "B") doTrade("buy");
    if (ev.key === "s" || ev.key === "S") doTrade("sell");
  });

  /* ---------- VRF shock: demo + on-chain ---------- */
  function announceShock(shock, source) {
    var a = E.ASSETS[shock.asset];
    news("⚡ VRF shock (" + source + "): " + a.sym + " " +
      (shock.up ? "surges +" : "dumps −") + (shock.magnitudeBps / 100).toFixed(0) +
      "% on " + (shock.up ? "a surprise listing rumor" : "a whale exit") + "!");
  }
  $("shockBtn").addEventListener("click", function () {
    if (!playing) { news("Shocks only fire during a live round."); return; }
    var now = Date.now();
    if (now < shockCooldownUntil) {
      news("VRF oracle cooling down — " +
        Math.ceil((shockCooldownUntil - now) / 1000) + "s left.");
      return;
    }
    shockCooldownUntil = now + 10000;
    if (wallet && window.solanaWeb3) {
      fireOnChainShock();
    } else {
      var bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      var shock = E.shockFromBytes(bytes);
      E.applyShock(state, shock);
      announceShock(shock, "demo randomness");
      renderAll();
    }
  });

  /* ---------- wallet + on-chain (Solana devnet) ---------- */
  var wallet = null; // { provider, pubkey }
  function chainLog(msg) { $("chainLog").innerHTML = msg; }

  $("walletBtn").addEventListener("click", async function () {
    var provider = (window.phantom && window.phantom.solana) || window.solana;
    if (!provider || !provider.isPhantom) {
      chainLog("No Phantom wallet found in this browser. The game still plays in demo mode; " +
        "install Phantom and switch it to devnet to fire real VRF shocks.");
      return;
    }
    try {
      var resp = await provider.connect();
      wallet = { provider: provider, pubkey: resp.publicKey };
      var short = wallet.pubkey.toString().slice(0, 4) + "…" +
        wallet.pubkey.toString().slice(-4);
      $("walletBtn").textContent = "● " + short;
      $("shockMode").textContent =
        "On-chain mode: shocks are requested from MagicBlock VRF on Solana devnet (tiny devnet fee, play money only).";
      var bal = await rpc(BASE_RPC, "getBalance", [wallet.pubkey.toString()]);
      chainLog("Connected " + short + " · devnet balance " +
        (bal.value / 1e9).toFixed(3) + " SOL" +
        (bal.value === 0 ? " — airdrop devnet SOL from a faucet to fire on-chain shocks." : ""));
    } catch (err) {
      chainLog("Wallet connection cancelled.");
    }
  });

  function rpc(url, method, params) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: method, params: params }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j.error) throw new Error(j.error.message || "RPC error");
      return j.result;
    });
  }

  async function discriminator(name) {
    var buf = await crypto.subtle.digest("SHA-256",
      new TextEncoder().encode("global:" + name));
    return new Uint8Array(buf).slice(0, 8);
  }

  function arenaPda(w3, payer) {
    return w3.PublicKey.findProgramAddressSync(
      [new TextEncoder().encode("arena"), payer.toBuffer()],
      new w3.PublicKey(PROGRAM_ID))[0];
  }

  async function sendIx(ixs) {
    var w3 = window.solanaWeb3;
    var conn = new w3.Connection(BASE_RPC, "confirmed");
    var tx = new w3.Transaction();
    ixs.forEach(function (ix) { tx.add(ix); });
    tx.feePayer = wallet.pubkey;
    tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    var sent = await wallet.provider.signAndSendTransaction(tx);
    for (var i = 0; i < 60; i++) {
      var st = (await conn.getSignatureStatuses([sent.signature])).value[0];
      if (st && st.err) throw new Error(JSON.stringify(st.err));
      if (st && (st.confirmationStatus === "confirmed" ||
                 st.confirmationStatus === "finalized")) break;
      await new Promise(function (r) { setTimeout(r, 1000); });
    }
    return sent.signature;
  }

  async function ensureArenaIx(w3) {
    var arena = arenaPda(w3, wallet.pubkey);
    var info = await rpc(BASE_RPC, "getAccountInfo",
      [arena.toString(), { encoding: "base64" }]);
    if (info.value) return { arena: arena, ix: null };
    var data = await discriminator("initialize");
    return {
      arena: arena,
      ix: new w3.TransactionInstruction({
        programId: new w3.PublicKey(PROGRAM_ID),
        keys: [
          { pubkey: wallet.pubkey, isSigner: true, isWritable: true },
          { pubkey: arena, isSigner: false, isWritable: true },
          { pubkey: w3.SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: data,
      }),
    };
  }

  async function readArena(arena) {
    var info = await rpc(BASE_RPC, "getAccountInfo",
      [arena.toString(), { encoding: "base64" }]);
    if (!info.value) return null;
    var raw = atob(info.value.data[0]);
    var bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    var view = new DataView(bytes.buffer);
    return {
      bestScore: Number(view.getBigUint64(40, true)),
      rounds: view.getUint32(48, true),
      shockCount: view.getUint32(52, true),
      lastAsset: bytes[56],
      lastUp: bytes[57] !== 0,
      lastBps: view.getUint16(58, true),
    };
  }

  async function fireOnChainShock() {
    var w3 = window.solanaWeb3;
    try {
      news("Requesting verifiable randomness from MagicBlock VRF… approve in your wallet.");
      var setup = await ensureArenaIx(w3);
      var before = setup.ix ? null : await readArena(setup.arena);
      var identity = w3.PublicKey.findProgramAddressSync(
        [new TextEncoder().encode("identity")],
        new w3.PublicKey(PROGRAM_ID))[0];
      var seed = Math.floor(Math.random() * 256);
      var data = new Uint8Array(9);
      data.set(await discriminator("request_shock"), 0);
      data[8] = seed;
      var ix = new w3.TransactionInstruction({
        programId: new w3.PublicKey(PROGRAM_ID),
        keys: [
          { pubkey: wallet.pubkey, isSigner: true, isWritable: true },
          { pubkey: setup.arena, isSigner: false, isWritable: true },
          { pubkey: new w3.PublicKey(ORACLE_QUEUE), isSigner: false, isWritable: true },
          { pubkey: identity, isSigner: false, isWritable: false },
          { pubkey: new w3.PublicKey(VRF_PROGRAM), isSigner: false, isWritable: false },
          { pubkey: new w3.PublicKey("SysvarS1otHashes111111111111111111111111111"),
            isSigner: false, isWritable: false },
          { pubkey: w3.SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: data,
      });
      var sig = await sendIx(setup.ix ? [setup.ix, ix] : [ix]);
      chainLog('VRF request tx: <a target="_blank" rel="noopener" href="' +
        "https://explorer.solana.com/tx/" + sig + '?cluster=devnet">' +
        sig.slice(0, 12) + "…</a> — waiting for oracle callback…");
      var target = (before ? before.shockCount : 0) + 1;
      for (var i = 0; i < 40; i++) {
        await new Promise(function (r) { setTimeout(r, 750); });
        var arena = await readArena(setup.arena);
        if (arena && arena.shockCount >= target) {
          var shock = { asset: arena.lastAsset, up: arena.lastUp,
                        magnitudeBps: arena.lastBps };
          E.applyShock(state, shock);
          announceShock(shock, "MagicBlock VRF, on-chain");
          chainLog("VRF callback landed: shock #" + arena.shockCount + " recorded in arena account.");
          renderAll();
          return;
        }
      }
      news("VRF callback is taking a while — the shock will still be recorded on-chain; check the arena account.");
    } catch (err) {
      news("On-chain shock failed (" + (err.message || err) + "). Demo shock instead.");
      var bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      var shock2 = E.shockFromBytes(bytes);
      E.applyShock(state, shock2);
      announceShock(shock2, "demo fallback");
      renderAll();
    }
  }

  $("settleBtn").addEventListener("click", async function () {
    if (!wallet || !window.solanaWeb3) {
      $("settleStatus").textContent = "Connect Phantom (devnet) first, then settle.";
      return;
    }
    var w3 = window.solanaWeb3;
    try {
      $("settleStatus").textContent = "Settling… approve in your wallet.";
      var setup = await ensureArenaIx(w3);
      var data = new Uint8Array(16);
      data.set(await discriminator("settle_round"), 0);
      new DataView(data.buffer).setBigUint64(8, BigInt(Math.round(E.equity(state))), true);
      var ix = new w3.TransactionInstruction({
        programId: new w3.PublicKey(PROGRAM_ID),
        keys: [
          { pubkey: wallet.pubkey, isSigner: true, isWritable: false },
          { pubkey: setup.arena, isSigner: false, isWritable: true },
        ],
        data: data,
      });
      var sig = await sendIx(setup.ix ? [setup.ix, ix] : [ix]);
      var arena = await readArena(setup.arena);
      $("settleStatus").innerHTML =
        'Settled on devnet · best score ' + fmt(arena.bestScore) + " · " +
        arena.rounds + ' round(s) · <a target="_blank" rel="noopener" href="' +
        "https://explorer.solana.com/tx/" + sig + '?cluster=devnet">view tx</a>';
    } catch (err) {
      $("settleStatus").textContent = "Settle failed: " + (err.message || err);
    }
  });

  /* ---------- MagicBlock live probes ---------- */
  async function probe(label, url, method, params) {
    var t0 = performance.now();
    try {
      var result = await rpc(url, method, params);
      return { label: label, slot: result, ms: Math.round(performance.now() - t0), ok: true };
    } catch (err) {
      return { label: label, slot: "—", ms: Math.round(performance.now() - t0), ok: false };
    }
  }
  async function runProbes() {
    var rows = await Promise.all([
      probe("Solana base (MagicBlock RPC)", BASE_RPC, "getSlot", []),
      probe("Ephemeral Rollup · Asia", "https://devnet-as.magicblock.app/", "getSlot", []),
      probe("Ephemeral Rollup · US", "https://devnet-us.magicblock.app/", "getSlot", []),
    ]);
    $("probeBody").innerHTML = rows.map(function (r) {
      return "<tr><td>" + r.label + "</td><td>" + r.slot + "</td><td>" + r.ms +
        ' ms</td><td class="' + (r.ok ? "up" : "down") + '">' +
        (r.ok ? "● live" : "● unreachable") + "</td></tr>";
    }).join("");
    try {
      var status = await rpc("https://devnet-router.magicblock.app/",
        "getDelegationStatus", [ORACLE_QUEUE]);
      $("vrfStatus").textContent = "VRF oracle queue " + ORACLE_QUEUE.slice(0, 8) + "… · " +
        (status && status.isDelegated
          ? "delegated to Ephemeral Rollup at " + status.fqdn
          : "on base layer (queue ready for requests)");
    } catch (err) {
      $("vrfStatus").textContent =
        "VRF oracle queue status unavailable from this browser (router probe failed); " +
        "on-chain requests still route through the program.";
    }
  }

  /* ---------- boot ---------- */
  for (var i = 0; i < 40; i++) E.tickMarket(state);
  renderAll();
  renderLeaderboard();
  runProbes();
  setInterval(runProbes, 30000);
})();
