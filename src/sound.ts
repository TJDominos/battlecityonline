import { MAX_PICKUP_TICKS } from "./model.js";
import type { State, Tank } from "./model.js";

interface Cue {
  waveform: OscillatorType;
  frequency: number;
  endFrequency: number;
  duration: number;
  level: number;
}

const FIRE: Cue = { waveform: "square", frequency: 145, endFrequency: 54, duration: 0.055, level: 0.065 };
const HIT: Cue = { waveform: "triangle", frequency: 90, endFrequency: 35, duration: 0.09, level: 0.16 };
const PICKUP: Cue = { waveform: "sine", frequency: 340, endFrequency: 700, duration: 0.12, level: 0.13 };
const ATTACK_SECONDS = 0.005;
const SILENCE = 0.001;

type Frame = Pick<State, "mode" | "tick">;

function hasFired(before: readonly Tank[], after: readonly Tank[]): boolean {
  return after.some(tank => {
    const prior = before.find(other => other.id === tank.id);
    return prior !== undefined && prior.lives === tank.lives && tank.cooldown > prior.cooldown;
  });
}

function playCue(context: AudioContext, destination: GainNode, cue: Cue, start: number): void {
  const oscillator = context.createOscillator();
  const envelope = context.createGain();
  const end = start + cue.duration;
  oscillator.type = cue.waveform;
  oscillator.frequency.setValueAtTime(cue.frequency, start);
  oscillator.frequency.exponentialRampToValueAtTime(cue.endFrequency, end);
  envelope.gain.setValueAtTime(SILENCE, start);
  envelope.gain.linearRampToValueAtTime(cue.level, start + ATTACK_SECONDS);
  envelope.gain.exponentialRampToValueAtTime(SILENCE, end);
  oscillator.connect(envelope).connect(destination);
  oscillator.onended = () => {
    oscillator.disconnect();
    envelope.disconnect();
  };
  oscillator.start(start);
  oscillator.stop(end);
}

export function createSound(initiallyMuted: boolean) {
  let context: AudioContext | undefined;
  let output: GainNode | undefined;
  let volume = 1;
  let muted = initiallyMuted;
  let lastFrame: Frame | undefined;
  const playingUntil = new Map<Cue, number>();

  function updateGain(): void {
    if (output) output.gain.value = muted ? 0 : volume;
  }

  function emit(cue: Cue): void {
    if (!context || !output || context.state !== "running" || muted || volume === 0) return;
    const now = context.currentTime;
    if (now < (playingUntil.get(cue) ?? 0)) return;
    playCue(context, output, cue, now);
    playingUntil.set(cue, now + cue.duration);
  }

  return {
    unlock(): void {
      if ((navigator.userActivation && !navigator.userActivation.hasBeenActive) || !window.AudioContext) return;
      if (!context) {
        try {
          context = new AudioContext();
          output = context.createGain();
          updateGain();
          output.connect(context.destination);
        } catch {
          return;
        }
      }
      if (context.state === "suspended") void context.resume().catch(() => {});
    },
    setMuted(value: boolean): void {
      muted = value;
      updateGain();
    },
    setVolume(value: number): void {
      if (!Number.isFinite(value)) return;
      volume = Math.max(0, Math.min(1, value));
      updateGain();
    },
    play(previous: State, next: State): void {
      if (lastFrame?.mode === next.mode && next.tick > 0 && next.tick <= lastFrame.tick) return;
      lastFrame = { mode: next.mode, tick: next.tick };
      if (previous.mode !== next.mode || next.tick !== previous.tick + 1 || previous.phase !== "playing") return;
      if (hasFired(previous.players, next.players) || hasFired(previous.enemies, next.enemies)) emit(FIRE);
      if (next.effects.length > previous.effects.filter(effect => effect.ttl > 1).length) emit(HIT);
      if (next.players.some(tank => tank.pickupKind && tank.pickupTicks === MAX_PICKUP_TICKS)) emit(PICKUP);
    },
  };
}
