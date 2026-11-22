import { app, el, icon, showHelp } from "./ui.mjs";

import { dailyPDFURL, fetchPDFFile } from "./daily.mjs";

document.querySelector("#help").onclick = showHelp;

async function home() {
  const res = await fetch("/api/home");
  if (!res.ok)
    throw Error("Could not load the puzzle desk. Refresh to try again.");
  const info = await res.json();
  app.innerHTML = `
    <div class="desk">
      <section class="upload-panel">
        <h1>Start a room</h1>
        <form id="daily-form" class="pdf-link-form daily-form">
          <label for="daily-date">Daily crossword</label>
          <div><input id="daily-date" type="date" min="1993-01-01" max="2092-12-31" required />
          <button id="open-day" class="primary">Open puzzle</button></div>
        </form>
        <p id="file-error" class="error" role="alert"></p>
        <a id="daily-source" class="small-link" target="_blank" rel="noopener noreferrer" hidden>Open PDF on NYT to download</a>
        <div id="drop" class="drop">
          <button class="primary" id="choose">${icon("upload", 16)} Choose PDF</button>
          <small>or drop a PDF here · 32 MB max</small>
        </div>
        <input id="file" hidden type="file" accept="application/pdf,.pdf" />
        <form id="pdf-link-form" class="pdf-link-form">
          <label for="pdf-link">Or paste a PDF link</label>
          <div><input id="pdf-link" type="url" placeholder="https://…" required />
          <button class="primary" id="open-link">Open link</button></div>
        </form>
      </section>
      <section class="active-rooms" aria-labelledby="rooms-title" ${info.rooms.length ? "" : "hidden"}>
        <h2 id="rooms-title">Active rooms</h2>
        <div id="recent"></div>
      </section>
    </div>
    `;
  const recent = el("recent");
  if (!info.host) {
    app.querySelector(".upload-panel").innerHTML =
      "<h1>Join a room</h1><p>Open the room link from your host.</p>";
  } else {
    const file = el("file"),
      drop = el("drop");
    const choose = el("choose"),
      openLink = el("open-link"),
      linkInput = el("pdf-link");
    const dateInput = el("daily-date"),
      openDay = el("open-day");
    const today = new Date();
    dateInput.value = new Date(
      today.getTime() - today.getTimezoneOffset() * 60000,
    )
      .toISOString()
      .slice(0, 10);
    const open = async (getFile, button, loading, date = "") => {
      if (choose.disabled) return;
      const label = button.innerHTML;
      choose.disabled = openLink.disabled = openDay.disabled = true;
      el("daily-source").hidden = true;
      button.textContent = loading;
      el("file-error").textContent = "";
      try {
        const pdf = await getFile();
        if (
          pdf.size > 32 * 1024 * 1024 ||
          !(/\.pdf$/i.test(pdf.name) || pdf.type === "application/pdf")
        ) {
          throw Error("Choose a PDF file up to 32 MB.");
        }
        const { startImport } = await import("./import.mjs");
        await startImport(pdf, date);
      } catch (e) {
        const link = linkInput.value;
        if (!el("file-error")) await home();
        el("pdf-link").value = link;
        el("file-error").textContent = e.message || "Could not open this PDF.";
        if (date) {
          el("daily-date").value = date;
          el("daily-source").href = dailyPDFURL(date);
          el("daily-source").hidden = false;
        }
      } finally {
        choose.disabled = openLink.disabled = openDay.disabled = false;
        button.innerHTML = label;
        file.value = "";
      }
    };
    const select = (f) => {
      if (f) return open(() => f, choose, "Opening…");
    };
    el("daily-form").onsubmit = (e) => {
      e.preventDefault();
      const date = dateInput.value;
      return open(
        () => fetchPDFFile(dailyPDFURL(date)),
        openDay,
        "Fetching…",
        date,
      );
    };
    dateInput.onchange = () => {
      el("daily-source").hidden = true;
    };
    el("pdf-link-form").onsubmit = (e) => {
      e.preventDefault();
      return open(
        () => fetchPDFFile(linkInput.value.trim()),
        openLink,
        "Fetching…",
      );
    };
    el("choose").onclick = () => file.click();
    file.onchange = () => select(file.files[0]);
    drop.ondragover = (e) => {
      e.preventDefault();
      drop.classList.add("dragging");
    };
    drop.ondragleave = () => drop.classList.remove("dragging");
    drop.ondrop = (e) => {
      e.preventDefault();
      drop.classList.remove("dragging");
      select(e.dataTransfer.files[0]);
    };
  }
  for (const r of info.rooms) {
    const a = document.createElement("a");
    a.className = "recent";
    a.href = "/r/" + r.id;
    a.innerHTML = "<div><strong></strong><small></small></div>" + icon("arrow");
    a.querySelector("strong").textContent = r.title;
    a.querySelector("small").textContent =
      r.rows +
      " × " +
      r.cols +
      " · " +
      new Date(r.updated).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      });
    recent.append(a);
  }
}
try {
  if (location.pathname.startsWith("/r/")) {
    const { solve } = await import("./solve.mjs");
    await solve(location.pathname.split("/")[2]);
  } else await home();
} catch (e) {
  app.textContent = e.message;
}
