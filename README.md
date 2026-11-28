# Cowordinate

Cowordinate lets you and a friend solve a New York Times crossword together in your browsers. One person hosts a room. Both players see letter edits and each other’s cursors live.

## Required crossword PDFs

**Choose a puzzle from the [XWord Info calendar](https://www.xwordinfo.com/Calendar) and use its New York Times printable crossword PDF.** Cowordinate reads the grid and clues from that print layout. A link to the online solver or a screenshot of the puzzle will not work. NYT may require you to sign in with a Games subscription to download the PDF.

## Set up and play

The host needs Git and Go 1.24 or newer. Both players need a browser. The Go dependencies and browser assets are included in the repo.

```sh
git clone https://github.com/rohanjones1/Cowordinate.git
cd Cowordinate
go run .
```

1. On the host computer, open [http://localhost:8080](http://localhost:8080).
2. Select the date under **Daily crossword** to try loading its PDF. If NYT requires sign-in, download the PDF through the calendar and use **Choose PDF**. A public direct PDF URL also works. The file limit is 32 MB.
3. Review the detected grid and clues. If the grid is off, drag an outline around it in the PDF preview, confirm the dimensions, and click any squares you need to flip between open and blocked. Choose **Create room**.
4. Click **Copy link** and send the room link to your friend on the same Wi-Fi. To play on one computer, open the room in a second browser tab. Keep the host terminal running while you play.

Click a square or a clue to start typing. Press **Tab** or **Shift+Tab** to move between unfinished clues, and press **Space** to switch between Across and Down. Filled clues turn gray. When the next day’s PDF is available, Cowordinate can read its **Answer to Previous Puzzle** grid to enable the **Check** menu. Check the selected square, the highlighted word, or the entire puzzle, or turn on **Auto-check** to mark errors as either player types. Check marks are visible only to the player who requested them. If automatic loading fails, use the room’s upload button to add that PDF. Answer checking requires a matching grid with one letter per square.

## Play from different networks

Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) on the host and make sure it’s on your PATH. On macOS with Homebrew, run `brew install cloudflared`. Open the room on localhost, click **Create internet link**, and share the generated HTTPS link. Anyone with that link can join the room. Use **Stop internet sharing** to close the tunnel.

## Room lifetime

Rooms, PDFs, and progress live in the host’s memory. Players can refresh or rejoin while the server runs. Press **Ctrl+C** in the host terminal to end all rooms and expire their links.

If port 8080 is in use, start the host with `go run . -port 9090` and open [http://localhost:9090](http://localhost:9090).

## Development

Run `go test -race ./...` for the server tests and `node --test tests/*.test.mjs` for the browser logic tests.

See [Cowordinate architecture](architecture.md) for the import pipeline, room protocol, and sharing routes.
