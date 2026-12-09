import type {
  AtlasClientActionResult,
  AtlasPendingClientAction,
  AtlasUiAction,
} from "./api";
import { roundCoord6 } from "./geo";

export const MAX_ACTION_ROUND_TRIPS = 6;

export type ClientActionHandler = (
  payload: Record<string, unknown>,
) => Promise<Record<string, unknown> | void> | Record<string, unknown> | void;

export type ClientActionRegistry = Record<string, ClientActionHandler>;

export interface GpsReading {
  lat: number;
  lon: number;
  accuracy_m: number;
  readings_count: number;
}

export async function captureBestGpsReading(
  targetAccuracyM = 20,
  timeoutMs = 5000,
): Promise<GpsReading> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    throw new Error("Device GPS is not available in this browser.");
  }

  return new Promise<GpsReading>((resolve, reject) => {
    let best: GpsReading | null = null;
    let settled = false;
    let watchId: number | null = null;
    let timerId: number | null = null;

    const cleanup = () => {
      if (timerId !== null && typeof window !== "undefined") {
        window.clearTimeout(timerId);
        timerId = null;
      }
      if (watchId !== null) {
        try {
          navigator.geolocation.clearWatch(watchId);
        } catch {
          // Ignore clearWatch errors.
        }
        watchId = null;
      }
    };

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (best) {
        resolve(best);
      } else {
        reject(err ?? new Error("Could not read your GPS location."));
      }
    };

    const onSuccess = (position: GeolocationPosition) => {
      const acc = Math.max(1, Math.round(position.coords.accuracy || 15));
      const candidate: GpsReading = {
        lat: roundCoord6(position.coords.latitude),
        lon: roundCoord6(position.coords.longitude),
        accuracy_m: acc,
        readings_count: (best?.readings_count ?? 0) + 1,
      };
      if (!best || candidate.accuracy_m < best.accuracy_m) {
        best = {
          ...candidate,
          readings_count: (best?.readings_count ?? 0) + 1,
        };
      } else {
        best = {
          ...best,
          readings_count: best.readings_count + 1,
        };
      }
      if (best.readings_count >= 3 || best.accuracy_m <= targetAccuracyM) {
        finish();
      }
    };

    const onError = (geoErr: GeolocationPositionError) => {
      const msg =
        geoErr.code === 1
          ? "Location permission was denied. Allow location access or drop a pin on the map."
          : "Could not read GPS location right now. Try moving to open sky or drop a pin.";
      finish(new Error(msg));
    };

    if (typeof window !== "undefined") {
      timerId = window.setTimeout(() => {
        finish(new Error("GPS location timed out. Try moving to open sky or drop a pin."));
      }, timeoutMs);
    }

    try {
      if (typeof navigator.geolocation.watchPosition === "function") {
        watchId = navigator.geolocation.watchPosition(onSuccess, onError, {
          enableHighAccuracy: true,
          timeout: timeoutMs,
          maximumAge: 0,
        });
      } else {
        navigator.geolocation.getCurrentPosition(onSuccess, onError, {
          enableHighAccuracy: true,
          timeout: timeoutMs,
          maximumAge: 0,
        });
      }
    } catch (err) {
      finish(err instanceof Error ? err : new Error("Location capture failed."));
    }
  });
}

export async function executeClientActions(
  actions: readonly AtlasPendingClientAction[],
  registry: ClientActionRegistry,
): Promise<AtlasClientActionResult[]> {
  const results: AtlasClientActionResult[] = [];
  for (const action of actions) {
    const handler = registry[action.type];
    if (!handler) {
      results.push({
        action_id: action.action_id,
        type: action.type,
        ok: false,
        data: {},
        error: `No client handler registered for ${action.type}.`,
      });
      continue;
    }
    try {
      const data = await handler(action.payload ?? {});
      results.push({
        action_id: action.action_id,
        type: action.type,
        ok: true,
        data: data && typeof data === "object" ? data : {},
      });
    } catch (err) {
      results.push({
        action_id: action.action_id,
        type: action.type,
        ok: false,
        data: {},
        error: err instanceof Error ? err.message : "Client action failed.",
      });
    }
  }
  return results;
}

export function dedupeUiActionsAgainstPending(
  uiActions: readonly AtlasUiAction[],
  pendingActions: readonly AtlasPendingClientAction[],
): AtlasUiAction[] {
  if (!pendingActions || pendingActions.length === 0) {
    return [...uiActions];
  }
  const pendingIds = new Set(pendingActions.map((a) => a.action_id).filter(Boolean));
  const pendingTypes = new Set(pendingActions.map((a) => a.type));
  return uiActions.filter((action) => {
    if (action.action_id && pendingIds.has(action.action_id)) {
      return false;
    }
    if (!action.action_id && pendingTypes.has(action.type)) {
      return false;
    }
    return true;
  });
}
