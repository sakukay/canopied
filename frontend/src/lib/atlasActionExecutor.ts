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

class GpsCaptureError extends Error {
  geoCode: number;

  constructor(message: string, geoCode: number) {
    super(message);
    this.geoCode = geoCode;
  }
}

function runSingleGpsAttempt(options: {
  targetAccuracyM: number;
  timeoutMs: number;
  refineMs: number;
  enableHighAccuracy: boolean;
  maximumAge: number;
  useWatch: boolean;
}): Promise<GpsReading> {
  return new Promise<GpsReading>((resolve, reject) => {
    let best: GpsReading | null = null;
    let settled = false;
    let watchId: number | null = null;
    let mainTimerId: ReturnType<typeof setTimeout> | null = null;
    let refineTimerId: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (mainTimerId !== null) {
        globalThis.clearTimeout(mainTimerId);
        mainTimerId = null;
      }
      if (refineTimerId !== null) {
        globalThis.clearTimeout(refineTimerId);
        refineTimerId = null;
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

    const finish = (err?: GpsCaptureError) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (best) {
        resolve(best);
      } else {
        reject(err ?? new GpsCaptureError("Could not read your GPS location.", 2));
      }
    };

    const onSuccess = (position: GeolocationPosition) => {
      const acc = Math.max(1, Math.round(position.coords.accuracy || 15));
      const nextCount = (best?.readings_count ?? 0) + 1;
      if (!best || acc < best.accuracy_m) {
        best = {
          lat: roundCoord6(position.coords.latitude),
          lon: roundCoord6(position.coords.longitude),
          accuracy_m: acc,
          readings_count: nextCount,
        };
      } else {
        best = {
          ...best,
          readings_count: nextCount,
        };
      }
      if (!options.useWatch || best.readings_count >= 3 || best.accuracy_m <= options.targetAccuracyM) {
        finish();
        return;
      }
      if (refineTimerId === null && options.refineMs > 0) {
        refineTimerId = globalThis.setTimeout(() => {
          finish();
        }, Math.min(options.refineMs, options.timeoutMs));
      }
    };

    const onError = (geoErr: GeolocationPositionError) => {
      if (best) {
        finish();
        return;
      }
      const code = typeof geoErr?.code === "number" ? geoErr.code : 2;
      const msg =
        code === 1
          ? "Location permission was denied. Allow location access or drop a pin on the map."
          : "Could not read GPS location right now. Try moving to open sky or drop a pin.";
      finish(new GpsCaptureError(msg, code));
    };

    mainTimerId = globalThis.setTimeout(() => {
      finish(new GpsCaptureError("GPS location timed out. Try moving to open sky or drop a pin.", 3));
    }, options.timeoutMs);

    try {
      const posOpts: PositionOptions = {
        enableHighAccuracy: options.enableHighAccuracy,
        timeout: options.timeoutMs,
        maximumAge: options.maximumAge,
      };
      if (options.useWatch && typeof navigator.geolocation.watchPosition === "function") {
        watchId = navigator.geolocation.watchPosition(onSuccess, onError, posOpts);
      } else if (typeof navigator.geolocation.getCurrentPosition === "function") {
        navigator.geolocation.getCurrentPosition(onSuccess, onError, posOpts);
      } else if (typeof navigator.geolocation.watchPosition === "function") {
        watchId = navigator.geolocation.watchPosition(onSuccess, onError, posOpts);
      } else {
        finish(new GpsCaptureError("Device GPS is not available in this browser.", 2));
      }
    } catch (err) {
      finish(
        new GpsCaptureError(
          err instanceof Error ? err.message : "Location capture failed.",
          2,
        ),
      );
    }
  });
}

export async function captureBestGpsReading(
  targetAccuracyM = 20,
  timeoutMs = 15000,
  refineMs = 2500,
): Promise<GpsReading> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    throw new Error("Device GPS is not available in this browser.");
  }

  try {
    return await runSingleGpsAttempt({
      targetAccuracyM,
      timeoutMs,
      refineMs,
      enableHighAccuracy: true,
      maximumAge: 0,
      useWatch: true,
    });
  } catch (err) {
    if (err instanceof GpsCaptureError && err.geoCode === 1) {
      throw err;
    }
    return runSingleGpsAttempt({
      targetAccuracyM,
      timeoutMs: Math.min(timeoutMs, 10000),
      refineMs: 0,
      enableHighAccuracy: false,
      maximumAge: 30000,
      useWatch: false,
    });
  }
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
