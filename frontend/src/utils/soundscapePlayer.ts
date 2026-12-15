import { useEffect, useState } from "react";

export type SoundscapeType =
  | "rain"
  | "lofi_chill"
  | "soft_piano"
  | "mellow_rhodes"
  | "acoustic_guitar";

export interface SoundscapeState {
  isPlaying: boolean;
  soundType: SoundscapeType;
  volume: number;
}

const AUDIO_FILES: Record<SoundscapeType, string> = {
  rain: "/audio/rain.ogg",
  lofi_chill: "/audio/lofi_chill.ogg",
  soft_piano: "/audio/soft_piano.ogg",
  mellow_rhodes: "/audio/mellow_rhodes.ogg",
  acoustic_guitar: "/audio/acoustic_guitar.ogg",
};

class SoundscapePlayerController {
  private state: SoundscapeState = {
    isPlaying: false,
    soundType: "rain",
    volume: 0.25,
  };
  private audioContext: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private noiseSource: AudioNode | null = null;
  private audioElement: HTMLAudioElement | null = null;
  private listeners = new Set<(state: SoundscapeState) => void>();

  private notify() {
    const snapshot = { ...this.state };
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  getState(): SoundscapeState {
    return { ...this.state };
  }

  subscribe(listener: (state: SoundscapeState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(type: SoundscapeType = this.state.soundType, volume: number = this.state.volume) {
    const cleanVol = Math.max(0, Math.min(1, volume));
    this.stopAudioNodesOnly();
    this.state = {
      isPlaying: true,
      soundType: type,
      volume: cleanVol,
    };

    const fileUrl = AUDIO_FILES[type];
    if (fileUrl && typeof Audio !== "undefined") {
      try {
        const el = new Audio(fileUrl);
        el.loop = true;
        el.volume = cleanVol;
        this.audioElement = el;
        this.notify();
        void el.play().catch((err) => {
          console.warn("Audio file gagal diputar, fallback ke sintesis lokal:", err);
          if (this.audioElement === el) {
            this.audioElement = null;
            this.startSynthesized(cleanVol);
          }
        });
        return;
      } catch {
        // Fallback ke sintesis Web Audio
      }
    }

    this.startSynthesized(cleanVol);
    this.notify();
  }

  private startSynthesized(volume: number) {
    if (typeof window === "undefined") return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        this.state = { ...this.state, isPlaying: false };
        this.notify();
        return;
      }

      const ctx = new AudioCtx();
      this.audioContext = ctx;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume, ctx.currentTime);
      gain.connect(ctx.destination);
      this.gainNode = gain;

      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }
      const whiteNoise = ctx.createBufferSource();
      whiteNoise.buffer = noiseBuffer;
      whiteNoise.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(550, ctx.currentTime);
      whiteNoise.connect(filter);
      filter.connect(gain);
      whiteNoise.start();
      this.noiseSource = whiteNoise;
      this.state = { ...this.state, isPlaying: true };
      this.notify();
    } catch (err) {
      console.warn("Web Audio tidak dapat diputar:", err);
      this.state = { ...this.state, isPlaying: false };
      this.notify();
    }
  }

  private stopAudioNodesOnly() {
    if (this.audioElement) {
      try {
        this.audioElement.pause();
        this.audioElement.currentTime = 0;
      } catch {}
      this.audioElement = null;
    }
    if (this.noiseSource) {
      try {
        (this.noiseSource as unknown as { stop?: () => void }).stop?.();
      } catch {}
      this.noiseSource = null;
    }
    if (this.audioContext) {
      try {
        void this.audioContext.close();
      } catch {}
      this.audioContext = null;
    }
    this.gainNode = null;
  }

  stop() {
    this.stopAudioNodesOnly();
    if (this.state.isPlaying) {
      this.state = { ...this.state, isPlaying: false };
      this.notify();
    }
  }

  toggle() {
    if (this.state.isPlaying) {
      this.stop();
    } else {
      this.start(this.state.soundType, this.state.volume);
    }
  }

  setSoundType(type: SoundscapeType) {
    if (this.state.isPlaying) {
      this.start(type, this.state.volume);
    } else {
      this.state = { ...this.state, soundType: type };
      this.notify();
    }
  }

  setVolume(vol: number) {
    const cleanVol = Math.max(0, Math.min(1, vol));
    this.state = { ...this.state, volume: cleanVol };
    if (this.audioElement) {
      this.audioElement.volume = cleanVol;
    }
    if (this.gainNode && this.audioContext) {
      this.gainNode.gain.setValueAtTime(cleanVol, this.audioContext.currentTime);
    }
    this.notify();
  }
}

export const soundscapePlayer = new SoundscapePlayerController();

export function useSoundscapePlayer(): SoundscapeState {
  const [state, setState] = useState<SoundscapeState>(() => soundscapePlayer.getState());

  useEffect(() => {
    return soundscapePlayer.subscribe(setState);
  }, []);

  return state;
}
