import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App.tsx";

const HTML = '<img src=x onerror="alert(1)"><b>bold</b>';
const source = (text: string) => ({ source: "event", morning: "2026-05-30", timestamp: "2026-05-30T00:45:00+08:00", type: "note", room: "309", guest: null, status: "pending", text, context: false });
const handover = (morningDate: string, change = {}) => ({
  morningDate,
  items: [
    { text: `Deposit for ${morningDate}`, action: "Ask the guest", priority: "act", state: "still_open", flags: ["Date unclear"], refs: ["a"] },
    { text: "Old leak", action: null, priority: "fyi", state: "resolved_earlier", flags: [], refs: ["b"] },
  ],
  notItems: ["c"],
  sources: { a: source(HTML), b: { ...source("leak"), morning: "2026-05-28" }, c: source("Bye all") },
  warnings: [],
  ...change,
});
const reply = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
beforeEach(() => {
  history.replaceState(null, "", "/");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);
const pick = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

test("asks for a morning first, then shows loading and the handover", async () => {
  fetchMock.mockResolvedValue(reply(handover("2026-05-30")));
  render(<App />);
  expect(fetchMock).not.toHaveBeenCalled();
  pick("Sat 30 May");
  screen.getByText(/Preparing the handover/);
  await screen.findByText("Deposit for 2026-05-30");
  expect(screen.queryByText(/Preparing/)).toBeNull();
  screen.getByText("Act now (1)");
  screen.getByText("Date unclear");
  screen.getByText("Resolved on earlier nights (1)");
  const sent = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
  expect([sent.morningDate, sent.hotel.id, sent.events.length]).toEqual(["2026-05-30", "lumen-sg", 26]);
  expect(sent.proseText).toContain("保险箱");
});

test("shows source text containing HTML as plain text", async () => {
  fetchMock.mockResolvedValue(reply(handover("2026-05-30")));
  const { container } = render(<App />);
  pick("Sat 30 May");
  expect((await screen.findByText(HTML)).tagName).toBe("BLOCKQUOTE");
  expect(container.querySelector("img, b")).toBeNull();
});

test("keeps earlier issues in view when they have a doubt or an entry from tonight", async () => {
  const old = { action: null, priority: "fyi", state: "resolved_earlier" };
  fetchMock.mockResolvedValue(reply(handover("2026-05-30", { items: [
    { ...old, text: "Undated", flags: ["A source has no date"], refs: ["b"] },
    { ...old, text: "Still dry", flags: [], refs: ["b", "a"] },
    { ...old, text: "Settled", flags: [], refs: ["b"] },
  ] })));
  render(<App />);
  pick("Sat 30 May");
  await screen.findByText("For information (2)");
  screen.getByText("Resolved on earlier nights (1)");
  expect(screen.getByText("Settled").closest("details")).not.toBeNull();
  for (const text of ["Undated", "Still dry"]) expect(screen.getByText(text).closest("details")).toBeNull();
});

test("shows a failure with its reference, and retries", async () => {
  fetchMock.mockResolvedValueOnce(reply({ error: { code: "generation_failed", message: "Could not be generated." }, requestId: "r-1" }, 502));
  fetchMock.mockResolvedValueOnce(reply(handover("2026-05-29")));
  render(<App />);
  pick("Fri 29 May");
  await screen.findByText("Could not be generated. Reference: r-1");
  pick("Try again");
  await screen.findByText("Deposit for 2026-05-29");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("explains network errors and answers that are not JSON", async () => {
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  fetchMock.mockResolvedValueOnce(reply("<html>gateway timeout</html>", 504));
  fetchMock.mockResolvedValueOnce(reply("<html></html>", 200));
  render(<App />);
  pick("Fri 29 May");
  await screen.findByText("The server could not be reached.");
  pick("Try again");
  await screen.findByText("The server answered with status 504.");
  pick("Try again");
  await screen.findByText("The server sent an unreadable answer.");
});

test("a slow answer for another morning never replaces the current one", async () => {
  let finishFirst!: (r: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)));
  fetchMock.mockResolvedValueOnce(reply(handover("2026-05-30")));
  render(<App />);
  pick("Fri 29 May");
  pick("Sat 30 May");
  await screen.findByText("Deposit for 2026-05-30");
  finishFirst(reply(handover("2026-05-29")));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByText("Deposit for 2026-05-29")).toBeNull();
});

test("an empty handover shows its warning and never says all is clear", async () => {
  fetchMock.mockResolvedValue(reply({ morningDate: "2026-05-31", items: [], notItems: [], sources: {}, warnings: ["No input received; verify the feed."] }));
  history.replaceState(null, "", "/?morning=2026-05-31");
  render(<App />);
  await screen.findByText("No input received; verify the feed.");
  screen.getByText(/does not confirm that the night was quiet/);
});
