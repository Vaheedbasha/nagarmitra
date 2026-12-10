export interface GeoLocationResult {
  lat: number;
  lng: number;
  accuracy?: number;
}

export interface GeocodeResult {
  fullAddress: string;
  road?: string;
  suburb?: string;
  neighbourhood?: string;
  city?: string;
  state?: string;
  postcode?: string;
  /** Set only when the map data names an actual city or town, unlike `city`. */
  cityName?: string;
  town?: string;
}

export const PRESEEDED_INDIAN_CITIES = [
  "Hyderabad",
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Chennai",
  "Kolkata",
  "Pune",
  "Ahmedabad",
  "Jaipur",
  "Lucknow",
  "Chandigarh",
  "Bhopal",
  "Patna",
  "Indore",
  "Visakhapatnam",
  "Surat",
  "Nagpur",
  "Coimbatore",
  "Varanasi",
  "Kanpur",
  "Vadodara",
  "Kochi",
  "Bhubaneswar",
  "Guwahati",
  "Agra",
  "Nashik",
  "Amritsar",
  "Vijayawada",
  "Warangal",
  "Tirupati",
  "Mysore",
  "Dehradun",
  "Ranchi",
  "Noida",
  "Gurugram",
] as const;

export const INDIAN_CITY_COORDINATES: Record<string, { lat: number; lng: number }> = {
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Kolkata: { lat: 22.5726, lng: 88.3639 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Ahmedabad: { lat: 23.0225, lng: 72.5714 },
  Jaipur: { lat: 26.9124, lng: 75.7873 },
  Lucknow: { lat: 26.8467, lng: 80.9462 },
  Chandigarh: { lat: 30.7333, lng: 76.7794 },
  Bhopal: { lat: 23.2599, lng: 77.4126 },
  Patna: { lat: 25.5941, lng: 85.1376 },
  Indore: { lat: 22.7196, lng: 75.8577 },
  Visakhapatnam: { lat: 17.6868, lng: 83.2185 },
  Surat: { lat: 21.1702, lng: 72.8311 },
  Nagpur: { lat: 21.1458, lng: 79.0882 },
  Coimbatore: { lat: 11.0168, lng: 76.9558 },
  Varanasi: { lat: 25.3176, lng: 82.9739 },
  Kanpur: { lat: 26.4499, lng: 80.3319 },
  Vadodara: { lat: 22.3072, lng: 73.1812 },
  Kochi: { lat: 9.9312, lng: 76.2673 },
  Bhubaneswar: { lat: 20.2961, lng: 85.8245 },
  Guwahati: { lat: 26.1445, lng: 91.7362 },
  Agra: { lat: 27.1767, lng: 78.0081 },
  Nashik: { lat: 19.9975, lng: 73.7898 },
  Amritsar: { lat: 31.634, lng: 74.8723 },
  Vijayawada: { lat: 16.5062, lng: 80.648 },
  Warangal: { lat: 17.9689, lng: 79.5941 },
  Tirupati: { lat: 13.6288, lng: 79.4192 },
  Mysore: { lat: 12.2958, lng: 76.6394 },
  Dehradun: { lat: 30.3165, lng: 78.0322 },
  Ranchi: { lat: 23.3441, lng: 85.3096 },
  Noida: { lat: 28.5355, lng: 77.391 },
  Gurugram: { lat: 28.4595, lng: 77.0266 },
};

export function getCityCoordinates(city: string): { lat: number; lng: number } {
  const normalized = city.trim();
  const matched = Object.keys(INDIAN_CITY_COORDINATES).find(
    (c) => c.toLowerCase() === normalized.toLowerCase()
  );
  if (matched) return INDIAN_CITY_COORDINATES[matched];
  // Default to Hyderabad / central India
  return { lat: 17.385, lng: 78.4867 };
}

function readPosition(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

function positionError(code: number): Error {
  if (code === 1) return new Error("Location permission denied. Please allow location access in your browser.");
  if (code === 3) return new Error("Location request timed out.");
  return new Error("Could not retrieve your location. Check that location is turned on for this device.");
}

/**
 * Requests the device position. By default it tries high accuracy first and falls back to an
 * approximate (network based) fix, because laptops and indoor phones often have no GPS signal.
 * Pass `precise: false` when only the city matters.
 */
export async function getCurrentPosition({ precise = true } = {}): Promise<GeoLocationResult> {
  if (!navigator.geolocation) {
    throw new Error("Geolocation is not supported by your browser");
  }
  const approximate = { enableHighAccuracy: false, timeout: 10000, maximumAge: precise ? 60000 : 600000 };
  let position: GeolocationPosition;
  try {
    position = await readPosition(precise ? { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 } : approximate);
  } catch (first) {
    const code = (first as GeolocationPositionError).code;
    // A refused permission cannot be fixed by asking again.
    if (!precise || code === 1) throw positionError(code);
    try {
      position = await readPosition(approximate);
    } catch (second) {
      throw positionError((second as GeolocationPositionError).code);
    }
  }
  return {
    lat: Number(position.coords.latitude.toFixed(6)),
    lng: Number(position.coords.longitude.toFixed(6)),
    accuracy: position.coords.accuracy,
  };
}

/**
 * Reverse geocodes latitude and longitude into human-readable Indian street address.
 */
function cleanPart(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Builds a short, readable address: locality, city, state and PIN — no repeated
 * administrative layers and never the full Nominatim display name.
 */
function buildShortAddress(parts: Array<string | undefined>, postcode: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of parts) {
    const value = cleanPart(raw);
    if (!value || /^india$/i.test(value)) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(value);
    if (kept.length === 3) break;
  }
  const pin = cleanPart(postcode);
  return [...kept, pin].filter(Boolean).join(", ");
}

export async function reverseGeocode(lat: number, lng: number): Promise<GeocodeResult> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=en`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      throw new Error(`Geocoding HTTP ${res.status}`);
    }
    const data = await res.json();
    const addr = data.address || {};

    const road = cleanPart(addr.road || addr.street || addr.pedestrian || addr.lane);
    const suburb = cleanPart(
      addr.suburb || addr.neighbourhood || addr.residential || addr.village || addr.hamlet
    );
    const city = cleanPart(
      addr.city || addr.town || addr.city_district || addr.district || addr.state_district
    );
    const state = cleanPart(addr.state);
    const postcode = cleanPart(addr.postcode);

    // Prefer street-level detail; fall back to locality → city → state.
    const detailed = buildShortAddress([road, suburb, city, state], postcode);
    const fallback = buildShortAddress([suburb, city, state], postcode);
    const fullAddress = detailed || fallback || `Near GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

    return {
      fullAddress,
      road,
      suburb,
      city,
      state,
      postcode,
      cityName: cleanPart(addr.city),
      town: cleanPart(addr.town),
    };
  } catch {
    return {
      fullAddress: `Near GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    };
  }
}

/** A fix rougher than this is usually guessed from the internet connection, often a different city. */
export const MAX_CITY_ACCURACY_METRES = 20000;

/** Spellings the map data uses for cities that this app lists under another name. */
const CITY_ALIASES: Record<string, string> = {
  "new delhi": "Delhi",
  mysuru: "Mysore",
  bangalore: "Bengaluru",
  gurgaon: "Gurugram",
};

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6371;
}

/** The listed city whose centre is closest, if the point is within `maxKm` of it. */
function nearestListedCity(point: { lat: number; lng: number }, maxKm: number): string | undefined {
  const [closest] = Object.entries(INDIAN_CITY_COORDINATES)
    .map(([name, centre]) => ({ name, km: distanceKm(point, centre) }))
    .sort((a, b) => a.km - b.km);
  return closest && closest.km <= maxKm ? closest.name : undefined;
}

/**
 * The city to show for a position. A named city wins. Outskirts are often labelled only with a
 * district or a locality, so those count as the listed city next to them.
 */
export function cityFromPlace(place: GeocodeResult, lat: number, lng: number): string | undefined {
  const listedName = (name: string) => CITY_ALIASES[name.toLowerCase()] ?? name;
  if (place.cityName) return listedName(place.cityName);

  const nearby = nearestListedCity({ lat, lng }, 25);
  if (nearby) return nearby;

  const fallback = (place.town || place.city || "").replace(/\s+(district|mandal)$/i, "").trim();
  return fallback ? listedName(fallback) : undefined;
}
