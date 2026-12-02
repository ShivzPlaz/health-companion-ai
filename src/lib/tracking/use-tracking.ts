import { useEffect, useSyncExternalStore } from "react";
import { createInitialSessionState, TrackingManager } from "./tracking-manager";
import type { TrackingSessionState, TrackingStatusEvent } from "./types";

const SERVER_SNAPSHOT: TrackingSessionState = createInitialSessionState("auto");

export const trackingManager = new TrackingManager({
  defaultMode: "auto",
  reconnectGraceMs: 3500,
});

export function useTrackingManager(options?: {
  autoStart?: boolean;
  onStatusEvent?: (event: TrackingStatusEvent) => void;
}) {
  const autoStart = options?.autoStart ?? true;
  const onStatusEvent = options?.onStatusEvent;

  const state = useSyncExternalStore(
    trackingManager.subscribe,
    trackingManager.getSnapshot,
    () => SERVER_SNAPSHOT,
  );

  useEffect(() => {
    if (autoStart) {
      void trackingManager.start();
    }
  }, [autoStart]);

  useEffect(() => {
    if (!onStatusEvent) return;
    return trackingManager.onStatusEvent(onStatusEvent);
  }, [onStatusEvent]);

  return {
    state,
    manager: trackingManager,
  };
}
