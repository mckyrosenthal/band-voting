(function () {
  const BASE_OPTIONS = [
    { value: "🔥 MUST PLAY", label: "🔥 Must Play", cls: "tier-6" },
    { value: "🟢 Great", label: "🟢 Great", cls: "tier-5" },
    { value: "🟣 Good", label: "🟣 Good", cls: "tier-4" },
    { value: "🔵 Okay", label: "🔵 Okay", cls: "tier-3" },
    { value: "🟡 Meh", label: "🟡 Meh", cls: "tier-2" }
  ];
  const VETO_OPTION = { value: "⛔ VETO", label: "⛔ Veto", cls: "tier-veto" };

  const titleEl = document.getElementById("ballot-title");
  const subtitleEl = document.getElementById("ballot-subtitle");
  const statusEl = document.getElementById("ballot-status");
  const progressWrap = document.getElementById("progress-wrap");
  const progressText = document.getElementById("progress-text");
  const progressPct = document.getElementById("progress-pct");
  const progressFill = document.getElementById("progress-fill");
  const formEl = document.getElementById("ballot-form");
  const voterNameInput = document.getElementById("voter-name");
  const songCardsEl = document.getElementById("song-cards");
  const submitBtn = document.getElementById("submit-vote-btn");
  const submitHint = document.getElementById("submit-hint");
  const doneScreen = document.getElementById("done-screen");
  const doneName = document.getElementById("done-name");
  const viewResultsLink = document.getElementById("view-results-link");

  const params = new URLSearchParams(window.location.search);
  const apiUrl = params.get("api") || localStorage.getItem("bandVotingApiUrl") || "";
  const pollId = params.get("poll") || "";

  let pollData = null;
  let selections = [];

  function showStatus(msg, type = "info") {
    statusEl.textContent = msg;
    statusEl.className = `status-banner ${type}`;
    statusEl.classList.remove("hidden");
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function updateProgress() {
    const total = selections.length;
    const done = selections.filter((v) => v !== null).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    progressText.textContent = `${done} of ${total} songs rated`;
    progressPct.textContent = `${pct}%`;
    progressFill.style.width = `${pct}%`;

    const remaining = total - done;
    if (remaining === 0) {
      submitHint.textContent = "All songs rated! Tap above to save your vote.";
    } else {
      submitHint.textContent = `${remaining} song${remaining === 1 ? "" : "s"} still unrated (unrated songs will be skipped).`;
    }
  }

  function renderBallot(poll) {
    pollData = poll;
    selections = poll.tracks.map(() => null);
    const options = poll.allowVeto ? [...BASE_OPTIONS, VETO_OPTION] : BASE_OPTIONS;

    titleEl.textContent = poll.title;
    document.title = `${poll.title} — Vote`;
    subtitleEl.textContent = `${poll.tracks.length} songs · Tap a rating for each track`;

    songCardsEl.innerHTML = poll.tracks
      .map((track, idx) => {
        const previewBtn = track.trackId
          ? `<button type="button" class="btn btn-secondary btn-sm preview-toggle" data-idx="${idx}" data-track="${escapeHtml(track.trackId)}">▶ Preview</button>`
          : "";
        const pills = options
          .map(
            (opt) => `
              <button
                type="button"
                class="rate-pill"
                data-idx="${idx}"
                data-value="${escapeHtml(opt.value)}"
                data-cls="${opt.cls}"
              >${opt.label}</button>
            `
          )
          .join("");

        return `
          <section class="card song-card" data-card-idx="${idx}">
            <div class="song-card-head">
              <div>
                <div class="song-card-title">${idx + 1}. ${escapeHtml(track.title || track.label)}</div>
                ${track.artist ? `<div class="song-artist">${escapeHtml(track.artist)}</div>` : ""}
              </div>
              ${previewBtn}
            </div>
            <div class="embed-slot hidden" id="embed-${idx}"></div>
            <div class="rate-pills">${pills}</div>
          </section>
        `;
      })
      .join("");

    progressWrap.classList.remove("hidden");
    formEl.classList.remove("hidden");

    // Pre-fill previous submission from this browser if the voter is editing their vote
    try {
      const savedRaw = localStorage.getItem(`bandVoteDraft_${poll.pollId}`);
      if (savedRaw) {
        const saved = JSON.parse(savedRaw);
        if (saved.voterName) voterNameInput.value = saved.voterName;
        if (Array.isArray(saved.ratings)) {
          saved.ratings.forEach((val, idx) => {
            if (!val || idx >= selections.length) return;
            const card = songCardsEl.querySelector(`.song-card[data-card-idx="${idx}"]`);
            if (!card) return;
            const pill = Array.from(card.querySelectorAll(".rate-pill")).find(
              (b) => b.dataset.value === val
            );
            if (pill) {
              selections[idx] = val;
              pill.classList.add("active", pill.dataset.cls);
              card.classList.add("rated");
            }
          });
        }
        submitBtn.textContent = "Update My Votes";
        showStatus(
          "Welcome back! Your previous votes from this device are loaded — tweak anything and click Update My Votes.",
          "info"
        );
      }
    } catch {
      // Ignore storage errors
    }

    updateProgress();
  }

  songCardsEl.addEventListener("click", (e) => {
    // Toggle Spotify mini-player preview
    const previewBtn = e.target.closest(".preview-toggle");
    if (previewBtn) {
      const idx = previewBtn.dataset.idx;
      const trackId = previewBtn.dataset.track;
      const slot = document.getElementById(`embed-${idx}`);
      if (slot.classList.contains("hidden")) {
        if (!slot.innerHTML) {
          slot.innerHTML = `<iframe style="border-radius:10px;border:0" src="https://open.spotify.com/embed/track/${encodeURIComponent(trackId)}?utm_source=generator&theme=0" width="100%" height="80" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>`;
        }
        slot.classList.remove("hidden");
        previewBtn.textContent = "Hide Preview";
      } else {
        slot.classList.add("hidden");
        previewBtn.textContent = "▶ Preview";
      }
      return;
    }

    // Select rating pill
    const pill = e.target.closest(".rate-pill");
    if (!pill) return;
    const idx = Number(pill.dataset.idx);
    const val = pill.dataset.value;
    selections[idx] = val;

    const card = pill.closest(".song-card");
    card.querySelectorAll(".rate-pill").forEach((btn) => {
      btn.classList.remove("active", "tier-6", "tier-5", "tier-4", "tier-3", "tier-2", "tier-veto");
    });
    pill.classList.add("active", pill.dataset.cls);
    card.classList.add("rated");
    updateProgress();
  });

  formEl.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = voterNameInput.value.trim();
    if (!name) {
      showStatus("Please enter your name at the top before submitting.", "error");
      voterNameInput.focus();
      return;
    }

    const unrated = selections.filter((v) => v === null).length;
    if (unrated > 0) {
      const ok = window.confirm(
        `You left ${unrated} song${unrated === 1 ? "" : "s"} unrated. Submit anyway?`
      );
      if (!ok) return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Saving your vote...";
    statusEl.classList.add("hidden");

    try {
      const resp = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "submitVote",
          pollId: pollData.pollId,
          voterName: name,
          ratings: selections.map((v) => v || "")
        })
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || "Could not save vote.");

      try {
        localStorage.setItem(
          `bandVoteDraft_${pollData.pollId}`,
          JSON.stringify({ voterName: name, ratings: selections })
        );
      } catch {
        // Ignore storage errors
      }

      formEl.classList.add("hidden");
      progressWrap.classList.add("hidden");
      doneName.textContent = name;

      const resultsUrl = new URL("index.html", window.location.href);
      resultsUrl.searchParams.set("sheet", data.sheetId);
      resultsUrl.searchParams.set("gid", data.gid);
      resultsUrl.searchParams.set("veto", pollData.allowVeto ? "strict" : "off");
      viewResultsLink.href = resultsUrl.toString();

      doneScreen.classList.remove("hidden");
    } catch (err) {
      showStatus(`Error saving vote: ${err.message}`, "error");
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit My Votes";
    }
  });

  async function init() {
    if (!apiUrl || !pollId) {
      titleEl.textContent = "Missing Poll Link";
      showStatus(
        "This voting link is missing its poll ID or API URL. Ask your bandmate for the full voting link (or create a poll on create.html).",
        "error"
      );
      return;
    }

    try {
      const url = `${apiUrl}?action=getPoll&poll=${encodeURIComponent(pollId)}`;
      const resp = await fetch(url);
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || "Could not load poll.");
      renderBallot(data.poll);
    } catch (err) {
      titleEl.textContent = "Could Not Load Poll";
      showStatus(`Error: ${err.message}`, "error");
    }
  }

  init();
})();
