export const app = document.querySelector("#app");
export const el = (id) => document.getElementById(id);
const paths = {
  upload:
    '<path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  file: '<path d="M6 3h8l5 5v13H6zM14 3v6h5M9 13h7m-7 4h5"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  back: '<path d="M20 12H5m6-6-6 6 6 6"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  folder: '<path d="M3 7V5h7l2 3h9v11H3z"/>',
  link: '<path d="m9 15 6-6m-4-3 2-2a5 5 0 0 1 7 7l-3 3m-4 4-2 2a5 5 0 0 1-7-7l3-3"/>',
  book: '<path d="M2.5 5c4-1 7-.5 9.5 1.5 2.5-2 5.5-2.5 9.5-1.5v14c-4-1-7-.5-9.5 1.5C9.5 18.5 6.5 18 2.5 19zM12 6.5v14"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  swap: '<path d="M3 7h14l-3-3m3 3-3 3M21 17H7l3-3m-3 3 3 3"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  mouse: '<path d="m5 3 15 10-7 1-3 7z"/>',
};
export function icon(name, size = 18) {
  return (
    '<svg aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    paths[name] +
    "</svg>"
  );
}
let toastTimer;
export function toast(message) {
  el("toast").textContent = message;
  el("toast").classList.add("shown");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el("toast").classList.remove("shown"), 3600);
}
export function modal(title, body) {
  const d = document.createElement("dialog");
  d.innerHTML =
    '<div class="modal-head"><h2></h2><button aria-label="Close" class="icon-button">' +
    icon("close") +
    '</button></div><div class="modal-body"></div>';
  d.querySelector("h2").textContent = title;
  d.querySelector(".modal-body").append(body);
  d.querySelector("button").onclick = () => d.close();
  d.addEventListener("click", (e) => {
    if (e.target === d) d.close();
  });
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
}
export function showHelp() {
  const body = document.createElement("div");
  body.innerHTML = `
    <ol class="instructions">
      <li>
        <b>Choose a crossword from the <a href="https://www.xwordinfo.com/Calendar" target="_blank" rel="noopener noreferrer">XWord Info calendar</a>.</b>
        Upload its PDF or paste the direct PDF link on the host computer.
      </li>
      <li>
        <b>Review the grid.</b>
        Adjust the outline, dimensions, or black squares before creating your room.
      </li>
      <li>
        <b>Invite your friend.</b>
        Share the room link with someone on the same Wi-Fi. Both players can type and read the original clues.
      </li>
    </ol>
    <h3>At the board</h3>
    <dl class="shortcuts">
      <dt>Move</dt>
      <dd>Arrow keys</dd>
      <dt>Change direction</dt>
      <dd>Space or click again</dd>
      <dt>Next / previous unfinished clue</dt>
      <dd>Tab / Shift+Tab</dd>
      <dt>Leave the board</dt>
      <dd>Escape</dd>
      <dt>Erase a letter</dt>
      <dd>Backspace / Delete</dd>
    </dl>
    `;
  modal("How to play", body);
}
export function drawBoard(node, rows, cols, blocks, numbers) {
  node.replaceChildren();
  node.style.setProperty("--cols", cols);
  node.style.setProperty("--rows", rows);
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < blocks.length; i++) {
    const square = document.createElement("div");
    square.className = "square" + (blocks[i] === "#" ? " black" : "");
    square.dataset.i = i;
    square.setAttribute("role", "gridcell");
    const row = Math.floor(i / cols) + 1;
    const col = (i % cols) + 1;
    const label = blocks[i] === "#" ? ", black square" : "";
    square.setAttribute("aria-label", `Row ${row}, column ${col}${label}`);
    if (numbers[i]) {
      const n = document.createElement("small");
      n.textContent = numbers[i];
      square.append(n);
    }
    const letter = document.createElement("span");
    letter.className = "letter";
    square.append(letter);
    fragment.append(square);
  }
  node.append(fragment);
}
