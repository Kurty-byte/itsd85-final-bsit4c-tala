import type { Events, LiveEvent } from "../../src/shared/events.js";

export interface RecordingEvents extends Events {
  all: LiveEvent[];
  of(event: LiveEvent["event"]): LiveEvent[];
}

export function recordingEvents(): RecordingEvents {
  const all: LiveEvent[] = [];
  return { all, emit: (e) => void all.push(e), of: (event) => all.filter((e) => e.event === event) };
}
