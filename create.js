(function () {
  const apiUrlInput = document.getElementById("api-url");
  const saveApiBtn = document.getElementById("save-api-btn");
  const spotifyUrlInput = document.getElementById("spotify-url");
  const pullSpotifyBtn = document.getElementById("pull-spotify-btn");
  const statusEl = document.getElementById("create-status");
  const pollTitleInput = document.getElementById("poll-title");
  const allowVetoCheckbox = document.getElementById("allow-veto");
  const tracksTextarea = document.getElementById("tracks-text");
  const trackCountEl = document.getElementById("track-count");
  const createPollBtn = document.getElementById("create-poll-btn");
  const createdPanel = document.getElementById("created-panel");
  const outVoteUrl = document.getElementById("out-vote-url");
  const copyVoteBtn = document.getElementById("copy-vote-btn");
  const outResultsUrl = document.getElementById("out-results-url");
  const openResultsBtn = document.getElementById("open-results-btn");

  // Keeps Spotify trackIds mapped by track label so previews survive manual edits
  const trackIdByLabel = new Map();

  const savedApi = localStorage.getItem("bandVotingApiUrl") || "";
  if (savedApi) apiUrlInput.value = savedApi;

  function showStatus(msg, type = "info") {
    statusEl.textContent = msg;
    statusEl.className = `status-banner ${type}`;
    statusEl.classList.remove("hidden");
  }

  function hideStatus() {
    statusEl.classList.add("hidden");
  }

  function getApiUrl() {
    const url = apiUrlInput.value.trim();
    if (url) localStorage.setItem("bandVotingApiUrl", url);
    return url;
  }

  function parseTracksFromTextarea() {
    return tracksTextarea.value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(" - ");
        const title = parts[0].trim();
        const artist = parts.length >= 2 ? parts.slice(1).join(" - ").trim() : "";
        return {
          title,
          artist,
          label: line,
          trackId: trackIdByLabel.get(line.toLowerCase()) || ""
        };
      });
  }

  function updateTrackCount() {
    trackCountEl.textContent = String(parseTracksFromTextarea().length);
  }

  saveApiBtn.addEventListener("click", () => {
    const url = getApiUrl();
    if (!url) {
      showStatus("Paste your Apps Script /exec URL first.", "error");
      return;
    }
    showStatus("Saved Apps Script URL in this browser.", "info");
  });

  tracksTextarea.addEventListener("input", updateTrackCount);

  pullSpotifyBtn.addEventListener("click", async () => {
    const api = getApiUrl();
    if (!api) {
      showStatus("Paste and save your Google Apps Script URL in Step 1 first.", "error");
      return;
    }
    const spUrl = spotifyUrlInput.value.trim();
    if (!spUrl) {
      showStatus("Paste a public Spotify playlist URL first.", "error");
      return;
    }

    pullSpotifyBtn.disabled = true;
    pullSpotifyBtn.textContent = "Pulling...";
    showStatus("Fetching tracks from Spotify...", "info");

    try {
      const resp = await fetch(`${api}?action=spotify&url=${encodeURIComponent(spUrl)}`);
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || "Failed to fetch Spotify playlist.");

      if (!pollTitleInput.value.trim() && data.playlistName) {
        pollTitleInput.value = data.playlistName;
      }

      const lines = data.tracks.map((t) => {
        const label = t.label || (t.artist ? `${t.title} - ${t.artist}` : t.title);
        if (t.trackId) trackIdByLabel.set(label.toLowerCase(), t.trackId);
        return label;
      });
      tracksTextarea.value = lines.join("\n");
      updateTrackCount();
      showStatus(`Pulled ${data.tracks.length} tracks from "${data.playlistName}" (with Spotify previews!).`, "info");
    } catch (err) {
      showStatus(`Spotify pull error: ${err.message}`, "error");
    } finally {
      pullSpotifyBtn.disabled = false;
      pullSpotifyBtn.textContent = "Pull Tracks";
    }
  });

  createPollBtn.addEventListener("click", async () => {
    const api = getApiUrl();
    if (!api) {
      showStatus("Paste and save your Google Apps Script URL in Step 1 first.", "error");
      return;
    }
    const tracks = parseTracksFromTextarea();
    if (tracks.length < 2) {
      showStatus("Add at least 2 songs before creating a poll.", "error");
      return;
    }

    const title = pollTitleInput.value.trim() || "Band Song Vote";
    const allowVeto = allowVetoCheckbox.checked;

    createPollBtn.disabled = true;
    createPollBtn.textContent = "Creating poll...";
    hideStatus();

    try {
      const resp = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "createPoll",
          title,
          allowVeto,
          tracks
        })
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || "Could not create poll.");

      const voteUrl = new URL("vote.html", window.location.href);
      voteUrl.searchParams.set("api", api);
      voteUrl.searchParams.set("poll", data.pollId);

      const resultsUrl = new URL("index.html", window.location.href);
      resultsUrl.searchParams.set("sheet", data.sheetId);
      resultsUrl.searchParams.set("gid", data.gid);
      resultsUrl.searchParams.set("veto", allowVeto ? "strict" : "off");

      outVoteUrl.value = voteUrl.toString();
      outResultsUrl.value = resultsUrl.toString();
      openResultsBtn.href = resultsUrl.toString();
      createdPanel.classList.remove("hidden");
      createdPanel.scrollIntoView({ behavior: "smooth" });
    } catch (err) {
      showStatus(`Error creating poll: ${err.message}`, "error");
    } finally {
      createPollBtn.disabled = false;
      createPollBtn.textContent = "Create Poll & Get Links";
    }
  });

  copyVoteBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(outVoteUrl.value);
      const orig = copyVoteBtn.textContent;
      copyVoteBtn.textContent = "Copied!";
      setTimeout(() => (copyVoteBtn.textContent = orig), 1600);
    } catch {
      window.prompt("Copy this voting link:", outVoteUrl.value);
    }
  });
})();
