(function () {
  const {
    RATING_TIERS,
    parseSheetData,
    parseGvizTable,
    computeSchulze,
    findWidestPath,
    computeFairness
  } = window.SchulzeEngine;

  // DOM elements
  const sheetUrlInput = document.getElementById("sheet-url");
  const loadBtn = document.getElementById("load-btn");
  const csvInput = document.getElementById("csv-input");
  const parseCsvBtn = document.getElementById("parse-csv-btn");
  const vetoSelect = document.getElementById("veto-mode");
  const topNSlider = document.getElementById("top-n-slider");
  const topNValue = document.getElementById("top-n-value");
  const statusBanner = document.getElementById("status-banner");
  const resultsRoot = document.getElementById("results-root");
  const copyLinkBtn = document.getElementById("copy-link-btn");
  const printBtn = document.getElementById("print-btn");

  const statsGrid = document.getElementById("stats-grid");
  const rankedTbody = document.getElementById("ranked-tbody");
  const vetoedSection = document.getElementById("vetoed-section");
  const vetoedNote = document.getElementById("vetoed-note");
  const vetoedTbody = document.getElementById("vetoed-tbody");
  const fairnessNote = document.getElementById("fairness-note");
  const fairnessGrid = document.getElementById("fairness-grid");
  const compareASelect = document.getElementById("compare-a");
  const compareBSelect = document.getElementById("compare-b");
  const matchupInspector = document.getElementById("matchup-inspector");
  const matrixTable = document.getElementById("matrix-table");

  let currentParsed = null;
  let currentResult = null;
  let currentSheetParams = null; // { sheetId, gid }
  let selectedCell = null;

  function showStatus(msg, type = "info") {
    statusBanner.textContent = msg;
    statusBanner.className = `status-banner ${type}`;
    statusBanner.classList.remove("hidden");
  }

  function hideStatus() {
    statusBanner.classList.add("hidden");
  }

  function extractSheetParams(raw) {
    const trimmed = raw.trim();
    // Allow either a full Google Sheets URL or a bare Sheet ID
    const idMatch = trimmed.match(/\/d\/([a-zA-Z0-9-_]+)/);
    const sheetId = idMatch ? idMatch[1] : /^[a-zA-Z0-9-_]{20,}$/.test(trimmed) ? trimmed : null;
    if (!sheetId) return null;
    const gidMatch = trimmed.match(/gid=([0-9]+)/);
    return { sheetId, gid: gidMatch ? gidMatch[1] : "0" };
  }

  /**
   * Fetches a public Google Sheet via Google's Visualization JSONP endpoint.
   * Using a <script> callback avoids browser CORS restrictions (works on file:// and GitHub Pages).
   */
  function fetchGvizJsonp(sheetId, gid) {
    return new Promise((resolve, reject) => {
      const cbName = `__bandVoteGviz_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      const script = document.createElement("script");
      let finished = false;

      const cleanup = () => {
        delete window[cbName];
        if (script.parentNode) script.parentNode.removeChild(script);
      };

      const timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        cleanup();
        reject(new Error("Timed out waiting for Google Sheets. Make sure the sheet is shared as 'Anyone with the link can view'."));
      }, 10000);

      window[cbName] = (response) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        cleanup();
        if (!response || response.status === "error") {
          const msg = response?.errors?.[0]?.detailed_message || "Google Sheets returned an error.";
          reject(new Error(msg));
        } else {
          resolve(response.table);
        }
      };

      script.onerror = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error("Could not load sheet. Make sure it's shared as 'Anyone with the link can view'."));
      };

      script.src = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?gid=${encodeURIComponent(gid)}&tqx=responseHandler:${cbName}`;
      document.head.appendChild(script);
    });
  }

  async function loadFromGoogleSheet(urlOrId) {
    const params = extractSheetParams(urlOrId);
    if (!params) {
      showStatus("That doesn't look like a valid Google Sheets URL or Sheet ID.", "error");
      return;
    }

    showStatus("Fetching responses from Google Sheets...", "info");
    try {
      const table = await fetchGvizJsonp(params.sheetId, params.gid);
      currentSheetParams = params;
      ingestParsed(parseGvizTable(table));
    } catch (err) {
      showStatus(`${err.message} (You can also export as CSV and paste it below.)`, "error");
    }
  }

  function ingestParsed(parsed) {
    currentParsed = parsed;
    if (parsed.voters.length === 0) {
      resultsRoot.classList.add("hidden");
      printBtn.disabled = true;
      copyLinkBtn.disabled = !currentSheetParams;
      showStatus(
        `No votes yet! (${parsed.songs.length} songs ready — once the first bandmate submits their ballot, refresh this page to see live rankings.)`,
        "info"
      );
      return;
    }

    const maxSongs = Math.max(1, currentParsed.songs.length);
    topNSlider.max = String(maxSongs);
    if (Number(topNSlider.value) > maxSongs) {
      topNSlider.value = String(Math.min(5, maxSongs));
    }
    topNValue.textContent = topNSlider.value;
    renderAll();
    resultsRoot.classList.remove("hidden");
    printBtn.disabled = false;
    copyLinkBtn.disabled = !currentSheetParams;
    hideStatus();
  }

  function ingestCSV(csvText) {
    try {
      ingestParsed(parseSheetData(csvText));
    } catch (err) {
      showStatus(`Parsing error: ${err.message}`, "error");
    }
  }

  function renderAll() {
    if (!currentParsed) return;
    selectedCell = null;
    currentResult = computeSchulze(currentParsed, { vetoMode: vetoSelect.value });
    const topN = Number(topNSlider.value);

    renderStats(currentResult, topN);
    renderRankedTable(currentResult, topN);
    renderVetoedTable(currentResult);
    renderFairness(currentResult, topN);
    renderMatrix(currentResult);
  }

  function renderStats(res, topN) {
    const winner = res.ranked[0] ? res.ranked[0].primary : "—";
    const totalVetoes = res.ranked.concat(res.vetoed).reduce((acc, s) => acc + s.vetoCount, 0);

    statsGrid.innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Voters</div>
        <div class="stat-value">${res.voters.length}</div>
        <div class="stat-sub">${escapeHtml(res.voters.join(", "))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Active Songs</div>
        <div class="stat-value">${res.ranked.length}</div>
        <div class="stat-sub">Top ${Math.min(topN, res.ranked.length)} highlighted</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Top Pick (#1)</div>
        <div class="stat-value" style="font-size:1.1rem">${escapeHtml(winner)}</div>
        <div class="stat-sub">${res.ranked[0] ? `${res.ranked[0].schulzeWins} Schulze wins` : ""}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Vetoes Cast</div>
        <div class="stat-value">${totalVetoes}</div>
        <div class="stat-sub">${res.vetoed.length} song${res.vetoed.length === 1 ? "" : "s"} removed</div>
      </div>
    `;
  }

  function buildDistBar(song, voters) {
    const { counts, votersByTier } = song;
    const total = Object.entries(counts)
      .filter(([k]) => k !== "missing")
      .reduce((acc, [, v]) => acc + v, 0);
    if (total === 0) return '<div class="dist-bar"></div>';

    const segs = RATING_TIERS.map((tier) => {
      const c = counts[tier.key] || 0;
      if (c === 0) return "";
      const pct = (c / total) * 100;
      const whoList = (votersByTier && votersByTier[tier.key] ? votersByTier[tier.key] : [])
        .map((vIdx) => voters[vIdx])
        .join(", ");
      const tipHeader = `${tier.label} (${c})`;
      return `<div class="dist-seg tier-${tier.key}" style="width:${pct.toFixed(1)}%" data-tip-title="${escapeHtml(tipHeader)}" data-tip-body="${escapeHtml(whoList)}">${c}</div>`;
    }).join("");

    return `<div class="dist-bar">${segs}</div>`;
  }

  function renderRankedTable(res, topN) {
    const rowsHtml = [];
    const cutoff = Math.min(topN, res.ranked.length);

    res.ranked.forEach((song, idx) => {
      if (idx === cutoff && cutoff < res.ranked.length) {
        rowsHtml.push(`
          <tr class="cutoff-row">
            <td colspan="5">▲ Top ${cutoff} Cutoff ▲</td>
          </tr>
        `);
      }

      const belowClass = idx >= cutoff ? "below-cutoff" : "";
      let flagBadge = "";
      if (song.flagged) {
        const who = song.vetoedBy.length ? ` (${escapeHtml(song.vetoedBy.join(", "))})` : "";
        flagBadge = `<span class="badge badge-warn">⚠️ 1 Veto${who}</span>`;
      }

      rowsHtml.push(`
        <tr class="${belowClass}">
          <td class="col-rank">${song.rank}</td>
          <td>
            <div class="song-title">${escapeHtml(song.primary)}${flagBadge}</div>
            ${song.secondary ? `<div class="song-artist">${escapeHtml(song.secondary)}</div>` : ""}
          </td>
          <td class="col-dist">${buildDistBar(song, res.voters)}</td>
          <td class="col-num">${song.schulzeWins}</td>
          <td class="col-num">${song.avg.toFixed(2)}</td>
        </tr>
      `);
    });

    rankedTbody.innerHTML = rowsHtml.join("");
  }

  function renderVetoedTable(res) {
    if (res.vetoed.length === 0) {
      vetoedSection.classList.add("hidden");
      return;
    }

    vetoedSection.classList.remove("hidden");
    vetoedNote.textContent =
      res.vetoMode === "strict"
        ? "Removed under Strict rule (1+ veto)"
        : "Removed under Soft rule (2+ vetoes)";

    vetoedTbody.innerHTML = res.vetoed
      .map((song) => {
        const vetoDetail = `${song.vetoCount} (${escapeHtml(song.vetoedBy.join(", "))})`;
        return `
          <tr>
            <td>
              <div class="song-title">${escapeHtml(song.primary)}</div>
              ${song.secondary ? `<div class="song-artist">${escapeHtml(song.secondary)}</div>` : ""}
            </td>
            <td class="col-dist">${buildDistBar(song, res.voters)}</td>
            <td class="col-veto-info">${vetoDetail}</td>
          </tr>
        `;
      })
      .join("");
  }

  function renderFairness(res, topN) {
    const cutoff = Math.min(topN, res.ranked.length);
    fairnessNote.textContent = `How many of each voter's personal top-rated picks made the Top ${cutoff}`;
    const items = computeFairness(res, topN);

    fairnessGrid.innerHTML = items
      .map((item) => {
        const pct = item.totalTopTier > 0 ? Math.min(100, (item.inTopN / Math.min(item.totalTopTier, cutoff)) * 100) : 0;
        return `
          <div class="fairness-card">
            <div class="fairness-name">${escapeHtml(item.name)}</div>
            <div class="fairness-metric">
              <strong>${item.inTopN}</strong> of ${item.totalTopTier} ${item.tierLabel} picks in Top ${cutoff}
            </div>
            <div class="fairness-metric">
              Avg rating of Top ${cutoff}: <strong>${item.avgInTopN.toFixed(1)} / 6</strong>
            </div>
            <div class="fairness-bar-bg">
              <div class="fairness-bar-fill" style="width:${pct.toFixed(0)}%"></div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderMatrix(res) {
    const songs = res.ranked;
    const n = songs.length;
    const maxMargin = Math.max(1, ...res.d.flat().map((v) => Math.max(0, v)));

    // Populate mobile-friendly 2-song comparator dropdowns
    const optsHtml = songs
      .map((s, idx) => `<option value="${idx}">#${idx + 1} ${escapeHtml(s.primary)}</option>`)
      .join("");
    compareASelect.innerHTML = optsHtml;
    compareBSelect.innerHTML = optsHtml;
    if (n >= 2) {
      compareASelect.value = "0";
      compareBSelect.value = "1";
    }

    let html = '<thead><tr><th class="corner-label">Row ↓ vs. Col →</th>';
    for (let j = 0; j < n; j++) {
      html += `<th class="col-label" title="${escapeHtml(songs[j].full)}">${j + 1}. ${escapeHtml(songs[j].primary)}</th>`;
    }
    html += "</tr></thead><tbody>";

    for (let i = 0; i < n; i++) {
      html += `<tr><th class="row-label" title="${escapeHtml(songs[i].full)}">${i + 1}. ${escapeHtml(songs[i].primary)}</th>`;
      for (let j = 0; j < n; j++) {
        if (i === j) {
          html += `<td class="matrix-cell diag">—</td>`;
        } else {
          const margin = res.d[i][j];
          let bg = "transparent";
          let fg = "var(--text-muted)";
          if (margin > 0) {
            const alpha = 0.18 + 0.65 * (margin / maxMargin);
            bg = `rgba(34, 197, 94, ${alpha.toFixed(2)})`;
            fg = alpha > 0.55 ? "#052e16" : "#dcfce7";
          } else if (margin < 0) {
            const alpha = 0.1 + 0.35 * (Math.abs(margin) / maxMargin);
            bg = `rgba(239, 68, 68, ${alpha.toFixed(2)})`;
            fg = "#fecaca";
          }
          const display = margin > 0 ? `+${margin}` : String(margin);
          html += `<td class="matrix-cell" data-i="${i}" data-j="${j}" style="background:${bg};color:${fg}">${display}</td>`;
        }
      }
      html += "</tr>";
    }
    html += "</tbody>";
    matrixTable.innerHTML = html;

    if (n >= 2) {
      const defaultCell = matrixTable.querySelector('.matrix-cell[data-i="0"][data-j="1"]');
      inspectMatchup(0, 1, defaultCell);
    } else {
      matchupInspector.innerHTML =
        "Pick two songs above or click any cell in the matrix below to see the exact head-to-head vote split and Schulze path.";
    }
  }

  function inspectMatchup(i, j, cellEl) {
    if (!currentResult || i === j) return;
    if (selectedCell) selectedCell.classList.remove("selected");
    selectedCell = cellEl || matrixTable.querySelector(`.matrix-cell[data-i="${i}"][data-j="${j}"]`);
    if (selectedCell) selectedCell.classList.add("selected");
    compareASelect.value = String(i);
    compareBSelect.value = String(j);

    const songs = currentResult.ranked;
    const a = songs[i];
    const b = songs[j];
    const winsAB = currentResult.directWins[i][j];
    const winsBA = currentResult.directWins[j][i];
    const ties = currentResult.directTies[i][j];
    const pAB = currentResult.p[i][j];
    const pBA = currentResult.p[j][i];

    let verdict = "";
    let pathHtml = "";

    if (pAB > pBA) {
      verdict = `<strong>${escapeHtml(a.primary)}</strong> beats <strong>${escapeHtml(b.primary)}</strong> in Schulze (path strength ${pAB} vs ${pBA}).`;
      const pathIdx = findWidestPath(i, j, currentResult.d, pAB);
      if (pathIdx.length > 2) {
        const chain = pathIdx.map((idx) => songs[idx].primary).join(" → ");
        pathHtml = `<div class="path-chain">Indirect Schulze path: ${escapeHtml(chain)} (bottleneck +${pAB})</div>`;
      }
    } else if (pBA > pAB) {
      verdict = `<strong>${escapeHtml(b.primary)}</strong> beats <strong>${escapeHtml(a.primary)}</strong> in Schulze (path strength ${pBA} vs ${pAB}).`;
      const pathIdx = findWidestPath(j, i, currentResult.d, pBA);
      if (pathIdx.length > 2) {
        const chain = pathIdx.map((idx) => songs[idx].primary).join(" → ");
        pathHtml = `<div class="path-chain">Indirect Schulze path: ${escapeHtml(chain)} (bottleneck +${pBA})</div>`;
      }
    } else {
      verdict = `<strong>${escapeHtml(a.primary)}</strong> and <strong>${escapeHtml(b.primary)}</strong> are tied in Schulze (strength ${pAB}).`;
    }

    matchupInspector.innerHTML = `
      <div>${verdict}</div>
      <div style="margin-top:4px;color:var(--text-muted)">
        Direct head-to-head: <strong>${winsAB}</strong> voters preferred ${escapeHtml(a.primary)},
        <strong>${winsBA}</strong> preferred ${escapeHtml(b.primary)},
        <strong>${ties}</strong> tied.
      </div>
      ${pathHtml}
    `;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Event listeners
  loadBtn.addEventListener("click", () => loadFromGoogleSheet(sheetUrlInput.value));
  sheetUrlInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadFromGoogleSheet(sheetUrlInput.value);
  });

  parseCsvBtn.addEventListener("click", () => {
    if (!csvInput.value.trim()) {
      showStatus("Paste CSV text into the box first.", "error");
      return;
    }
    currentSheetParams = null;
    hideStatus();
    ingestCSV(csvInput.value);
  });

  vetoSelect.addEventListener("change", renderAll);
  topNSlider.addEventListener("input", () => {
    topNValue.textContent = topNSlider.value;
    renderAll();
  });

  matrixTable.addEventListener("click", (e) => {
    const cell = e.target.closest(".matrix-cell");
    if (!cell || cell.classList.contains("diag")) return;
    inspectMatchup(Number(cell.dataset.i), Number(cell.dataset.j), cell);
  });

  function onCompareDropdownChange() {
    const i = Number(compareASelect.value);
    const j = Number(compareBSelect.value);
    if (i === j) {
      matchupInspector.textContent = "Pick two different songs to compare them head-to-head.";
      return;
    }
    inspectMatchup(i, j, null);
  }
  compareASelect.addEventListener("change", onCompareDropdownChange);
  compareBSelect.addEventListener("change", onCompareDropdownChange);

  printBtn.addEventListener("click", () => window.print());

  copyLinkBtn.addEventListener("click", async () => {
    if (!currentSheetParams) return;
    const url = new URL(window.location.href);
    url.searchParams.set("sheet", currentSheetParams.sheetId);
    if (currentSheetParams.gid && currentSheetParams.gid !== "0") {
      url.searchParams.set("gid", currentSheetParams.gid);
    } else {
      url.searchParams.delete("gid");
    }
    url.searchParams.set("veto", vetoSelect.value);
    url.searchParams.set("top", topNSlider.value);

    try {
      await navigator.clipboard.writeText(url.toString());
      const orig = copyLinkBtn.textContent;
      copyLinkBtn.textContent = "Copied!";
      setTimeout(() => (copyLinkBtn.textContent = orig), 1600);
    } catch {
      window.prompt("Copy this shareable link:", url.toString());
    }
  });

  // Instant hover / tap tooltip for Vote Breakdown segments
  const tooltipEl = document.createElement("div");
  tooltipEl.className = "floating-tooltip hidden";
  document.body.appendChild(tooltipEl);

  function showSegmentTooltip(seg) {
    const title = seg.dataset.tipTitle || "";
    const body = seg.dataset.tipBody || "";
    if (!title) return;
    tooltipEl.innerHTML = `<strong>${escapeHtml(title)}</strong>${body ? escapeHtml(body) : ""}`;
    const rect = seg.getBoundingClientRect();
    const x = Math.min(Math.max(rect.left + rect.width / 2, 120), window.innerWidth - 120);
    tooltipEl.style.left = `${x}px`;
    tooltipEl.style.top = `${rect.top}px`;
    tooltipEl.classList.remove("hidden");
  }

  function hideSegmentTooltip() {
    tooltipEl.classList.add("hidden");
  }

  document.addEventListener("mouseover", (e) => {
    const seg = e.target.closest(".dist-seg");
    if (seg) showSegmentTooltip(seg);
  });

  document.addEventListener("mouseout", (e) => {
    if (e.target.closest(".dist-seg")) hideSegmentTooltip();
  });

  document.addEventListener("click", (e) => {
    const seg = e.target.closest(".dist-seg");
    if (seg) {
      showSegmentTooltip(seg);
    } else {
      hideSegmentTooltip();
    }
  });

  window.addEventListener("scroll", hideSegmentTooltip, { passive: true });

  // Auto-load if opened via a shared URL (?sheet=...)
  const initialParams = new URLSearchParams(window.location.search);
  if (initialParams.get("veto") && ["off", "strict", "soft"].includes(initialParams.get("veto"))) {
    vetoSelect.value = initialParams.get("veto");
  }
  if (initialParams.get("top")) {
    topNSlider.value = initialParams.get("top");
    topNValue.textContent = topNSlider.value;
  }
  if (initialParams.get("sheet")) {
    const sid = initialParams.get("sheet");
    const gid = initialParams.get("gid") || "0";
    const reconstructed = `https://docs.google.com/spreadsheets/d/${sid}/edit#gid=${gid}`;
    sheetUrlInput.value = reconstructed;
    loadFromGoogleSheet(reconstructed);
  }
})();
