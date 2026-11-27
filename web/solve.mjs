import { app, el, icon, drawBoard, toast } from "./ui.mjs";
import {
  adjacentUnfinishedEntry,
  extractClues,
  isEntryFilled,
  readClueItems,
} from "./clues.mjs";
import { indexGrid } from "./grid.mjs";
import { dailyPDFURL, fetchPDFFile, nextDate } from "./daily.mjs";

export async function solve(id) {
  const api = "/api/rooms/" + id;
  app.innerHTML = `
    <a href="/" class="back">${icon("back", 15)} Puzzle desk</a>
    <div class="room-heading">
      <div>
        <h1 id="room-title">Opening room…</h1>
        <p id="room-meta">Connecting to the host.</p>
      </div>
      <div class="invite">
        <label id="share-label" for="share">Invite a friend on the same Wi-Fi</label>
        <div class="share-row">
          ${icon("link", 16)}
          <input id="share" readonly aria-label="Room link" />
          <button class="primary" id="copy">${icon("copy", 15)} Copy link</button>
        </div>
        <select id="addresses" hidden aria-label="Host network address"></select>
        <small id="share-note" hidden></small>
        <div id="internet-share" hidden>
          <button type="button" id="tunnel-action" class="text-button">${icon("link", 15)} Create internet link</button>
          <div id="internet-invite" hidden>
            <label for="internet-url">Cloudflare Quick Tunnel</label>
            <div class="share-row">
              <input id="internet-url" readonly aria-label="Internet room link" />
              <button class="primary" id="copy-internet">${icon("copy", 15)} Copy link</button>
            </div>
          </div>
          <small role="status" id="tunnel-note"></small>
        </div>
      </div>
    </div>
    <div class="solve-layout">
      <section class="panel play-panel">
        <div class="section-head">
          <h2>Board</h2>
          <span id="players" role="status">Connecting…</span>
        </div>
        <div class="word-bar">
          <div class="current-clue">
            <strong id="active">Joining room…</strong>
            <span id="active-text"></span>
          </div>
          <button id="toggle" class="icon-button" aria-label="Switch direction" title="Switch direction (Space)">${icon("swap", 18)}</button>
        </div>
        <div class="board" id="board" role="grid" tabindex="0" aria-label="Crossword board"></div>
        <div class="board-foot">
          <span>
            <i class="key-dot own"></i>
            You
            <i class="key-dot friend"></i>
            Friend
          </span>
          <span id="progress"></span>
        </div>
        <div class="solution-controls" id="solution-controls" hidden>
          <div class="check-dropdown" id="check-dropdown" hidden>
            <button class="text-button" type="button" id="check" aria-expanded="false" aria-controls="check-options">
              Check ${icon("chevron", 13)} <span id="auto-check-status" hidden>Auto-check on</span>
            </button>
            <div class="check-options" id="check-options" hidden>
              <button type="button" data-check-scope="square">Check square</button>
              <button type="button" data-check-scope="word" id="check-word">Check word</button>
              <button type="button" data-check-scope="puzzle">Check puzzle</button>
              <label><input type="checkbox" id="auto-check" /> Auto-check</label>
            </div>
          </div>
          <div id="add-solution" hidden>
            <p id="solution-note" class="tip" role="status"></p>
            <a id="next-pdf" class="small-link" target="_blank" rel="noopener noreferrer" hidden>Open next day’s PDF on NYT</a>
            <button id="choose-solution" class="text-button" type="button" hidden>Upload next day’s PDF</button>
            <input id="solution-file" type="file" accept="application/pdf,.pdf" hidden />
          </div>
          <span id="check-result" class="tip" role="status"></span>
        </div>
        <p class="tip">Tab / Shift+Tab to skip filled clues · Space changes direction · Esc leaves board</p>
      </section>
      <section class="panel clue-panel" aria-label="Puzzle clues">
        <div class="section-head"><h2>Clues</h2>
          <a id="original" class="small-link" target="_blank" rel="noopener">Open PDF ↗</a>
        </div>
        <p class="tip" id="clue-notice" role="status" hidden></p>
        <div class="clue-columns">
          <section><h3 id="across-heading">Across</h3><ol class="clue-list" id="Across" aria-labelledby="across-heading"></ol></section>
          <section><h3 id="down-heading">Down</h3><ol class="clue-list" id="Down" aria-labelledby="down-heading"></ol></section>
        </div>
      </section>
    </div>
    `;
  const grid = el("board"),
    link = el("share");
  link.value = location.href;
  fetch(api + "/links")
    .then((r) => {
      if (!r.ok) throw Error();
      if (!stop && r.headers.get("X-Crossplay-Host") === "1") {
        el("internet-share").hidden = false;
        updateTunnel("GET");
        isHost = true;
        updateSolutionControls();
      }
      return r.json();
    })
    .then((bases) => {
      if (stop) return;
      if (location.protocol === "https:") {
        el("share-label").textContent = "Invite a friend";
        link.value = location.origin + location.pathname;
        return;
      }
      if (bases.length) {
        link.value = bases[0] + location.pathname;
      } else {
        el("share-note").hidden = false;
        el("share-note").textContent =
          "No LAN address found. Join Wi-Fi to share, or use this link in another tab.";
      }
      if (bases.length > 1) {
        const select = el("addresses");
        select.hidden = false;
        bases.forEach((base) =>
          select.add(new Option(new URL(base).hostname, base)),
        );
        select.onchange = () => {
          link.value = select.value + location.pathname;
        };
      }
    })
    .catch(() => toast("Could not look up the host’s LAN address."));
  async function copyLink(field) {
    field.select();
    try {
      if (navigator.clipboard?.writeText)
        await navigator.clipboard.writeText(field.value);
      else if (!document.execCommand("copy")) throw Error();
      toast("Room link copied");
    } catch {
      toast("Select and copy the room link.");
    }
  }
  el("copy").onclick = () => copyLink(link);
  el("copy-internet").onclick = () => copyLink(el("internet-url"));

  let tunnelTimer,
    tunnelRequest = 0,
    tunnelActive = false;
  async function updateTunnel(method) {
    clearTimeout(tunnelTimer);
    const request = ++tunnelRequest;
    const button = el("tunnel-action"),
      note = el("tunnel-note");
    if (method !== "GET") {
      button.disabled = true;
      note.textContent =
        method === "POST"
          ? "Starting Cloudflare Quick Tunnel…"
          : "Stopping internet sharing…";
    }
    try {
      const response = await fetch(api + "/tunnel", {
        method,
        cache: "no-store",
      });
      if (!response.ok)
        throw Error(
          "Could not manage the tunnel. Open the room on localhost and try again.",
        );
      const result = await response.json();
      if (stop || request !== tunnelRequest) return;
      tunnelActive = result.state === "starting" || result.state === "ready";
      button.textContent = tunnelActive
        ? "Stop internet sharing"
        : "Create internet link";
      el("internet-invite").hidden = result.state !== "ready";
      el("internet-url").value = result.url || "";
      note.textContent =
        result.message ||
        {
          starting: "Starting Cloudflare Quick Tunnel…",
          ready: "Anyone with this link can join this room.",
          off: "",
        }[result.state] ||
        "";
    } catch (e) {
      if (stop || request !== tunnelRequest) return;
      note.textContent = e.message;
    } finally {
      if (!stop && request === tunnelRequest) {
        button.disabled = false;
        if (tunnelActive)
          tunnelTimer = setTimeout(
            () => updateTunnel("GET"),
            el("internet-invite").hidden ? 1000 : 5000,
          );
      }
    }
  }
  el("tunnel-action").onclick = () =>
    updateTunnel(tunnelActive ? "DELETE" : "POST");
  let ws,
    board,
    index,
    self,
    cell = -1,
    direction = "Across",
    peers = new Map(),
    connected = false;
  let clueText, legacyLoad, activeRow;
  const clueRows = new Map();
  el("original").href = api + "/pdf";
  let retry = 350,
    heartbeat,
    watchdog,
    stop = false,
    retryTimer;
  const otherDirection = () => (direction === "Across" ? "Down" : "Across");
  let isHost = false,
    hasSolution = false,
    attemptedSolution = false;
  const incorrect = new Map();
  let autoIncorrect = new Map(),
    autoCheck = false;
  const solutionInput = el("solution-file");
  const checkDropdown = el("check-dropdown"),
    checkButton = el("check"),
    checkOptions = el("check-options"),
    checkWord = el("check-word"),
    autoCheckInput = el("auto-check"),
    autoCheckStatus = el("auto-check-status"),
    checkResult = el("check-result");

  function setCheckOpen(open) {
    checkButton.setAttribute("aria-expanded", String(open));
    checkOptions.hidden = !open;
  }

  function closeCheckOnOutsideClick(e) {
    if (!checkOptions.hidden && !checkDropdown.contains(e.target))
      setCheckOpen(false);
  }
  document.addEventListener("pointerdown", closeCheckOnOutsideClick);
  checkDropdown.onfocusout = (e) => {
    if (e.relatedTarget && !checkDropdown.contains(e.relatedTarget))
      setCheckOpen(false);
  };
  checkDropdown.onkeydown = (e) => {
    if (e.key === "Escape" && !checkOptions.hidden) {
      e.preventDefault();
      setCheckOpen(false);
      checkButton.focus();
    }
  };
  checkButton.onclick = () => {
    const open = checkOptions.hidden;
    setCheckOpen(open);
    if (open) checkOptions.querySelector("button").focus();
  };
  checkOptions.onclick = (e) => {
    const scope = e.target.closest("button")?.dataset.checkScope;
    if (!scope || !send({ type: "check", scope, cell, direction })) return;
    checkResult.textContent = "";
    setCheckOpen(false);
    grid.focus({ preventScroll: true });
  };
  autoCheckInput.onchange = () => {
    const enabled = autoCheckInput.checked;
    if (send({ type: "auto-check", enabled })) {
      autoCheck = enabled;
      autoCheckStatus.hidden = !autoCheck;
      autoIncorrect.clear();
      paint();
    }
    autoCheckInput.checked = autoCheck;
    setCheckOpen(false);
    grid.focus({ preventScroll: true });
  };

  function updateSolutionControls() {
    const showImport = Boolean(isHost && board?.date && !hasSolution);
    el("solution-controls").hidden = !hasSolution && !showImport;
    el("add-solution").hidden = !showImport;
    checkDropdown.hidden = !hasSolution;
    checkButton.disabled = !connected;
    if (!connected || !hasSolution) setCheckOpen(false);
    if (showImport && !attemptedSolution) {
      attemptedSolution = true;
      const url = dailyPDFURL(nextDate(board.date));
      el("next-pdf").href = url;
      loadSolution(() => fetchPDFFile(url), true);
    }
  }

  async function loadSolution(getFile, automatic = false) {
    const button = el("choose-solution"),
      note = el("solution-note");
    button.disabled = true;
    note.textContent = automatic
      ? "Looking for the published solution…"
      : "Reading the answer grid…";
    try {
      const file = await getFile();
      const { readPreviousAnswer } = await import("./answer.mjs");
      const answer = await readPreviousAnswer(file, board);
      const response = await fetch(api + "/solution", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answer }),
      });
      if (!response.ok) throw Error((await response.text()).trim());
      if (stop) return;
      hasSolution = true;
      updateSolutionControls();
    } catch (e) {
      if (stop || hasSolution) return;
      note.textContent = automatic
        ? "Automatic answer checking is unavailable. If the next day’s PDF is published, you can download and upload it."
        : e.message || "Could not read that PDF.";
      el("next-pdf").hidden = button.hidden = false;
    } finally {
      button.disabled = false;
      solutionInput.value = "";
    }
  }
  el("choose-solution").onclick = () => solutionInput.click();
  solutionInput.onchange = () => {
    const file = solutionInput.files[0];
    if (file) loadSolution(() => file);
  };
  function clearCheckedCell(i, value) {
    const key = String(i);
    if (incorrect.get(key) !== value) incorrect.delete(key);
    if (autoIncorrect.get(key) !== value) autoIncorrect.delete(key);
    checkResult.textContent = "";
  }

  function showCheck(m) {
    if (m.scope === "puzzle") incorrect.clear();
    else for (const i of m.cells) incorrect.delete(String(i));
    const wrong = Object.entries(m.incorrect);
    for (const [i, value] of wrong) {
      if (board.letters[i] === value) incorrect.set(i, value);
    }
    let feedback;
    if (!m.checked) {
      const prompt = {
        square: "Enter a letter in this square.",
        word: "Enter some letters in this word.",
        puzzle: "Enter some letters to check.",
      };
      feedback = prompt[m.scope];
    } else if (wrong.length) {
      if (m.scope === "square") feedback = "This letter needs a change.";
      else if (wrong.length === 1) feedback = "1 letter needs a change.";
      else feedback = `${wrong.length} letters need changes.`;
    } else if (m.checked === m.total) {
      const correct = { square: "Letter", word: "Word", puzzle: "Puzzle" };
      feedback = `${correct[m.scope]} correct!`;
    } else {
      feedback = "All entered letters are correct.";
    }
    checkResult.textContent = feedback;
    paint();
  }

  function word() {
    return index?.words[direction][cell];
  }
  function send(m) {
    if (connected && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(m));
      return true;
    }
    return false;
  }
  function players() {
    const count = peers.size + 1;
    el("players").textContent = connected
      ? count + (count === 1 ? " player" : " players")
      : "Reconnecting";
  }
  function clueFor(word) {
    return clueText?.[word.direction]?.[word.number] || "";
  }
  function renderClueLists() {
    activeRow = null;
    clueRows.clear();
    el("Across").replaceChildren();
    el("Down").replaceChildren();
    let missing = 0;
    for (const entry of index.entries) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      const numeral = document.createElement("b");
      const body = document.createElement("span");
      const text = clueFor(entry);
      if (!text) missing++;
      numeral.textContent = entry.number;
      body.textContent = text || "See original PDF";
      button.append(numeral, body);
      button.onclick = () => {
        select(entry.cells[0], entry.direction);
        grid.focus({ preventScroll: true });
      };
      item.append(button);
      el(entry.direction).append(item);
      clueRows.set(entry, button);
    }
    const notice = el("clue-notice");
    notice.hidden = !missing;
    notice.textContent = !clueText
      ? "Reading clues from the room PDF…"
      : "Some clue text could not be extracted. Open the PDF to read it.";
  }
  function highlightClue(current) {
    const row = clueRows.get(current);
    if (activeRow === row) return;
    activeRow?.removeAttribute("aria-current");
    activeRow = row;
    if (!row) return;
    row.setAttribute("aria-current", "true");
    // Scroll just this list. A change of word should never shift the board.
    const list = el(current.direction);
    const itemBounds = row.getBoundingClientRect();
    const listBounds = list.getBoundingClientRect();
    if (itemBounds.top < listBounds.top)
      list.scrollTop += itemBounds.top - listBounds.top;
    else if (itemBounds.bottom > listBounds.bottom)
      list.scrollTop += itemBounds.bottom - listBounds.bottom;
  }
  async function loadRoomClues() {
    const { openPDF } = await import("./pdf.mjs");
    const doc = await openPDF({ url: api + "/pdf" });
    try {
      const items = await readClueItems(await doc.getPage(board.page));
      return extractClues(items, board.bounds, index.entries);
    } finally {
      await doc.destroy();
    }
  }
  function paint() {
    if (!board) return;
    const current = word(),
      active = new Set(current?.cells || [cell]);
    const remote = new Set(
      [...peers.values()].filter(Boolean).map((p) => p.cell),
    );
    let filled = 0;
    for (let i = 0; i < grid.children.length; i++) {
      const sq = grid.children[i],
        value = board.letters[i],
        key = String(i),
        wrong = incorrect.get(key) === value || autoIncorrect.get(key) === value;
      sq.classList.toggle("word", active.has(i));
      sq.classList.toggle("selected", i === cell);
      sq.classList.toggle("remote", remote.has(i));
      sq.classList.toggle("incorrect", wrong);
      if (wrong) sq.setAttribute("aria-invalid", "true");
      else sq.removeAttribute("aria-invalid");
      sq.lastElementChild.textContent = value;
      if (value) filled++;
    }
    grid.setAttribute("aria-activedescendant", "cell-" + cell);
    el("active").textContent = current
      ? current.number + " " + direction
      : "Single square";
    el("active-text").textContent = current
      ? clueFor(current) || (clueText ? "See original PDF" : "")
      : "";
    for (const [entry, button] of clueRows) {
      const filled = isEntryFilled(entry, board.letters);
      button.classList.toggle("filled", filled);
      if (filled) button.setAttribute("aria-description", "All squares filled");
      else button.removeAttribute("aria-description");
    }
    highlightClue(current);
    el("toggle").disabled = !index.words[otherDirection()][cell];
    checkWord.disabled = !current;
    const open = board.blocks.replaceAll("#", "").length;
    el("progress").textContent = filled + " / " + open + " filled";
  }
  function select(i, dir = direction) {
    if (!board || board.blocks[i] !== ".") return;
    cell = i;
    direction = dir;
    if (!index.words[direction][i] && index.words[otherDirection()][i])
      direction = otherDirection();
    send({ type: "cursor", cell, direction });
    paint();
  }
  function switchDirection() {
    select(cell, otherDirection());
    grid.focus({ preventScroll: true });
  }
  el("toggle").onclick = switchDirection;
  grid.onclick = (e) => {
    const sq = e.target.closest(".square");
    if (!sq || sq.classList.contains("black")) return;
    const i = Number(sq.dataset.i);
    select(i, i === cell ? otherDirection() : direction);
    grid.focus({ preventScroll: true });
  };
  function edit(i, value) {
    if (!send({ type: "edit", cell: i, value })) {
      toast("Reconnecting. Typing resumes when the host is back.");
      return false;
    }
    // Local feedback is provisional. The next server event is authoritative.
    clearCheckedCell(i, value);
    board.letters[i] = value;
    paint();
    return true;
  }
  grid.onkeydown = (e) => {
    if (!board || e.ctrlKey || e.altKey || e.metaKey) return;
    const cells = word()?.cells || [cell],
      pos = cells.indexOf(cell);
    if (e.key === "Tab") {
      const next = adjacentUnfinishedEntry(
        index.entries,
        word(),
        e.shiftKey ? -1 : 1,
        board.letters,
      );
      if (next) {
        e.preventDefault();
        select(next.cells[0], next.direction);
      }
      return;
    }
    if (e.key === "Escape") {
      el("original").focus();
      return;
    }
    if (/^[a-z]$/i.test(e.key)) {
      e.preventDefault();
      if (edit(cell, e.key.toUpperCase()) && pos + 1 < cells.length)
        select(cells[pos + 1]);
      return;
    }
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      switchDirection();
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      const dest =
        e.key === "Backspace" && !board.letters[cell] && pos > 0
          ? cells[pos - 1]
          : cell;
      if (edit(dest, "") && dest !== cell) select(dest);
      return;
    }
    const movement = {
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
    }[e.key];
    if (!movement) return;
    e.preventDefault();
    const [dy, dx] = movement;
    let row = Math.floor(cell / board.cols) + dy,
      col = (cell % board.cols) + dx;
    while (row >= 0 && row < board.rows && col >= 0 && col < board.cols) {
      const next = row * board.cols + col;
      if (board.blocks[next] === ".") {
        select(next, dx ? "Across" : "Down");
        break;
      }
      row += dy;
      col += dx;
    }
  };
  function receive(m) {
    if (stop) return;
    switch (m.type) {
      case "ended":
        endRoom();
        break;
      case "snapshot": {
        const first = !board;
        board = m.board;
        hasSolution = m.hasSolution;
        incorrect.clear();
        autoIncorrect.clear();
        checkResult.textContent = "";
        self = m.self;
        peers = new Map(Object.entries(m.peers));
        index = indexGrid(board.blocks, board.rows, board.cols);
        drawBoard(grid, board.rows, board.cols, board.blocks, index.numbers);
        Array.from(grid.children).forEach((s, i) => (s.id = "cell-" + i));
        el("room-title").textContent = board.title;
        document.title = board.title + " · Crossplay";
        el("room-meta").textContent =
          board.rows +
          " × " +
          board.cols +
          " crossword · Ends when the host stops the server";
        connected = true;
        updateSolutionControls();
        if (autoCheck && hasSolution) send({ type: "auto-check", enabled: true });
        retry = 350;
        clueText = board.clues || clueText;
        renderClueLists();
        if (!board.clues && !legacyLoad) {
          legacyLoad = loadRoomClues()
            .then((clues) => {
              clueText = clues;
            })
            .catch(() => {
              clueText = {};
              legacyLoad = null;
            })
            .finally(() => {
              if (stop) return;
              renderClueLists();
              paint();
            });
        }
        select(first ? board.blocks.indexOf(".") : cell);
        players();
        if (first) grid.focus({ preventScroll: true });
        break;
      }
      case "solution-ready":
        hasSolution = true;
        updateSolutionControls();
        break;
      case "checked":
        if (m.available) showCheck(m);
        break;
      case "auto-checked":
        if (autoCheck) {
          autoIncorrect = new Map(Object.entries(m.incorrect));
          paint();
        }
        break;
      case "edit":
        clearCheckedCell(m.cell, m.value);
        board.letters[m.cell] = m.value;
        if (autoCheck && m.wrong) autoIncorrect.set(String(m.cell), m.value);
        paint();
        break;
      case "cursor":
        if (m.id !== self) {
          peers.set(m.id, m);
          paint();
        }
        break;
      case "join":
        if (m.id !== self && !peers.has(m.id)) peers.set(m.id, null);
        players();
        break;
      case "leave":
        peers.delete(m.id);
        players();
        paint();
        break;
      case "error":
        toast(m.message);
        ws.close();
        break;
    }
  }
  function endRoom() {
    stop = true;
    document.removeEventListener("pointerdown", closeCheckOnOutsideClick);
    clearTimeout(tunnelTimer);
    connected = false;
    clearTimeout(retryTimer);
    clearInterval(heartbeat);
    clearTimeout(watchdog);
    ws?.close();
    board = null;
    index = null;
    clueText = null;
    peers.clear();
    clueRows.clear();
    grid.replaceChildren();
    document.title = "Room ended · Crossplay";
    app.innerHTML = `<section class="panel"><h1>Room ended</h1>
      <p>Start a new room on the host to play again.</p>
      <a class="back" href="/">Puzzle desk</a></section>`;
  }

  async function reconnect() {
    if (stop) return;
    // After an abrupt stop, the next host process can confirm the room expired.
    try {
      const response = await fetch(api + "/links", {
        method: "HEAD",
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
      if (stop) return;
      if (response.status === 404) {
        endRoom();
        return;
      }
    } catch {
      // An unreachable host may just be a temporary Wi-Fi interruption.
    }
    connect();
  }
  function connect() {
    if (stop) return;
    ws = new WebSocket(
      (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        api +
        "/live",
    );
    const stillAlive = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => ws.close(), 55000);
    };
    ws.onopen = () => {
      stillAlive();
      heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"ping"}');
      }, 15000);
    };
    ws.onmessage = (e) => {
      stillAlive();
      receive(JSON.parse(e.data));
    };
    ws.onclose = () => {
      clearInterval(heartbeat);
      clearTimeout(watchdog);
      connected = false;
      if (stop) return;
      updateSolutionControls();
      peers.clear();
      players();
      paint();
      if (!stop) {
        retryTimer = setTimeout(reconnect, retry);
        retry = Math.min(5000, retry * 2);
      }
    };
  }
  window.addEventListener("pagehide", () => {
    stop = true;
    clearTimeout(tunnelTimer);
    clearTimeout(retryTimer);
    ws?.close();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
  connect();
}
