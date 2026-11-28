# Cowordinate architecture

Cowordinate runs as one Go process on the host’s computer. It serves the browser app, keeps rooms in memory, and synchronizes each room over WebSockets. Both players connect to the same process, whether they join over Wi-Fi or through a Cloudflare Quick Tunnel.

## Components

| Files | Responsibility |
| --- | --- |
| [`main.go`](main.go) | Embeds and serves the browser assets, creates rooms, and serves each room’s PDF and LAN links. |
| [`room.go`](room.go) | Owns the board, tracks connected players and their cursors, and broadcasts changes. |
| [`pdf_link.go`](pdf_link.go), [`solution.go`](solution.go), [`tunnel.go`](tunnel.go) | Download public PDFs, validate and check answers, and manage the optional internet link. |
| [`web/app.mjs`](web/app.mjs), [`web/import.mjs`](web/import.mjs) | Handle PDF selection, the editable import preview, and room creation. |
| [`web/pdf.mjs`](web/pdf.mjs), [`web/grid.mjs`](web/grid.mjs), [`web/clues.mjs`](web/clues.mjs) | Render with PDF.js, detect and number the grid, and extract clue text. |
| [`web/solve.mjs`](web/solve.mjs), [`web/answer.mjs`](web/answer.mjs) | Render the shared board and clue lists, handle reconnects, and read the next day’s answer grid. |

## From PDF to room

1. The host opens Cowordinate on localhost and chooses a New York Times printable crossword PDF from the [XWord Info calendar](https://www.xwordinfo.com/Calendar). They can upload it, paste a public direct PDF URL, or select a date. The date picker builds the NYT print URL in [`web/daily.mjs`](web/daily.mjs). A URL import goes through `POST /api/pdf-link`. If NYT requires sign-in, the host can download and upload the file.
2. PDF.js renders the selected page and reads its text positions in the host’s browser. Grid detection searches for repeated horizontal and vertical lines, measures spacing on each axis independently, and samples cell interiors for black squares. Candidates score higher when they cover a large area and have clean open cells. This favors the current blank grid over the smaller filled answer grid.
3. The host can redraw the grid rectangle, change the dimensions, and flip individual squares. The browser uses the resulting grid to assign standard Across and Down numbers in row-major order. It uses the PDF text positions and expected clue numbers to assemble the two clue lists.
4. `POST /api/rooms` receives the original PDF and the confirmed puzzle metadata as multipart form data. The metadata includes the title, page, dimensions, normalized grid bounds, a row-major mask (`.` for open and `#` for blocked), clues, and the date when known. Go validates the submission, initializes all letters to empty, and returns a room ID. Players open `/r/{id}` to solve and can still open the original PDF from the room.

## Live board and cursors

```mermaid
sequenceDiagram
    participant A as Player A
    participant S as Go host
    participant B as Player B
    A->>S: Connect or reconnect
    S-->>A: Current board and cursors
    B->>S: Connect or reconnect
    S-->>B: Current board and cursors
    A->>S: Edit a cell
    Note over S: Validate and apply under the room lock
    S-->>A: Broadcast applied edit
    S-->>B: Broadcast applied edit
```

- Both browsers open `/api/rooms/{id}/live`. The initial `snapshot` gives each connection the current board, its own peer ID, other cursors, and answer-check availability. The room lock and per-client send queues preserve the order of snapshots and edits. Each client has a bounded queue so a slow connection does not block the room.
- An `edit` carries a cell index and a single uppercase letter or an empty string for deletion. It can also carry `next`, the sender’s new cell and direction, so typing a letter and advancing is one message. The browser shows its edit immediately after sending. The Go server validates the cell, value, and `next`, then broadcasts the applied value to everyone, including the sender. When `next` is valid, the broadcast also carries the sender’s ID and new cursor. The last edit the server applies to a cell wins.
- A `cursor` message shares the player’s selected cell and direction with the other players. The server does not echo it to the sender. Each browser keeps its own selection when remote edits arrive. The active word determines which clue is highlighted. Filled clues turn gray, and Tab or Shift+Tab skips them. While a word has blanks, typing jumps past filled squares to the next blank. Once the word is full, it advances one square at a time and skips locked squares.
- During a disconnect, the browser keeps the board visible and retries the WebSocket. Editing resumes after the server sends a fresh snapshot. Refreshing or joining late follows the same snapshot path.

## Answer checking

The host can load the next day’s printable PDF automatically or upload it in the room. The browser verifies the print date, locates the grid under **Answer to Previous Puzzle**, and matches its dimensions and PDF text to the original block mask. Every open cell must have a single letter.

The host submits the extracted key to `PUT /api/rooms/{id}/solution`. Go validates the mask, keeps the first valid key in memory, and tells players checking is available. When a player sends `check` over the WebSocket, the server compares the shared board and returns the checked count and incorrect cell positions with their current values to that player. The answer key stays on the server during play.

Each correct letter a check finds is locked. The server marks it in the board's `correct` list and broadcasts `confirmed` with those cells to every player, and each board shows a green check on them. Auto-check also locks letters while any player has it on: turning it on locks the correct letters already entered, and later correct letters lock as they are typed. The server rejects edits to locked cells and returns the current letter to the sender to undo its provisional edit.

## Access and room lifetime

- **Same Wi-Fi.** The Go server serves a room link using the host’s LAN address. Opening the app on the host’s loopback address enables room creation, PDF URL downloads, solution uploads, and tunnel controls. The URL downloader limits PDF size and checks the resolved address of each connection, including redirects, so imports use public destinations.
- **Different networks.** The host can start `cloudflared` from the room page. The Quick Tunnel points to a separate loopback listener whose routes serve browser assets and guest access to that one room. Anyone with the generated HTTPS URL can join. Stopping the tunnel closes internet access while the LAN room stays available.
- **Shutdown.** The Go process holds the PDF bytes, puzzle metadata, letters, optional answer key, and live connections. Stopping the server expires its rooms and links. Restarting starts with an empty room registry.
