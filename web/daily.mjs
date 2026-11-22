const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function dailyPDFURL(date) {
  const [year, month, day] = date.split("-");
  return (
    "https://www.nytimes.com/svc/crosswords/v2/puzzle/print/" +
    months[Number(month) - 1] +
    day +
    year.slice(-2) +
    ".pdf"
  );
}

export function nextDate(date) {
  const day = new Date(date + "T00:00:00Z");
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

export async function fetchPDFFile(url) {
  const response = await fetch("/api/pdf-link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  if (!response.ok) {
    throw Error(
      (await response.text()).trim() || "Could not download the PDF.",
    );
  }
  const name = decodeURIComponent(
    response.headers.get("X-PDF-Name") || "Crossword.pdf",
  );
  return new File([await response.blob()], name, { type: "application/pdf" });
}

// The print date appears directly below the right edge of the main grid.
export function printDate(items, grid) {
  const { x, y, w, h } = grid;
  const dates = items.flatMap((item) => {
    if (
      item.pageX < x + w - 0.15 ||
      item.pageX > x + w + 0.03 ||
      item.pageY < y + h - 0.005 ||
      item.pageY > y + h + 0.045
    )
      return [];
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(item.text);
    if (!match) return [];
    const [, month, day, year] = match;
    const fullYear =
      year.length === 4
        ? Number(year)
        : Number(year) + (Number(year) >= 93 ? 1900 : 2000);
    const iso = [fullYear, month.padStart(2, "0"), day.padStart(2, "0")].join(
      "-",
    );
    const date = new Date(iso + "T00:00:00Z");
    return !Number.isNaN(date.valueOf()) &&
      date.toISOString().slice(0, 10) === iso
      ? [iso]
      : [];
  });
  return dates.length === 1 ? dates[0] : "";
}
