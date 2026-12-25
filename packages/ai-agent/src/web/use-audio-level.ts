import { useEffect, useRef, useState } from "react";

/** RMS of float time-domain samples (-1..1), clamped to 0..1. */
export function rmsLevel(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sumOfSquares = 0;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i] as number;
    sumOfSquares += sample * sample;
  }
  return Math.min(1, Math.sqrt(sumOfSquares / samples.length));
}

const METER_FLOOR_DB = -60;

/** Perceptual meter position 0..1 for a linear RMS: dBFS mapped from -60..0 dB. Quiet speech (about -35 dB) already shows a clearly visible bar, unlike the linear value. */
export function meterPosition(rms: number): number {
  if (rms <= 0) return 0;
  const decibels = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (decibels - METER_FLOOR_DB) / -METER_FLOOR_DB));
}

/** Live input level 0..1 (also reported to `onFrame` every animation frame) while a stream is given; the AudioContext is closed as soon as it is not. */
export function useAudioLevel(
  stream: MediaStream | null,
  onFrame?: (level: number) => void,
): number {
  const [level, setLevel] = useState(0);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  // biome-ignore lint/plugin: Web Audio + requestAnimationFrame: browser API, no framework equivalent
  useEffect(() => {
    if (stream === null || typeof AudioContext === "undefined") {
      setLevel(0);
      // skip: no stream or no Web Audio, meter stays at 0
      return;
    }
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let frame = 0;
    const tick = () => {
      analyser.getFloatTimeDomainData(samples);
      const frameLevel = rmsLevel(samples);
      setLevel(frameLevel);
      onFrameRef.current?.(frameLevel);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      void context.close();
      setLevel(0);
    };
  }, [stream]);

  return level;
}
