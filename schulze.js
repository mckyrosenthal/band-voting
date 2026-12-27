/**
 * Pure Schulze voting engine + Google Forms CSV parser.
 * No DOM dependencies — can be run in browser or Node for testing.
 */
(function (globalScope) {
  const RATING_TIERS = [
    { key: "6", score: 6, label: "🔥 Must Play", short: "Must Play" },
    { key: "5", score: 5, label: "🟢 Great", short: "Great" },
    { key: "4", score: 4, label: "🟣 Good", short: "Good" },
    { key: "3", score: 3, label: "🔵 Okay", short: "Okay" },
    { key: "2", score: 2, label: "🟡 Meh", short: "Meh" },
    { key: "veto", score: -1, label: "⛔ Veto", short: "Veto" }
  ];

  /**
   * RFC-4180 compliant CSV parser (handles commas and newlines inside quotes).
   */
  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    const s = text.replace(/^\uFEFF/, ""); // Strip UTF-8 BOM if present

    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"') {
          if (s[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(field);
          field = "";
        } else if (ch === "\r") {
          if (s[i + 1] === "\n") i++;
          row.push(field);
          rows.push(row);
          row = [];
          field = "";
        } else if (ch === "\n") {
          row.push(field);
          rows.push(row);
          row = [];
          field = "";
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    // Filter out completely blank trailing rows
    return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
  }

  /**
   * Maps a raw rating cell to a numeric score:
   *  6 = Must Play, 5 = Great, 4 = Good, 3 = Okay, 2 = Meh, -1 = Veto
   *  null = blank / unheard (excluded from pairwise comparisons!)
   */
  function mapRating(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim().toLowerCase();
    if (!s || s === "nan" || s.includes("haven't listened") || s.includes("don't know") || s === "n/a") {
      return null;
    }
    if (s.includes("veto") || s.includes("⛔") || s === "no" || s === "never" || s === "-1") {
      return -1;
    }
    if (s.includes("must play") || s.includes("🔥") || s.includes("love it")) return 6;
    if (s.includes("great") || s.includes("🟢")) return 5;
    if (s.includes("good") || s.includes("🟣")) return 4;
    if (s.includes("okay") || s.includes("ok") || s.includes("🔵") || s.includes("maybe") || s.includes("neutral")) return 3;
    if (s.includes("meh") || s.includes("🟡") || s.includes("weak")) return 2;
    if (s === "yes") return 5;

    const num = Number(s);
    if (!Number.isNaN(num)) {
      if (num <= 0) return -1;
      if (num >= 1 && num <= 6) return num;
    }
    return null;
  }

  /**
   * Extracts clean title & artist from a Google Form header like:
   *   "Give your ratings to the songs below! [9 to 5 - Dolly Parton]"
   * Preserves the full text so we never accidentally drop the song title.
   */
  function extractSongMeta(header) {
    const bracketMatch = header.match(/\[(.*?)\]/);
    const full = (bracketMatch ? bracketMatch[1] : header).trim();
    const parts = full.split(" - ");
    if (parts.length >= 2) {
      return {
        full,
        primary: parts[0].trim(),
        secondary: parts.slice(1).join(" - ").trim()
      };
    }
    return { full, primary: full, secondary: "" };
  }

  /**
   * Parses a 2D array of rows (header row + response rows) into { voters, songs }.
   * Each song: { full, primary, secondary, rawScores: [score|null per voter] }
   */
  function parseTableRows(rows) {
    if (!rows || rows.length < 2) {
      throw new Error("Sheet needs a header row and at least one response row.");
    }

    const headers = rows[0].map((h) => String(h || "").trim());
    const dataRows = rows.slice(1).filter((r) => r.some((cell) => String(cell || "").trim() !== ""));

    const hasTimestamp = headers.some((h) => h.toLowerCase() === "timestamp");
    if (!hasTimestamp) {
      throw new Error("Expected a Google Form response sheet with a 'Timestamp' column.");
    }

    const tsIdx = headers.findIndex((h) => h.toLowerCase() === "timestamp");
    const nameIdx = headers.findIndex((h) =>
      ["name", "email", "who", "voter"].some((k) => h.toLowerCase().includes(k))
    );

    const songCols = [];
    headers.forEach((h, idx) => {
      if (idx === tsIdx || idx === nameIdx) return;
      if (h.toLowerCase() === "score" || h === "") return;
      songCols.push({ idx, meta: extractSongMeta(h) });
    });

    if (songCols.length < 2) {
      throw new Error("Could not find at least 2 song rating columns in this sheet.");
    }

    // Deduplicate if the same voter submitted twice: keep the latest row by timestamp order
    const voterRows = [];
    const seenByName = new Map();
    dataRows.forEach((r, rowNum) => {
      const rawName = nameIdx >= 0 && r[nameIdx] ? String(r[nameIdx]).trim() : `Voter ${rowNum + 1}`;
      const normName = rawName.toLowerCase();
      if (seenByName.has(normName)) {
        voterRows[seenByName.get(normName)] = { name: rawName, row: r };
      } else {
        seenByName.set(normName, voterRows.length);
        voterRows.push({ name: rawName, row: r });
      }
    });

    const voters = voterRows.map((v) => v.name);
    const songs = songCols.map((col) => ({
      full: col.meta.full,
      primary: col.meta.primary,
      secondary: col.meta.secondary,
      rawScores: voterRows.map((v) => mapRating(v.row[col.idx]))
    }));

    return { voters, songs };
  }

  /**
   * Parses Google Form response CSV into { voters, songs }.
   */
  function parseSheetData(csvText) {
    return parseTableRows(parseCSV(csvText));
  }

  /**
   * Parses Google Visualization API (gviz/tq) JSON table into { voters, songs }.
   */
  function parseGvizTable(table) {
    if (!table || !table.cols || !table.rows) {
      throw new Error("Unexpected response format from Google Sheets.");
    }
    let headers = table.cols.map((c) => (c && c.label ? String(c.label).trim() : ""));
    let rows = table.rows.map((r) =>
      (r.c || []).map((cell) => {
        if (!cell) return "";
        if (cell.f !== undefined && cell.f !== null) return String(cell.f);
        if (cell.v !== undefined && cell.v !== null) return String(cell.v);
        return "";
      })
    );

    // Sometimes gviz puts headers in row 0 when cols have blank labels
    if (headers.every((h) => h === "") && rows.length > 0) {
      headers = rows[0];
      rows = rows.slice(1);
    }

    return parseTableRows([headers, ...rows]);
  }

  /**
   * Counts rating distribution & average for a song.
   */
  function summarizeSongVotes(song, voters) {
    const counts = { "6": 0, "5": 0, "4": 0, "3": 0, "2": 0, veto: 0, missing: 0 };
    const votersByTier = { "6": [], "5": [], "4": [], "3": [], "2": [], veto: [], missing: [] };
    const vetoedBy = [];
    let sum = 0;
    let ratedCount = 0;

    song.rawScores.forEach((sc, idx) => {
      if (sc === null) {
        counts.missing++;
        votersByTier.missing.push(idx);
      } else if (sc === -1) {
        counts.veto++;
        votersByTier.veto.push(idx);
        vetoedBy.push(voters[idx]);
      } else {
        const key = String(Math.round(sc));
        if (counts[key] !== undefined) {
          counts[key]++;
          votersByTier[key].push(idx);
        }
        sum += sc;
        ratedCount++;
      }
    });

    return {
      counts,
      votersByTier,
      vetoCount: counts.veto,
      vetoedBy,
      ratedCount,
      avg: ratedCount > 0 ? sum / ratedCount : 0
    };
  }

  /**
   * Runs Schulze method on parsed sheet data.
   * vetoMode: 'off' | 'strict' (1+ removes) | 'soft' (2+ removes, 1 flags)
   */
  function computeSchulze(parsed, options = {}) {
    const vetoMode = options.vetoMode || "soft";
    const { voters, songs } = parsed;

    const active = [];
    const vetoed = [];

    songs.forEach((song) => {
      const summary = summarizeSongVotes(song, voters);
      const item = {
        ...song,
        ...summary,
        flagged: false,
        // Effective score for pairwise comparison when vetoMode === 'off': treat veto as 1 (below Meh=2)
        evalScores: song.rawScores.map((sc) => (sc === -1 ? 1 : sc))
      };

      if (vetoMode === "strict" && summary.vetoCount >= 1) {
        vetoed.push(item);
      } else if (vetoMode === "soft" && summary.vetoCount >= 2) {
        vetoed.push(item);
      } else {
        if (vetoMode === "soft" && summary.vetoCount === 1) {
          item.flagged = true;
        }
        active.push(item);
      }
    });

    const n = active.length;
    const directWins = Array.from({ length: n }, () => Array(n).fill(0));
    const directTies = Array.from({ length: n }, () => Array(n).fill(0));
    const d = Array.from({ length: n }, () => Array(n).fill(0));
    const p = Array.from({ length: n }, () => Array(n).fill(0));

    // 1. Pairwise comparisons (skipping null / unheard entries)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let wi = 0;
        let wj = 0;
        let ties = 0;
        for (let v = 0; v < voters.length; v++) {
          const si = active[i].evalScores[v];
          const sj = active[j].evalScores[v];
          if (si === null || sj === null) continue;
          if (si > sj) wi++;
          else if (sj > si) wj++;
          else ties++;
        }
        directWins[i][j] = wi;
        directWins[j][i] = wj;
        directTies[i][j] = ties;
        directTies[j][i] = ties;
        d[i][j] = wi - wj;
        d[j][i] = wj - wi;
      }
    }

    // 2. Initialize widest-path strengths (margin-based Schulze)
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i !== j && d[i][j] > 0) {
          p[i][j] = d[i][j];
        }
      }
    }

    // 3. Floyd-Warshall widest path
    for (let k = 0; k < n; k++) {
      for (let i = 0; i < n; i++) {
        if (i === k) continue;
        for (let j = 0; j < n; j++) {
          if (j === i || j === k) continue;
          const viaK = Math.min(p[i][k], p[k][j]);
          if (viaK > p[i][j]) p[i][j] = viaK;
        }
      }
    }

    // 4. Count Schulze wins & rank
    const indices = active.map((_, i) => i);
    const schulzeWins = Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i !== j && p[i][j] > p[j][i]) schulzeWins[i]++;
      }
    }

    indices.sort((a, b) => {
      if (schulzeWins[b] !== schulzeWins[a]) return schulzeWins[b] - schulzeWins[a];
      if (p[b][a] !== p[a][b]) return p[b][a] - p[a][b];
      return active[b].avg - active[a].avg;
    });

    // Reorder matrices so index 0 is Rank #1
    const ranked = indices.map((origIdx, rankIdx) => ({
      ...active[origIdx],
      rank: rankIdx + 1,
      schulzeWins: schulzeWins[origIdx]
    }));

    const reorderMatrix = (mat) =>
      indices.map((ri) => indices.map((ci) => mat[ri][ci]));

    return {
      voters,
      vetoMode,
      ranked,
      vetoed,
      d: reorderMatrix(d),
      p: reorderMatrix(p),
      directWins: reorderMatrix(directWins),
      directTies: reorderMatrix(directTies)
    };
  }

  /**
   * Reconstructs a shortest critical path from startIdx to endIdx whose bottleneck >= targetStrength.
   */
  function findWidestPath(startIdx, endIdx, d, targetStrength) {
    if (targetStrength <= 0) return [startIdx, endIdx];
    if (d[startIdx][endIdx] >= targetStrength) return [startIdx, endIdx];

    const n = d.length;
    const queue = [[startIdx]];
    const visited = new Set([startIdx]);

    while (queue.length > 0) {
      const path = queue.shift();
      const curr = path[path.length - 1];
      for (let next = 0; next < n; next++) {
        if (visited.has(next)) continue;
        if (d[curr][next] >= targetStrength) {
          const nextPath = [...path, next];
          if (next === endIdx) return nextPath;
          visited.add(next);
          queue.push(nextPath);
        }
      }
    }
    return [startIdx, endIdx];
  }

  /**
   * Per-voter representation check: how many of each voter's personal top-tier songs made the Top N.
   */
  function computeFairness(result, topN) {
    const { voters, ranked } = result;
    const cutoff = Math.min(topN, ranked.length);
    const topSongs = ranked.slice(0, cutoff);

    return voters.map((name, vIdx) => {
      // Find this voter's highest tier used among active songs
      const validScores = ranked
        .map((s) => s.rawScores[vIdx])
        .filter((sc) => sc !== null && sc > 0);
      const personalMax = validScores.length > 0 ? Math.max(...validScores) : 6;
      const tierObj = RATING_TIERS.find((t) => t.score === personalMax) || RATING_TIERS[0];

      const totalTopTier = ranked.filter((s) => s.rawScores[vIdx] === personalMax).length;
      const inTopN = topSongs.filter((s) => s.rawScores[vIdx] === personalMax).length;

      const topNScores = topSongs
        .map((s) => s.rawScores[vIdx])
        .filter((sc) => sc !== null && sc > 0);
      const avgInTopN =
        topNScores.length > 0
          ? topNScores.reduce((a, b) => a + b, 0) / topNScores.length
          : 0;

      return {
        voterIndex: vIdx,
        name,
        tierLabel: tierObj.label,
        totalTopTier,
        inTopN,
        avgInTopN
      };
    });
  }

  globalScope.SchulzeEngine = {
    RATING_TIERS,
    parseCSV,
    parseTableRows,
    parseSheetData,
    parseGvizTable,
    computeSchulze,
    findWidestPath,
    computeFairness
  };
})(typeof window !== "undefined" ? window : globalThis);
