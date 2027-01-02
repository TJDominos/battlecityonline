import { element, text } from "./hud.js";
import type { createPlatform } from "./platform.js";

function setupFullscreen(platform: ReturnType<typeof createPlatform>, close: () => void): void {
  const fullscreen = element<HTMLButtonElement>("fullscreen");
  const settingsStatus = element("settings-status");
  fullscreen.hidden = !platform.standalone || !document.fullscreenEnabled;
  fullscreen.addEventListener("click", async () => {
    fullscreen.disabled = true;
    const succeeded = document.fullscreenElement
      ? await document.exitFullscreen().then(() => true, () => false)
      : await platform.fullscreen();
    fullscreen.disabled = false;
    settingsStatus.hidden = succeeded;
    text(settingsStatus, succeeded ? "" : "Fullscreen is unavailable.");
    if (succeeded) close();
  });
  document.addEventListener("fullscreenchange", () => {
    text(fullscreen, document.fullscreenElement ? "Exit fullscreen" : "Fullscreen");
  });
}

function bindSettings(settings: HTMLDetailsElement, setVolume: (value: number) => void, refocus: () => void) {
  const volume = element<HTMLInputElement>("sound-effects");
  volume.addEventListener("input", () => setVolume(volume.valueAsNumber / Number(volume.max)));
  settings.addEventListener("keydown", event => event.stopPropagation());
  settings.addEventListener("toggle", () => {
    if (!settings.open && settings.contains(document.activeElement)) refocus();
  });
}

export function setupSettings(
  platform: ReturnType<typeof createPlatform>,
  save: () => Promise<void>,
  focusArena: () => void,
) {
  const settings = element<HTMLDetailsElement>("settings");
  const saveButton = element<HTMLButtonElement>("save-solo");
  const continueButton = element<HTMLButtonElement>("continue-solo");
  const saveStatus = element("save-status");
  const progressStatus = element("progress-status");
  let inMenu = true;
  let solo = false;
  let playing = false;
  let canSave = false;
  let canContinue = false;
  let saving = false;
  let progressMessage = "";

  function render(): void {
    saveButton.hidden = !solo || !playing;
    saveButton.disabled = !canSave || saving;
    continueButton.hidden = !inMenu || !canContinue;
    progressStatus.hidden = !inMenu || !progressMessage || progressMessage.startsWith("No ");
    saveStatus.hidden = !solo || !progressMessage;
    text(progressStatus, progressMessage);
    text(saveStatus, progressMessage);
  }

  const refocus = () => { if (!inMenu) focusArena(); };
  bindSettings(settings, platform.setVolume, refocus);
  setupFullscreen(platform, () => { settings.open = false; refocus(); });
  saveButton.addEventListener("click", async () => {
    if (!canSave || saving) return;
    saving = true;
    render();
    focusArena();
    try {
      await save();
    } finally {
      saving = false;
      render();
    }
  });

  return {
    close() { settings.open = false; },
    setRun(menu: boolean, isSolo: boolean, isPlaying: boolean) {
      inMenu = menu;
      solo = isSolo;
      playing = isPlaying;
      render();
    },
    showProgress(message: string, resumable: boolean, writable: boolean) {
      progressMessage = message;
      canContinue = resumable;
      canSave = writable;
      render();
    },
  };
}
