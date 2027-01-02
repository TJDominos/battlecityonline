import type { DirectoryActivity, DirectoryMatch, DirectoryRead, DirectoryView } from "./directory.js";
import { element, text } from "./hud.js";
import { renderPilotList, toggleText } from "./presence.js";

const ACTIVITY_MESSAGE = {
  loading: "Loading online players…",
  unavailable: "Online players are unavailable for this release.",
  denied: "You do not have access to online players.",
  retry: "Could not load online players. Try Refresh.",
  changed: "Could not load online players. Try Refresh.",
};

const MATCH_MESSAGE = {
  loading: "Loading public matches…",
  unavailable: "Public matches are unavailable for this release.",
  denied: "You do not have access to public matches.",
  retry: "Could not load public matches. Try Refresh.",
  changed: "The directory changed. Open the first page again.",
};

export function bindDirectoryActions(refresh: () => void, first: () => void, next: () => void): void {
  element("directory-refresh").addEventListener("click", refresh);
  element("directory-first").addEventListener("click", first);
  element("directory-next").addEventListener("click", next);
}

function renderActivity(activity: DirectoryRead<DirectoryActivity>): void {
  const count = element("lobby-online");
  text(element("lobby-pilots-title"), "Online players");
  count.setAttribute("aria-label", "Online player count");
  if (activity.status !== "ready") {
    text(count, "—");
    toggleText("lobby-empty-pilots", ACTIVITY_MESSAGE[activity.status]);
    renderPilotList("lobby-roster", []);
    return;
  }
  const { onlineCount, players } = activity.data;
  text(count, String(onlineCount));
  const message = onlineCount === 0 ? "No players online."
    : players.length === 0 ? "No public profiles available."
    : players.length < onlineCount ? `Showing ${players.length} of ${onlineCount} players.` : "";
  toggleText("lobby-empty-pilots", message);
  renderPilotList("lobby-roster", players.map(label => ({ label })));
}

function matchDetails({ occupancy, joinability }: DirectoryMatch): string {
  const count = occupancy === undefined ? "" : `${occupancy} ${occupancy === 1 ? "pilot" : "pilots"}`;
  const hint = joinability === "full" ? "Full" : joinability === "request" ? "Entry by request" : "";
  return [count, hint].filter(Boolean).join(" · ");
}

function renderMatches({ matches, canRefresh, onLaterPage, hasNext }: DirectoryView): void {
  const rows = matches.status === "ready" ? matches.data : [];
  renderPilotList("public-matches", rows.map(match => ({ label: match.label, status: matchDetails(match) })));
  const message = matches.status !== "ready" ? MATCH_MESSAGE[matches.status]
    : rows.length ? "" : onLaterPage ? "No more public matches on this page." : "No public matches.";
  toggleText("public-match-status", message);
  const first = element<HTMLButtonElement>("directory-first");
  first.hidden = !onLaterPage && matches.status !== "changed";
  first.disabled = matches.status === "loading";
  const next = element<HTMLButtonElement>("directory-next");
  next.hidden = !hasNext;
  next.disabled = matches.status === "loading";
  element<HTMLButtonElement>("directory-refresh").disabled = !canRefresh;
}

export function renderDirectory(view: DirectoryView): void {
  renderActivity(view.activity);
  renderMatches(view);
}
