import { element, ROOM_TITLES, seatName, text } from "./hud.js";
import { readReplayPage, replayMessage } from "./replayApi.js";
import type { ReplayPage } from "./replayApi.js";
import type { ReplaySummary } from "./replayTypes.js";
import { ReplayView, replayTime } from "./replayView.js";
import { formatPoints, renderCoopScores } from "./scoreHud.js";
import { stageName } from "./stages.js";

const ENDED_AT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const OUTCOMES = { draw: "Draw", won: "Campaign won", lost: "Defense lost" } as const;

function result(summary: ReplaySummary): string {
  if (summary.winner) return summary.winner === "amber" ? "Amber wins" : "Cyan wins";
  return OUTCOMES[summary.outcome];
}

function duration(summary: ReplaySummary): string {
  return replayTime(summary.ticks + summary.pausedTicks);
}

function roster(summary: ReplaySummary): string {
  return summary.seats.map(seat => seatName(summary.mode, seat)).join(" · ");
}

function details(summary: ReplaySummary, teamLabel = "Team score"): string {
  if (summary.initialStage === null) return roster(summary);
  const first = summary.initialStage;
  const stage = first === summary.finalStage ? `Stage ${first} · ${stageName(first)}`
    : `Stages ${first}–${summary.finalStage} · ${stageName(first)}`;
  return `${stage} · ${teamLabel} ${formatPoints(summary.score)} pts`;
}

function recordEntry(summary: ReplaySummary, watch: (button: HTMLButtonElement) => void): HTMLLIElement {
  const row = document.createElement("li");
  const description = document.createElement("div");
  const heading = document.createElement("strong");
  heading.textContent = `${ROOM_TITLES[summary.mode]} · ${result(summary)}`;
  const ended = document.createElement("time");
  ended.dateTime = new Date(summary.endedAt).toISOString();
  ended.textContent = ENDED_AT.format(summary.endedAt);
  const meta = document.createElement("p");
  meta.append(ended, ` · ${duration(summary)}`);
  const pilots = document.createElement("p");
  pilots.textContent = details(summary);
  description.append(heading, meta, pilots);
  if (summary.coopScores) {
    const scores = document.createElement("dl");
    scores.className = "pilot-scores";
    scores.setAttribute("aria-label", "Final contributions");
    renderCoopScores(scores, summary.mode, summary.coopScores);
    description.append(scores);
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mode records-action";
  button.dataset.watch = summary.id;
  button.textContent = "Watch";
  button.setAttribute("aria-label", `Watch ${heading.textContent}, ${ended.textContent}`);
  button.addEventListener("click", () => watch(button));
  row.append(description, button);
  return row;
}

export class Records {
  private readonly dialog = element<HTMLDialogElement>("records-dialog");
  private readonly opener = element<HTMLButtonElement>("show-records");
  private readonly back = element<HTMLButtonElement>("records-close");
  private readonly title = element("records-title");
  private readonly status = element("records-status");
  private readonly catalog = element("records-catalog");
  private readonly list = element("records-list");
  private readonly player = element("replay-player");
  private readonly previous = element<HTMLButtonElement>("records-prev");
  private readonly next = element<HTMLButtonElement>("records-next");
  private readonly retry = element<HTMLButtonElement>("records-retry");
  private readonly pages: (string | null)[] = [null];
  private page?: ReplayPage;
  private request?: AbortController;
  private view?: ReplayView;
  private watchButton?: HTMLButtonElement;

  constructor(private readonly available: boolean) {
    this.opener.addEventListener("click", () => this.open());
    this.back.addEventListener("click", () => this.backOrClose());
    this.dialog.addEventListener("cancel", event => {
      event.preventDefault();
      this.backOrClose();
    });
    this.previous.addEventListener("click", () => {
      if (this.pages.length > 1) {
        this.pages.pop();
        void this.loadPage();
      }
    });
    this.next.addEventListener("click", () => {
      const cursor = this.page?.nextCursor;
      if (cursor) {
        this.pages.push(cursor);
        void this.loadPage();
      }
    });
    this.retry.addEventListener("click", () => void this.loadPage());
  }

  setBlocked(blocked: boolean): void {
    if (this.opener.disabled === blocked) return;
    this.opener.disabled = blocked;
    if (blocked && this.dialog.open) {
      this.close();
      element("lobby-title").focus({ preventScroll: true });
    }
  }

  private open(): void {
    if (this.opener.disabled || this.dialog.open) return;
    this.pages.length = 1;
    this.dialog.showModal();
    if (this.available) void this.loadPage();
    else {
      this.renderPage();
      text(this.status, "Records are available when this game is served by an Open Room host with replay support.");
    }
  }

  private async loadPage(): Promise<void> {
    this.request?.abort();
    const request = new AbortController();
    const cursor = this.pages.at(-1) ?? null;
    this.request = request;
    this.page = undefined;
    this.renderPage();
    text(this.status, "Loading records…");
    try {
      const page = await readReplayPage(cursor, request.signal);
      if (request.signal.aborted) return;
      this.request = undefined;
      this.page = page;
      this.renderPage();
      text(this.status, page.records.length ? `Page ${this.pages.length}` : "No completed battles yet.");
    } catch (error) {
      if (request.signal.aborted) return;
      this.request = undefined;
      this.renderPage();
      text(this.status, replayMessage(error));
      this.retry.hidden = false;
    }
  }

  private renderPage(): void {
    const page = this.page;
    if ([this.previous, this.next, this.retry].some(button => button === document.activeElement)) {
      this.status.focus({ preventScroll: true });
    }
    this.list.replaceChildren(...(page?.records ?? []).map(summary => recordEntry(summary, button => this.watch(summary, button))));
    this.list.setAttribute("aria-busy", String(!!this.request));
    this.previous.hidden = this.pages.length === 1 && !page?.nextCursor;
    this.next.hidden = this.previous.hidden;
    this.previous.disabled = this.pages.length === 1 || !!this.request;
    this.next.disabled = !page?.nextCursor;
    this.retry.hidden = true;
  }

  private watch(summary: ReplaySummary, button: HTMLButtonElement): void {
    this.watchButton = button;
    this.catalog.hidden = true;
    this.player.hidden = false;
    text(this.title, `${ROOM_TITLES[summary.mode]} replay`);
    text(element("replay-result"), `${result(summary)} · ${details(summary, "Final team score")}`);
    text(this.back, "Back to records");
    this.back.focus({ preventScroll: true });
    this.dialog.scrollTop = 0;
    this.view = new ReplayView(summary);
  }

  private backOrClose(): void {
    if (!this.view) {
      this.close();
      return;
    }
    const opener = this.watchButton;
    this.closePlayer();
    opener?.focus();
  }

  private closePlayer(): void {
    this.view?.close();
    this.view = undefined;
    this.watchButton = undefined;
    this.player.hidden = true;
    this.catalog.hidden = false;
    text(this.title, "Records");
    text(this.back, "Close");
  }

  close(): void {
    if (!this.dialog.open) return;
    this.request?.abort();
    this.request = undefined;
    this.closePlayer();
    this.dialog.close();
    if (!this.opener.disabled) this.opener.focus({ preventScroll: true });
  }
}
