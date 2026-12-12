const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  parseLocation,
  locationColumns,
  distanceMeters,
  checkAtLocation,
  LOCATION_RADIUS_METERS,
  LOCATION_ACCURACY_CAP_METERS,
} = require('../../src/app/utils/location');

// Praça da Sé, São Paulo, and a point ~1.1 km north of it.
const se = { lat: -23.5503, lng: -46.6339 };
const north = { lat: -23.5403, lng: -46.6339 };

// Shifts a point north by `meters` (1 degree of latitude ≈ 111.2 km).
const northOf = (point, meters) => ({ lat: point.lat + meters / 111195, lng: point.lng });

test('parseLocation: no coordinates means no location', () => {
  assert.deepEqual(parseLocation({}), { location: null });
  assert.deepEqual(parseLocation({ location_lat: null, location_lng: null }), { location: null });
  assert.deepEqual(parseLocation({ location_lat: '', location_lng: '' }), { location: null });
  assert.deepEqual(parseLocation({ location_label: 'Market' }), { location: null });
});

test('parseLocation: reads a point, trims and caps the label, required only when true', () => {
  assert.deepEqual(
    parseLocation({ location_lat: se.lat, location_lng: se.lng, location_label: '  Sé  ' }),
    { location: { lat: se.lat, lng: se.lng, label: 'Sé', required: false } }
  );
  // Numbers as strings (form posts) still count; an empty label is no label.
  assert.deepEqual(
    parseLocation({
      location_lat: '-23.5503',
      location_lng: '-46.6339',
      location_label: '   ',
      location_required: true,
    }),
    { location: { lat: se.lat, lng: se.lng, label: null, required: true } }
  );
  assert.equal(
    parseLocation({ location_lat: 1, location_lng: 1, location_required: 'yes' }).location.required,
    false
  );
  assert.equal(
    parseLocation({ location_lat: 1, location_lng: 1, location_label: 'x'.repeat(500) }).location
      .label.length,
    200
  );
});

test('parseLocation: rejects half a point, out-of-range values and a requirement without a point', () => {
  assert.match(parseLocation({ location_lat: 1 }).error, /both/);
  assert.match(parseLocation({ location_lng: 1 }).error, /both/);
  assert.match(parseLocation({ location_lat: 91, location_lng: 0 }).error, /Invalid/);
  assert.match(parseLocation({ location_lat: 0, location_lng: -181 }).error, /Invalid/);
  assert.match(parseLocation({ location_lat: 'abc', location_lng: 0 }).error, /Invalid/);
  assert.match(parseLocation({ location_required: true }).error, /coordinates/);
});

test('locationColumns: null clears all four columns', () => {
  assert.deepEqual(locationColumns(null), {
    location_lat: null,
    location_lng: null,
    location_label: null,
    location_required: false,
  });
  assert.deepEqual(locationColumns({ lat: 1, lng: 2, label: 'a', required: true }), {
    location_lat: 1,
    location_lng: 2,
    location_label: 'a',
    location_required: true,
  });
});

test('distanceMeters: zero for the same point, about right for a known gap', () => {
  assert.equal(distanceMeters(se, se), 0);
  const d = distanceMeters(se, north);
  assert.ok(d > 1100 && d < 1125, `got ${d}`);
});

test('checkAtLocation: tasks without the requirement (or without a point) are not gated', () => {
  assert.deepEqual(checkAtLocation({ location_required: false }, {}), { ok: true });
  assert.deepEqual(
    checkAtLocation({ location_lat: se.lat, location_lng: se.lng, location_required: false }, {}),
    { ok: true }
  );
  // Defensive: the flag without a point can't be satisfied, so it doesn't gate.
  assert.deepEqual(checkAtLocation({ location_required: true }, {}), { ok: true });
});

test('checkAtLocation: needs a usable position', () => {
  const task = { location_lat: se.lat, location_lng: se.lng, location_required: true };
  assert.deepEqual(checkAtLocation(task, {}), { ok: false, code: 'location_missing' });
  assert.deepEqual(checkAtLocation(task, { lat: se.lat }), { ok: false, code: 'location_missing' });
  assert.deepEqual(checkAtLocation(task, { lat: 'x', lng: 'y' }), {
    ok: false,
    code: 'location_missing',
  });
  assert.deepEqual(checkAtLocation(task, { lat: 95, lng: 0 }), {
    ok: false,
    code: 'location_missing',
  });
});

test('checkAtLocation: inside the radius passes, outside fails with the distance', () => {
  const task = { location_lat: se.lat, location_lng: se.lng, location_required: true };
  assert.deepEqual(checkAtLocation(task, se), { ok: true });
  assert.deepEqual(checkAtLocation(task, northOf(se, LOCATION_RADIUS_METERS - 10)), { ok: true });

  const far = checkAtLocation(task, north);
  assert.equal(far.ok, false);
  assert.equal(far.code, 'location_too_far');
  assert.ok(far.distance > 1100 && far.distance < 1125, `got ${far.distance}`);
});

test('checkAtLocation: reported accuracy widens the circle, up to the cap', () => {
  const task = { location_lat: se.lat, location_lng: se.lng, location_required: true };
  const justOutside = northOf(se, LOCATION_RADIUS_METERS + 60);
  assert.equal(checkAtLocation(task, justOutside).ok, false);
  assert.equal(checkAtLocation(task, { ...justOutside, accuracy: 80 }).ok, true);
  // Negative or junk accuracy adds nothing.
  assert.equal(checkAtLocation(task, { ...justOutside, accuracy: -500 }).ok, false);
  assert.equal(checkAtLocation(task, { ...justOutside, accuracy: 'lots' }).ok, false);

  // A made-up huge accuracy is capped: 1.1 km away stays too far.
  assert.equal(checkAtLocation(task, { ...north, accuracy: 100000 }).ok, false);
  const atCap = northOf(se, LOCATION_RADIUS_METERS + LOCATION_ACCURACY_CAP_METERS + 30);
  assert.equal(checkAtLocation(task, { ...atCap, accuracy: 100000 }).ok, false);
});
