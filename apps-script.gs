/**
 * Band Song Voting — Google Apps Script Backend
 *
 * ONE-TIME SETUP (takes ~2 minutes):
 * 1. Create a new Google Sheet (e.g. "Band Song Voting Polls") and set
 *    Share -> "Anyone with the link can view" (so the Results page can read it).
 * 2. In that Sheet, click Extensions -> Apps Script.
 * 3. Delete any starter code, paste this entire file, and click Save.
 * 4. Click Deploy -> New deployment -> Type: Web app.
 *      - Execute as: Me
 *      - Who has access: Anyone
 * 5. Click Deploy, authorize when prompted, and copy the Web App URL (ends in /exec).
 * 6. Paste that URL into create.html once (it's saved in your browser).
 */

const POLLS_TAB = "_Polls";

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) || "";
    if (action === "spotify") {
      return jsonResponse(fetchSpotifyPlaylist_(e.parameter.url || ""));
    }
    if (action === "getPoll") {
      return jsonResponse(getPoll_(e.parameter.poll || ""));
    }
    if (action === "listPolls") {
      return jsonResponse(listPolls_());
    }
    return jsonResponse({ ok: true, message: "Band Voting API is live." });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  try {
    const bodyText = e && e.postData && e.postData.contents ? e.postData.contents : "{}";
    const payload = JSON.parse(bodyText);
    const action = payload.action || "";

    if (action === "createPoll") {
      return jsonResponse(createPoll_(payload));
    }
    if (action === "submitVote") {
      return jsonResponse(submitVote_(payload));
    }
    return jsonResponse({ ok: false, error: "Unknown POST action: " + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Fetches tracks from a public Spotify playlist URL using Spotify's embed page
 * (zero Spotify API key or developer account required).
 */
function fetchSpotifyPlaylist_(playlistUrl) {
  const match = String(playlistUrl).match(/playlist\/([a-zA-Z0-9]+)/);
  if (!match) {
    throw new Error("Could not find a Spotify playlist ID in that URL.");
  }
  const playlistId = match[1];
  const embedUrl = "https://open.spotify.com/embed/playlist/" + playlistId;
  const resp = UrlFetchApp.fetch(embedUrl, {
    muteHttpExceptions: true,
    headers: { "User-Agent": "Mozilla/5.0" }
  });

  if (resp.getResponseCode() !== 200) {
    throw new Error("Spotify returned HTTP " + resp.getResponseCode() + ". Make sure the playlist is Public.");
  }

  const html = resp.getContentText();
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!nextDataMatch) {
    throw new Error("Could not read playlist data from Spotify embed page.");
  }

  const nextData = JSON.parse(nextDataMatch[1]);
  const entity =
    nextData &&
    nextData.props &&
    nextData.props.pageProps &&
    nextData.props.pageProps.state &&
    nextData.props.pageProps.state.data &&
    nextData.props.pageProps.state.data.entity;

  if (!entity) {
    throw new Error("Playlist appears empty or private.");
  }

  const rawList = entity.trackList || (entity.tracks && entity.tracks.items) || [];
  const tracks = [];

  for (var i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    const t = item.track || item;
    const title = (t.title || t.name || "").trim();
    if (!title) continue;

    let artist = "";
    if (t.subtitle) {
      artist = String(t.subtitle).trim();
    } else if (Array.isArray(t.artists)) {
      artist = t.artists.map(function (a) { return a.name; }).join(", ");
    }

    let trackId = "";
    const uri = t.uri || "";
    const uriMatch = String(uri).match(/track:([a-zA-Z0-9]+)/);
    if (uriMatch) trackId = uriMatch[1];
    else if (t.id) trackId = String(t.id);

    tracks.push({
      title: title,
      artist: artist,
      trackId: trackId,
      label: artist ? title + " - " + artist : title
    });
  }

  if (tracks.length === 0) {
    throw new Error("No tracks found in that playlist.");
  }

  return {
    ok: true,
    playlistName: entity.name || entity.title || "Spotify Playlist",
    tracks: tracks
  };
}

function ensurePollsSheet_(ss) {
  let sheet = ss.getSheetByName(POLLS_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(POLLS_TAB);
    sheet.appendRow(["pollId", "title", "allowVeto", "tabName", "gid", "createdAt", "tracksJson"]);
  }
  return sheet;
}

function createPoll_(payload) {
  const title = String(payload.title || "Band Song Vote").trim();
  const allowVeto = Boolean(payload.allowVeto);
  const tracks = Array.isArray(payload.tracks) ? payload.tracks : [];
  if (tracks.length < 2) {
    throw new Error("A poll needs at least 2 songs.");
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const pollsSheet = ensurePollsSheet_(ss);

  const pollId = "p_" + Utilities.getUuid().slice(0, 8);
  const safeBase = title.replace(/[\[\]\*\?\/\\:]/g, "").slice(0, 32).trim() || "Poll";
  let tabName = safeBase;
  let suffix = 2;
  while (ss.getSheetByName(tabName)) {
    tabName = safeBase.slice(0, 28) + " (" + suffix + ")";
    suffix++;
  }

  const voteSheet = ss.insertSheet(tabName);
  const headers = ["Timestamp", "Fill in your name"].concat(
    tracks.map(function (t) {
      const lbl = t.label || (t.artist ? t.title + " - " + t.artist : t.title);
      return "Give your ratings to the songs below! [" + lbl + "]";
    })
  );
  voteSheet.appendRow(headers);
  voteSheet.setFrozenRows(1);

  const gid = String(voteSheet.getSheetId());
  pollsSheet.appendRow([
    pollId,
    title,
    allowVeto ? "TRUE" : "FALSE",
    tabName,
    gid,
    new Date().toISOString(),
    JSON.stringify(tracks)
  ]);

  return {
    ok: true,
    pollId: pollId,
    title: title,
    sheetId: ss.getId(),
    gid: gid,
    tabName: tabName
  };
}

function getPoll_(pollId) {
  if (!pollId) throw new Error("Missing poll ID.");
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(POLLS_TAB);
  if (!sheet) throw new Error("No polls found in this spreadsheet.");

  const data = sheet.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(pollId)) {
      return {
        ok: true,
        poll: {
          pollId: String(data[i][0]),
          title: String(data[i][1]),
          allowVeto: String(data[i][2]).toUpperCase() === "TRUE",
          tabName: String(data[i][3]),
          gid: String(data[i][4]),
          sheetId: ss.getId(),
          tracks: JSON.parse(data[i][6] || "[]")
        }
      };
    }
  }
  throw new Error("Poll not found: " + pollId);
}

function listPolls_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(POLLS_TAB);
  if (!sheet) return { ok: true, polls: [] };

  const data = sheet.getDataRange().getValues();
  const polls = [];
  for (var i = data.length - 1; i >= 1; i--) {
    polls.push({
      pollId: String(data[i][0]),
      title: String(data[i][1]),
      allowVeto: String(data[i][2]).toUpperCase() === "TRUE",
      gid: String(data[i][4]),
      sheetId: ss.getId(),
      createdAt: String(data[i][5])
    });
  }
  return { ok: true, polls: polls };
}

function submitVote_(payload) {
  const pollId = String(payload.pollId || "").trim();
  const voterName = String(payload.voterName || "").trim();
  const ratings = Array.isArray(payload.ratings) ? payload.ratings : [];

  if (!pollId) throw new Error("Missing poll ID.");
  if (!voterName) throw new Error("Please enter your name.");

  const info = getPoll_(pollId).poll;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const voteSheet = ss.getSheetByName(info.tabName);
  if (!voteSheet) throw new Error("Vote sheet tab missing: " + info.tabName);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const row = [new Date(), voterName].concat(ratings);
    voteSheet.appendRow(row);
  } finally {
    lock.releaseLock();
  }

  return { ok: true, sheetId: ss.getId(), gid: info.gid };
}
