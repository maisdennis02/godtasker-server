// Task location: a point (lat/lng) with a label, and the "be there to
// complete" check.

// How close the assignee must be to the task's point. Phone GPS is routinely
// off by tens of meters indoors, so the reported accuracy is added on top, up
// to a cap that keeps a made-up accuracy from widening the circle much.
export const LOCATION_RADIUS_METERS = 150;
export const LOCATION_ACCURACY_CAP_METERS = 150;
export const LOCATION_LABEL_MAX = 200;

const EARTH_RADIUS_METERS = 6371000;

function toCoordinate(value, limit) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > limit) return NaN;
  return n;
}

// Reads the location fields of a create/update body.
//   { location: null }            → the body carries no point
//   { location: {lat,lng,label,required} }
//   { error: '...' }              → malformed, answer 400
export function parseLocation(body = {}) {
  const lat = toCoordinate(body.location_lat, 90);
  const lng = toCoordinate(body.location_lng, 180);
  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    return { error: 'Invalid location coordinates.' };
  }
  if ((lat === null) !== (lng === null)) {
    return { error: 'Location needs both latitude and longitude.' };
  }
  if (lat === null) {
    if (body.location_required === true) {
      return { error: 'A required location needs coordinates.' };
    }
    return { location: null };
  }
  const label =
    typeof body.location_label === 'string'
      ? body.location_label.trim().slice(0, LOCATION_LABEL_MAX) || null
      : null;
  return {
    location: { lat, lng, label, required: body.location_required === true },
  };
}

// Column values for a parsed location (null clears all four).
export function locationColumns(location) {
  if (!location) {
    return {
      location_lat: null,
      location_lng: null,
      location_label: null,
      location_required: false,
    };
  }
  return {
    location_lat: location.lat,
    location_lng: location.lng,
    location_label: location.label,
    location_required: location.required,
  };
}

export function hasLocation(task) {
  return (
    task != null &&
    typeof task.location_lat === 'number' &&
    typeof task.location_lng === 'number'
  );
}

// Great-circle distance (haversine), in meters.
export function distanceMeters(a, b) {
  const rad = deg => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

// The check behind location_required. `position` is what the assignee's phone
// reported: { lat, lng, accuracy } straight from the confirm body.
//   { ok: true }
//   { ok: false, code: 'location_missing' }           → no usable position sent
//   { ok: false, code: 'location_too_far', distance } → meters, rounded
export function checkAtLocation(task, position = {}) {
  if (!task.location_required || !hasLocation(task)) return { ok: true };
  const lat = toCoordinate(position.lat, 90);
  const lng = toCoordinate(position.lng, 180);
  if (lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) {
    return { ok: false, code: 'location_missing' };
  }
  const accuracy = Number(position.accuracy);
  const slack = Number.isFinite(accuracy)
    ? Math.min(Math.max(accuracy, 0), LOCATION_ACCURACY_CAP_METERS)
    : 0;
  const distance = distanceMeters(
    { lat: task.location_lat, lng: task.location_lng },
    { lat, lng }
  );
  if (distance > LOCATION_RADIUS_METERS + slack) {
    return { ok: false, code: 'location_too_far', distance: Math.round(distance) };
  }
  return { ok: true };
}
