// Launch cities (plan §5): weighted to places where weather and currency risk is real, plus big cities
// judges will recognise. Coordinates are city centres to 2 decimals (public place data, not anyone's location),
// cross-checked against GeoNames (CC BY 4.0). Currency is the local one; USD cities get no FX market.

export type City = {
  /** Stable key, ASCII. */
  id: string;
  /** Display name; also the on-chain label (≤ 32 bytes). */
  name: string;
  country: string; // ISO 3166-1 alpha-2
  lat: number;
  lon: number;
  tz: string; // IANA
  currency: string; // ISO 4217
};

export const CITIES: readonly City[] = [
  // Africa
  { id: "lagos", name: "Lagos", country: "NG", lat: 6.52, lon: 3.38, tz: "Africa/Lagos", currency: "NGN" },
  { id: "nairobi", name: "Nairobi", country: "KE", lat: -1.29, lon: 36.82, tz: "Africa/Nairobi", currency: "KES" },
  { id: "accra", name: "Accra", country: "GH", lat: 5.6, lon: -0.19, tz: "Africa/Accra", currency: "GHS" },
  { id: "johannesburg", name: "Johannesburg", country: "ZA", lat: -26.2, lon: 28.05, tz: "Africa/Johannesburg", currency: "ZAR" },
  { id: "cape-town", name: "Cape Town", country: "ZA", lat: -33.92, lon: 18.42, tz: "Africa/Johannesburg", currency: "ZAR" },
  { id: "cairo", name: "Cairo", country: "EG", lat: 30.04, lon: 31.24, tz: "Africa/Cairo", currency: "EGP" },
  { id: "kampala", name: "Kampala", country: "UG", lat: 0.35, lon: 32.58, tz: "Africa/Kampala", currency: "UGX" },
  { id: "dar-es-salaam", name: "Dar es Salaam", country: "TZ", lat: -6.79, lon: 39.21, tz: "Africa/Dar_es_Salaam", currency: "TZS" },
  { id: "addis-ababa", name: "Addis Ababa", country: "ET", lat: 9.03, lon: 38.74, tz: "Africa/Addis_Ababa", currency: "ETB" },
  { id: "kinshasa", name: "Kinshasa", country: "CD", lat: -4.32, lon: 15.31, tz: "Africa/Kinshasa", currency: "CDF" },
  { id: "dakar", name: "Dakar", country: "SN", lat: 14.72, lon: -17.47, tz: "Africa/Dakar", currency: "XOF" },
  { id: "casablanca", name: "Casablanca", country: "MA", lat: 33.57, lon: -7.59, tz: "Africa/Casablanca", currency: "MAD" },
  { id: "harare", name: "Harare", country: "ZW", lat: -17.83, lon: 31.05, tz: "Africa/Harare", currency: "ZWG" },
  { id: "kigali", name: "Kigali", country: "RW", lat: -1.95, lon: 30.06, tz: "Africa/Kigali", currency: "RWF" },
  // Asia and the Middle East
  { id: "mumbai", name: "Mumbai", country: "IN", lat: 19.08, lon: 72.88, tz: "Asia/Kolkata", currency: "INR" },
  { id: "delhi", name: "Delhi", country: "IN", lat: 28.61, lon: 77.21, tz: "Asia/Kolkata", currency: "INR" },
  { id: "dhaka", name: "Dhaka", country: "BD", lat: 23.81, lon: 90.41, tz: "Asia/Dhaka", currency: "BDT" },
  { id: "karachi", name: "Karachi", country: "PK", lat: 24.86, lon: 67.01, tz: "Asia/Karachi", currency: "PKR" },
  { id: "jakarta", name: "Jakarta", country: "ID", lat: -6.21, lon: 106.85, tz: "Asia/Jakarta", currency: "IDR" },
  { id: "manila", name: "Manila", country: "PH", lat: 14.6, lon: 120.98, tz: "Asia/Manila", currency: "PHP" },
  { id: "bangkok", name: "Bangkok", country: "TH", lat: 13.76, lon: 100.5, tz: "Asia/Bangkok", currency: "THB" },
  { id: "ho-chi-minh-city", name: "Ho Chi Minh City", country: "VN", lat: 10.82, lon: 106.63, tz: "Asia/Ho_Chi_Minh", currency: "VND" },
  { id: "tokyo", name: "Tokyo", country: "JP", lat: 35.68, lon: 139.69, tz: "Asia/Tokyo", currency: "JPY" },
  { id: "seoul", name: "Seoul", country: "KR", lat: 37.57, lon: 126.98, tz: "Asia/Seoul", currency: "KRW" },
  { id: "singapore", name: "Singapore", country: "SG", lat: 1.35, lon: 103.82, tz: "Asia/Singapore", currency: "SGD" },
  { id: "dubai", name: "Dubai", country: "AE", lat: 25.2, lon: 55.27, tz: "Asia/Dubai", currency: "AED" },
  { id: "istanbul", name: "Istanbul", country: "TR", lat: 41.01, lon: 28.98, tz: "Europe/Istanbul", currency: "TRY" },
  // Americas
  { id: "sao-paulo", name: "São Paulo", country: "BR", lat: -23.55, lon: -46.63, tz: "America/Sao_Paulo", currency: "BRL" },
  { id: "buenos-aires", name: "Buenos Aires", country: "AR", lat: -34.6, lon: -58.38, tz: "America/Argentina/Buenos_Aires", currency: "ARS" },
  { id: "mexico-city", name: "Mexico City", country: "MX", lat: 19.43, lon: -99.13, tz: "America/Mexico_City", currency: "MXN" },
  { id: "bogota", name: "Bogotá", country: "CO", lat: 4.71, lon: -74.07, tz: "America/Bogota", currency: "COP" },
  { id: "lima", name: "Lima", country: "PE", lat: -12.05, lon: -77.04, tz: "America/Lima", currency: "PEN" },
  { id: "new-york", name: "New York", country: "US", lat: 40.71, lon: -74.01, tz: "America/New_York", currency: "USD" },
  { id: "los-angeles", name: "Los Angeles", country: "US", lat: 34.05, lon: -118.24, tz: "America/Los_Angeles", currency: "USD" },
  { id: "toronto", name: "Toronto", country: "CA", lat: 43.65, lon: -79.38, tz: "America/Toronto", currency: "CAD" },
  // Europe and Oceania
  { id: "london", name: "London", country: "GB", lat: 51.51, lon: -0.13, tz: "Europe/London", currency: "GBP" },
  { id: "paris", name: "Paris", country: "FR", lat: 48.86, lon: 2.35, tz: "Europe/Paris", currency: "EUR" },
  { id: "berlin", name: "Berlin", country: "DE", lat: 52.52, lon: 13.4, tz: "Europe/Berlin", currency: "EUR" },
  { id: "madrid", name: "Madrid", country: "ES", lat: 40.42, lon: -3.7, tz: "Europe/Madrid", currency: "EUR" },
  { id: "sydney", name: "Sydney", country: "AU", lat: -33.87, lon: 151.21, tz: "Australia/Sydney", currency: "AUD" },
];

export const cityById = (id: string): City | undefined => CITIES.find((c) => c.id === id);
