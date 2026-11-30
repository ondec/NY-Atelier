// DeliveryRoutePlanner: orders a courier's stops into one road route from a chosen start, using the OSRM "trip"
// service. If routing can't be reached, stops go nearest-first by straight-line distance and the route is marked
// estimated, so the courier can still go.
import type { Env } from '../../env';

export type Point = { latitude: number; longitude: number };
export type Stop = Point & { key: string };
export type Plan = { order: string[]; legs: { distance_m: number; duration_s: number }[]; distance_m: number | null; duration_s: number | null; path: [number, number][]; estimated: boolean };

/** PHP round() to 6 places, printed the way PHP turns a float into a string. */
const coordinate = (value: number) => String(Math.round(value * 1e6) / 1e6);
const round = (value: unknown) => Math.round(Number(value ?? 0));
const DEFAULT_OSRM = 'https://router.project-osrm.org';

type Trip = { distance?: number; duration?: number; legs?: { distance?: number; duration?: number }[]; geometry?: { coordinates?: [number, number][] } };
type Answer = { code?: string; trips?: Trip[]; waypoints?: { waypoint_index: number }[] };

export async function plan(env: Env, start: Point, stops: Stop[], end: Point | null = null): Promise<Plan> {
  if (!stops.length && !end) return { order: [], legs: [], distance_m: 0, duration_s: 0, path: [], estimated: false };
  const points = [start, ...stops, ...(end ? [end] : [])];
  const coordinates = points.map(point => coordinate(point.longitude) + ',' + coordinate(point.latitude)).join(';');
  const query = new URLSearchParams({ source: 'first', roundtrip: 'false', destination: end ? 'last' : 'any', geometries: 'geojson', overview: 'full' });
  try {
    const response = await fetch(`${(env.OSRM_URL || DEFAULT_OSRM).replace(/\/+$/, '')}/trip/v1/driving/${coordinates}?${query}`, {
      headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12_000),
    });
    const answer = await response.json().catch(() => null) as Answer | null;
    const trip = answer?.trips?.[0], waypoints = answer?.waypoints;
    if (response.ok && answer?.code === 'Ok' && trip && typeof trip === 'object' && Array.isArray(waypoints) && waypoints.length === points.length) {
      // Stops in the order the trip visits them (PHP asort keeps ties in their original order).
      const position = stops.map((stop, index) => ({ key: stop.key, at: Math.trunc(Number(waypoints[index + 1].waypoint_index)), index }))
        .sort((a, b) => a.at - b.at || a.index - b.index);
      return {
        order: position.map(stop => stop.key),
        legs: (trip.legs ?? []).map(leg => ({ distance_m: round(leg.distance), duration_s: round(leg.duration) })),
        distance_m: round(trip.distance), duration_s: round(trip.duration),
        path: (trip.geometry?.coordinates ?? []).map(point => [Number(point[1]), Number(point[0])] as [number, number]),
        estimated: false,
      };
    }
  } catch {
    // Unreachable or too slow: fall through to the straight-line estimate.
  }
  return nearestFirst(start, stops, end);
}

/**
 * A route with a pick-up at a shop part-way: orders waiting there are delivered after it; stops already on board
 * go before or after it, whichever makes the whole drive shorter. The pick-up shows in the order as "pickup".
 */
export async function planWithPickup(env: Env, start: Point, onBoard: Stop[], pickup: Point, waiting: Stop[], end: Point | null = null): Promise<Plan> {
  const deliverFirst = join(await plan(env, start, onBoard, pickup), await plan(env, pickup, waiting, end));
  if (!onBoard.length) return deliverFirst;
  const pickupFirst = join(await plan(env, start, [], pickup), await plan(env, pickup, [...onBoard, ...waiting], end));
  const cost = (route: Plan) => route.estimated ? route.legs.reduce((sum, leg) => sum + leg.distance_m, 0) : Number(route.duration_s);
  return cost(pickupFirst) < cost(deliverFirst) ? pickupFirst : deliverFirst;
}

function join(toPickup: Plan, afterPickup: Plan): Plan {
  const estimated = toPickup.estimated || afterPickup.estimated;
  return {
    order: [...toPickup.order, 'pickup', ...afterPickup.order],
    legs: [...toPickup.legs, ...afterPickup.legs],
    distance_m: estimated ? null : Number(toPickup.distance_m) + Number(afterPickup.distance_m),
    duration_s: estimated ? null : Number(toPickup.duration_s) + Number(afterPickup.duration_s),
    path: [...toPickup.path, ...afterPickup.path.slice(toPickup.path.length && afterPickup.path.length ? 1 : 0)],
    estimated,
  };
}

function nearestFirst(start: Point, stops: Stop[], end: Point | null): Plan {
  const order: string[] = [], legs: Plan['legs'] = [], path: [number, number][] = [[start.latitude, start.longitude]];
  let here: Point = start, left = [...stops];
  while (left.length) {
    // PHP usort is stable since 8.0, like Array.prototype.sort.
    left = [...left].sort((a, b) => metres(here, a) - metres(here, b));
    const next = left.shift()!;
    legs.push({ distance_m: Math.round(metres(here, next)), duration_s: 0 });
    order.push(next.key);
    path.push([next.latitude, next.longitude]);
    here = next;
  }
  if (end) {
    legs.push({ distance_m: Math.round(metres(here, end)), duration_s: 0 });
    path.push([end.latitude, end.longitude]);
  }
  return { order, legs, distance_m: null, duration_s: null, path, estimated: true };
}

/** Great-circle distance in metres. */
export function metres(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h = Math.sin((b.latitude - a.latitude) * rad / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin((b.longitude - a.longitude) * rad / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
