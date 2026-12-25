// @runtime client

/** Stops every track of a camera or microphone stream so the device is released; null is a no-op. */
export function stopStream(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}
