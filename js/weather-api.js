/* Skycast Open-Meteo API layer.
 * Geocoding and forecast requests, WMO code interpretation, and safe response
 * normalisation live here so dashboard rendering stays separate.
 */
(function (global) {
  "use strict";

  const GEOCODING_ENDPOINT = "https://geocoding-api.open-meteo.com/v1/search";
  const FORECAST_ENDPOINT = "https://api.open-meteo.com/v1/forecast";
  // Open-Meteo can occasionally take longer than 10 seconds to respond on
  // some networks, so allow more time and retry transient failures once.
  const REQUEST_TIMEOUT_MS = 20000;
  const MAX_ATTEMPTS = 2;
  const RETRY_DELAY_MS = 300;

  const CURRENT_VARIABLES = [
    "temperature_2m",
    "apparent_temperature",
    "relative_humidity_2m",
    "weather_code",
    "wind_speed_10m",
    "wind_direction_10m",
    "visibility",
    "is_day",
    "pressure_msl",
    "surface_pressure",
    "uv_index"
  ].join(",");

  const DAILY_VARIABLES = [
    "weather_code",
    "temperature_2m_max",
    "temperature_2m_min",
    "sunrise",
    "sunset",
    "precipitation_probability_max"
  ].join(",");

  // WMO weather interpretation codes documented by Open-Meteo.
  // Icons map to symbols in assets/icons/weather-icons.svg.
  const WEATHER_CODES = {
    0: { label: "Clear sky", icon: "sun" },
    1: { label: "Mainly clear", icon: "sun" },
    2: { label: "Partly cloudy", icon: "partly-cloudy" },
    3: { label: "Overcast", icon: "cloud" },
    45: { label: "Fog", icon: "cloud" },
    48: { label: "Depositing rime fog", icon: "cloud" },
    51: { label: "Light drizzle", icon: "rain" },
    53: { label: "Moderate drizzle", icon: "rain" },
    55: { label: "Dense drizzle", icon: "rain" },
    56: { label: "Light freezing drizzle", icon: "rain" },
    57: { label: "Dense freezing drizzle", icon: "rain" },
    61: { label: "Slight rain", icon: "rain" },
    63: { label: "Moderate rain", icon: "rain" },
    65: { label: "Heavy rain", icon: "rain" },
    66: { label: "Light freezing rain", icon: "rain" },
    67: { label: "Heavy freezing rain", icon: "rain" },
    71: { label: "Slight snowfall", icon: "snow" },
    73: { label: "Moderate snowfall", icon: "snow" },
    75: { label: "Heavy snowfall", icon: "snow" },
    77: { label: "Snow grains", icon: "snow" },
    80: { label: "Slight rain showers", icon: "rain" },
    81: { label: "Moderate rain showers", icon: "rain" },
    82: { label: "Violent rain showers", icon: "rain" },
    85: { label: "Slight snow showers", icon: "snow" },
    86: { label: "Heavy snow showers", icon: "snow" },
    95: { label: "Thunderstorm", icon: "storm" },
    96: { label: "Thunderstorm with slight hail", icon: "storm" },
    97: { label: "Heavy thunderstorm", icon: "storm" },
    99: { label: "Thunderstorm with heavy hail", icon: "storm" }
  };

  const COMPASS_POINTS = [
    "North", "North-Northeast", "Northeast", "East-Northeast",
    "East", "East-Southeast", "Southeast", "South-Southeast",
    "South", "South-Southwest", "Southwest", "West-Southwest",
    "West", "West-Northwest", "Northwest", "North-Northwest"
  ];

  function apiError(type, message, reason) {
    const error = new Error(message);
    error.skycastType = type;
    if (reason) error.skycastReason = reason;
    return error;
  }

  function numberOrNull(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }

  function stringOrNull(value) {
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }

  function normalizeName(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLocaleLowerCase();
  }

  async function fetchOnce(url, externalSignal) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const forwardAbort = () => controller.abort();

    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener("abort", forwardAbort, { once: true });
    }

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        throw apiError("api", "The weather service could not be reached. Please try again shortly.", `HTTP ${response.status}`);
      }

      const data = await response.json();
      if (!data || typeof data !== "object" || data.error) {
        throw apiError("api", "The weather service returned an unexpected response. Please try again.", data && data.reason);
      }
      return data;
    } catch (error) {
      if (error && error.skycastType) throw error;
      if (error && error.name === "AbortError") {
        if (externalSignal && externalSignal.aborted) {
          throw apiError("cancelled", "Request cancelled.");
        }
        throw apiError("timeout", "The weather service took too long to respond. Please try again.");
      }
      throw apiError("network", "We couldn't connect to the internet. Check your connection and try again.");
    } finally {
      clearTimeout(timeoutId);
      if (externalSignal) externalSignal.removeEventListener("abort", forwardAbort);
    }
  }

  function waitBeforeRetry(externalSignal) {
    return new Promise((resolve, reject) => {
      if (externalSignal && externalSignal.aborted) {
        reject(apiError("cancelled", "Request cancelled."));
        return;
      }
      const onAbort = () => {
        clearTimeout(timeoutId);
        reject(apiError("cancelled", "Request cancelled."));
      };
      const timeoutId = setTimeout(() => {
        if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
        resolve();
      }, RETRY_DELAY_MS);
      if (externalSignal) externalSignal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async function fetchJson(url, externalSignal) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw apiError("offline", "You appear to be offline. Check your internet connection and try again.");
    }

    let lastError;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        return await fetchOnce(url, externalSignal);
      } catch (error) {
        const retryable = error.skycastType === "timeout" || error.skycastType === "network";
        if (!retryable || attempt === MAX_ATTEMPTS || (externalSignal && externalSignal.aborted)) {
          throw error;
        }
        lastError = error;
        await waitBeforeRetry(externalSignal);
      }
    }
    throw lastError;
  }

  function toLocation(result) {
    if (!result || !Number.isFinite(result.latitude) || !Number.isFinite(result.longitude)) {
      return null;
    }
    return {
      id: result.id != null ? String(result.id) : `${result.latitude},${result.longitude}`,
      name: stringOrNull(result.name) || "Unknown location",
      country: stringOrNull(result.country) || "",
      countryCode: stringOrNull(result.country_code) || "",
      admin1: stringOrNull(result.admin1) || "",
      latitude: result.latitude,
      longitude: result.longitude
    };
  }

  function normalizeCountryHint(value) {
    const normalized = normalizeName(value);
    const aliases = {
      uk: "united kingdom",
      gb: "united kingdom",
      "u k": "united kingdom",
      usa: "united states",
      us: "united states",
      "u s": "united states",
      "u s a": "united states",
      uae: "united arab emirates"
    };
    return aliases[normalized] || normalized;
  }

  function matchesCountryHint(location, countryHint) {
    if (!countryHint) return false;
    const hint = normalizeCountryHint(countryHint);
    if (!hint) return false;
    const country = normalizeName(location.country);
    const code = normalizeName(location.countryCode);
    const admin1 = normalizeName(location.admin1);
    return country === hint || code === hint || country.includes(hint) || hint.includes(country) || admin1 === hint;
  }

  function scoreLocation(location, queryName, countryHint) {
    const exactName = normalizeName(location.name) === normalizeName(queryName);
    const countryMatch = matchesCountryHint(location, countryHint);
    const population = typeof location.population === "number" ? location.population : 0;
    return (exactName ? 1000000 : 0) + (countryMatch ? 500000 : 0) + population;
  }

  async function lookupLocations(name, signal) {
    const url = new URL(GEOCODING_ENDPOINT);
    url.searchParams.set("name", name);
    url.searchParams.set("count", "8");
    url.searchParams.set("language", "en");
    url.searchParams.set("format", "json");
    const data = await fetchJson(url.toString(), signal);
    return Array.isArray(data.results) ? data.results : [];
  }

  async function searchLocations(query, options) {
    const trimmed = String(query || "").trim();
    if (trimmed.length < 2) {
      throw apiError("invalid-input", "Enter at least two letters of a city name.");
    }

    const signal = options && options.signal;
    const queryName = trimmed.split(",")[0].trim() || trimmed;
    const countryHint = trimmed.includes(",") ? trimmed.split(",").slice(1).join(",").trim() : "";

    let rawResults = await lookupLocations(trimmed, signal);

    // Some inputs like "London, UK" return no results for the full string.
    // Fall back to the city name, then prefer matches for the hinted country.
    if (rawResults.length === 0 && countryHint && normalizeName(queryName) !== normalizeName(trimmed)) {
      rawResults = await lookupLocations(queryName, signal);
    }

    const locations = rawResults
      .map((result) => ({
        ...toLocation(result),
        population: typeof result.population === "number" ? result.population : 0
      }))
      .filter((location) => location && location.name);

    if (locations.length === 0) {
      throw apiError("not-found", `We couldn't find "${trimmed}". Try a different city name or add a country, for example "Paris, France".`);
    }

    locations.sort((a, b) => scoreLocation(b, queryName, countryHint) - scoreLocation(a, queryName, countryHint));
    const best = locations[0];
    return { locations, best };
  }

  function normalizeForecast(data) {
    const current = data.current && typeof data.current === "object" ? data.current : null;
    const daily = data.daily && typeof data.daily === "object" ? data.daily : null;
    const dailyTimes = daily && Array.isArray(daily.time) ? daily.time : [];

    if (!current || dailyTimes.length === 0) {
      throw apiError("api", "The weather service did not provide complete forecast information. Please try again.");
    }

    const days = dailyTimes.slice(0, 5).map((date, index) => ({
      date: stringOrNull(date),
      weatherCode: numberOrNull(daily.weather_code && daily.weather_code[index]),
      high: numberOrNull(daily.temperature_2m_max && daily.temperature_2m_max[index]),
      low: numberOrNull(daily.temperature_2m_min && daily.temperature_2m_min[index]),
      sunrise: stringOrNull(daily.sunrise && daily.sunrise[index]),
      sunset: stringOrNull(daily.sunset && daily.sunset[index]),
      precipitationProbability: numberOrNull(daily.precipitation_probability_max && daily.precipitation_probability_max[index])
    }));

    const units = data.current_units && typeof data.current_units === "object" ? data.current_units : {};
    const pressure = numberOrNull(current.pressure_msl) != null
      ? numberOrNull(current.pressure_msl)
      : numberOrNull(current.surface_pressure);

    return {
      observedAt: stringOrNull(current.time),
      timezone: stringOrNull(data.timezone),
      current: {
        temperature: numberOrNull(current.temperature_2m),
        feelsLike: numberOrNull(current.apparent_temperature),
        humidity: numberOrNull(current.relative_humidity_2m),
        weatherCode: numberOrNull(current.weather_code),
        windSpeed: numberOrNull(current.wind_speed_10m),
        windSpeedUnit: stringOrNull(units.wind_speed_10m) || "km/h",
        windDirection: numberOrNull(current.wind_direction_10m),
        visibility: numberOrNull(current.visibility),
        pressure,
        pressureUnit: stringOrNull(units.pressure_msl) || stringOrNull(units.surface_pressure) || "hPa",
        uvIndex: numberOrNull(current.uv_index)
      },
      daily: days
    };
  }

  async function fetchWeather(location, options) {
    if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) {
      throw apiError("invalid-input", "A valid location is required to load weather.");
    }

    const url = new URL(FORECAST_ENDPOINT);
    url.searchParams.set("latitude", String(location.latitude));
    url.searchParams.set("longitude", String(location.longitude));
    url.searchParams.set("current", CURRENT_VARIABLES);
    url.searchParams.set("daily", DAILY_VARIABLES);
    url.searchParams.set("timezone", "auto");
    url.searchParams.set("forecast_days", "5");
    url.searchParams.set("temperature_unit", "celsius");
    url.searchParams.set("wind_speed_unit", "kmh");

    const data = await fetchJson(url.toString(), options && options.signal);
    return normalizeForecast(data);
  }

  function describeWeatherCode(code) {
    const entry = WEATHER_CODES[code];
    return entry || { label: "Conditions unavailable", icon: "partly-cloudy" };
  }

  function windDirectionLabel(degrees) {
    if (!Number.isFinite(degrees)) return null;
    const index = Math.round(((degrees % 360) + 360) % 360 / 22.5) % 16;
    return COMPASS_POINTS[index];
  }

  global.SkycastAPI = {
    searchLocations,
    fetchWeather,
    describeWeatherCode,
    windDirectionLabel
  };
})(window);
