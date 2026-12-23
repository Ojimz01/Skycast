/* Skycast Open-Meteo API layer.
 * Geocoding and forecast requests, WMO code interpretation, and safe response
 * normalisation live here so dashboard rendering stays separate.
 */
(function (global) {
  "use strict";

  const GEOCODING_ENDPOINT = "https://geocoding-api.open-meteo.com/v1/search";
  const FORECAST_ENDPOINT = "https://api.open-meteo.com/v1/forecast";
  // Curated Nigerian states, FCT, cities and towns with real Open-Meteo coordinates.
  // GeoNames (which powers Open-Meteo Geocoding) does not index Nigerian state
  // names as searchable places, so those administrative names need a local index.
  const NIGERIA_GAZETTEER = Array.isArray(global.SkycastNigeriaLocations)
    ? global.SkycastNigeriaLocations
    : [];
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

  function normalizeMatch(value) {
    return normalizeName(value)
      .replace(/[^a-z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function toLocation(result, source) {
    if (!result || !Number.isFinite(result.latitude) || !Number.isFinite(result.longitude)) {
      return null;
    }
    return {
      id: result.id != null ? String(result.id) : `${result.latitude},${result.longitude}`,
      name: stringOrNull(result.name) || "Unknown location",
      country: stringOrNull(result.country) || "",
      countryCode: stringOrNull(result.countryCode != null ? result.countryCode : result.country_code) || "",
      admin1: stringOrNull(result.admin1) || "",
      admin2: stringOrNull(result.admin2) || "",
      latitude: result.latitude,
      longitude: result.longitude,
      timezone: stringOrNull(result.timezone) || "",
      featureCode: stringOrNull(result.featureCode != null ? result.featureCode : result.feature_code) || "",
      population: numberOrNull(result.population) || 0,
      type: result.type === "state" ? "state" : "place",
      source: source || "geocoding"
    };
  }

  function locationTypeLabel(location) {
    if (!location) return "";
    if (location.type === "state" || location.featureCode === "ADM1") return "State";
    if (location.featureCode === "PCLI") return "Country";
    if (location.featureCode === "PPLC") return "Capital city";
    if (location.featureCode === "PPLA") return "State capital";
    if (location.featureCode === "PPLA2") return "Regional capital";
    if (location.featureCode === "PPLA3" || location.featureCode === "PPLA4") return "Administrative seat";
    if (/^PPL/.test(location.featureCode)) {
      if (location.population >= 100000) return "City";
      if (location.population >= 10000) return "Town";
      return "Locality";
    }
    return "";
  }

  // Country qualifiers that Open-Meteo accepts as comma suffixes but that we
  // also want to translate into the unambiguous countryCode API parameter.
  // Two-letter codes like "CA" are intentionally omitted: they can be US state
  // abbreviations (e.g. "Los Angeles, CA"), where Open-Meteo gives admin1 priority.
  const COUNTRY_CODE_ALIASES = {
    uk: "GB", gb: "GB", britain: "GB", "great britain": "GB", "united kingdom": "GB",
    usa: "US", us: "US", "united states": "US", "united states of america": "US", america: "US",
    uae: "AE", "united arab emirates": "AE",
    nigeria: "NG", ng: "NG",
    "south africa": "ZA", za: "ZA",
    "new zealand": "NZ", nz: "NZ",
    australia: "AU", au: "AU",
    canada: "CA",
    japan: "JP", jp: "JP",
    france: "FR", fr: "FR",
    germany: "DE", de: "DE",
    india: "IN", in: "IN",
    china: "CN", cn: "CN",
    egypt: "EG", eg: "EG",
    kenya: "KE", ke: "KE",
    singapore: "SG", sg: "SG",
    ghana: "GH", gh: "GH"
  };

  const NIGERIA_STATE_NAMES = [
    ...NIGERIA_GAZETTEER
      .filter((entry) => entry.type === "state")
      .map((entry) => normalizeMatch(entry.name.replace(/\s*\(FCT\)$/, "").replace(/\s+State$/, ""))),
    "fct"
  ];

  function isPlaceFeature(featureCode) {
    if (!featureCode) return true;
    return /^(PPL|PCLI|ADM)/i.test(featureCode);
  }

  function matchesHintText(location, hint) {
    const h = normalizeMatch(hint);
    if (!h) return false;
    const candidates = [h];
    if (COUNTRY_CODE_ALIASES[h]) candidates.push(normalizeMatch(COUNTRY_CODE_ALIASES[h]));
    const country = normalizeMatch(location.country);
    const code = normalizeMatch(location.countryCode);
    const admin1 = normalizeMatch(location.admin1);
    return candidates.some((candidate) =>
      country === candidate || code === candidate || country.includes(candidate) ||
      candidate.includes(country) || admin1 === candidate || admin1.includes(candidate)
    );
  }

  function stateLabelFor(text) {
    const q = normalizeMatch(text);
    if (!q) return "";
    const base = q.replace(/\s+state$/, "")
      .replace(/\bfct\b/, "federal capital territory")
      .trim();
    const entry = NIGERIA_GAZETTEER.find((item) => {
      if (item.type !== "state") return false;
      const itemBase = normalizeMatch(item.name.replace(/\s*\(FCT\)$/, "").replace(/\s+State$/, ""));
      return itemBase === base || normalizeMatch(item.name) === q;
    });
    return entry ? entry.admin1 : "";
  }

  function gazetteerMatches(queryName) {
    const q = normalizeMatch(queryName);
    if (q.length < 2) return [];
    return NIGERIA_GAZETTEER
      .filter((entry) => {
        const name = normalizeMatch(entry.name);
        const base = normalizeMatch(entry.name.replace(/\s*\(FCT\)$/, "").replace(/\s+State$/, ""));
        const stateForm = q === `${base} state` || q === `${base} fct` || q === `${base} state fct`;
        return name === q || name.startsWith(q) || base === q || base.startsWith(q) || stateForm;
      })
      .map((entry) => toLocation(entry, "gazetteer"));
  }

  function dedupeLocations(locations) {
    const seenIds = new Set();
    const seenCoords = new Set();
    return locations.filter((location) => {
      if (!location) return false;
      const name = normalizeMatch(location.name);
      const coordKey = `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)},${name}`;
      if (seenIds.has(location.id) || seenCoords.has(coordKey)) return false;
      seenIds.add(location.id);
      seenCoords.add(coordKey);
      return true;
    });
  }

  function scoreLocation(location, context) {
    const q = normalizeMatch(context.queryName);
    const name = normalizeMatch(location.name);
    const base = normalizeMatch(location.name.replace(/\s*\(FCT\)$/, "").replace(/\s+State$/, ""));
    const exactName = name === q || base === q;
    const prefix = name.startsWith(q) || base.startsWith(q);
    const stateMatch = context.stateBonus > 0 && NIGERIA_STATE_NAMES.includes(q) &&
      (location.type === "state" || location.featureCode === "ADM1") &&
      (base === q || name.startsWith(q) || (q === "fct" && name.endsWith("fct")));
    const countryHintMatch = context.qualifier ? matchesHintText(location, context.qualifier) : false;
    const population = Math.min(location.population || 0, 10000000);

    let score = population / 10000;
    if (exactName) score += 1200000;
    else if (prefix) score += 300000;
    if (stateMatch) score += context.stateBonus;
    if (countryHintMatch) score += 600000;
    if (context.countryCode && location.countryCode === context.countryCode) score += 400000;
    if (context.nigeriaQuery) {
      score += location.countryCode === "NG" ? 700000 : -1500000;
    }
    if (location.type === "state") score += context.hasExactCity ? -400000 : 200000;
    if (context.stateQuery && location.source === "gazetteer" && location.type !== "state") score += 600000;
    if (location.featureCode === "PPLC" || location.featureCode === "PPLA") score += 120000;
    if (!isPlaceFeature(location.featureCode)) score -= 3000000;
    if (location.featureCode === "PPLX") score -= 200000;
    return score;
  }

  async function lookupLocations(name, options) {
    const url = new URL(GEOCODING_ENDPOINT);
    url.searchParams.set("name", name);
    url.searchParams.set("count", String((options && options.count) || 10));
    url.searchParams.set("language", "en");
    url.searchParams.set("format", "json");
    if (options && options.countryCode) {
      url.searchParams.set("countryCode", options.countryCode);
    }
    const data = await fetchJson(url.toString(), options && options.signal);
    return Array.isArray(data.results) ? data.results : [];
  }

  async function searchLocations(query, options) {
    const trimmed = String(query || "").trim();
    if (trimmed.length < 2) {
      throw apiError("invalid-input", "Enter at least two letters of a city, town, state or country name.");
    }

    const signal = options && options.signal;
    const limit = Math.min(Math.max((options && options.limit) || 6, 1), 20);
    // Open-Meteo uses the text between the first and second comma as the
    // country or admin1 qualifier; additional commas are ignored.
    const parts = trimmed.split(",");
    const queryName = parts[0].trim() || trimmed;
    const qualifier = (parts[1] || "").trim();
    const qualifierCode = COUNTRY_CODE_ALIASES[normalizeMatch(qualifier)] || "";
    const nigeriaStateQuery = NIGERIA_STATE_NAMES.includes(normalizeMatch(queryName)) ||
      NIGERIA_STATE_NAMES.includes(normalizeMatch(qualifier));
    const stateLabel = stateLabelFor(queryName) || stateLabelFor(qualifier);
    const nigeriaQuery = nigeriaStateQuery || Boolean(stateLabel) ||
      (qualifier && (qualifierCode === "NG" || normalizeMatch(qualifier) === "nigeria"));
    const countryCode = qualifierCode || (nigeriaStateQuery || stateLabel ? "NG" : "");

    let rawResults = await lookupLocations(trimmed, { signal, count: 20, countryCode });
    if (rawResults.length === 0 && countryCode && normalizeMatch(queryName) !== normalizeMatch(trimmed)) {
      rawResults = await lookupLocations(queryName, { signal, count: 20, countryCode });
    }
    // Some "City, Country" forms have no exact qualifier match in GeoNames;
    // retry with the countryCode filter where known, or unfiltered otherwise.
    if (rawResults.length === 0 && qualifier && !countryCode) {
      rawResults = await lookupLocations(queryName, { signal, count: 20 });
    }

    const geocoded = rawResults
      .map((result) => toLocation(result, "geocoding"))
      .filter((location) => location && location.name);
    const curated = nigeriaQuery || !qualifier || stateLabel ? gazetteerMatches(queryName) : [];
    if (stateLabel) {
      // A state search returns the state plus relevant cities/towns inside it,
      // not unrelated same-named villages in other states.
      curated.push(...NIGERIA_GAZETTEER
        .filter((entry) => normalizeMatch(entry.admin1) === normalizeMatch(stateLabel))
        .map((entry) => toLocation(entry, "gazetteer")));
    }
    let locations = dedupeLocations([...curated, ...geocoded]);

    if (stateLabel) {
      const stateKey = normalizeMatch(stateLabel);
      const inState = locations.filter((location) => normalizeMatch(location.admin1) === stateKey);
      if (inState.length > 0) locations = inState;
    }

    const qNorm = normalizeMatch(queryName);
    const hasExactCity = locations.some((location) =>
      location.type !== "state" &&
      location.countryCode === "NG" &&
      (location.source === "gazetteer" || location.population >= 10000) &&
      normalizeMatch(location.name) === qNorm);
    const context = {
      queryName, qualifier, countryCode, nigeriaQuery, hasExactCity,
      stateBonus: hasExactCity ? 0 : 1500000,
      stateQuery: Boolean(stateLabel)
    };
    locations.sort((a, b) => scoreLocation(b, context) - scoreLocation(a, context));

    // Drop landmarks (airports, mountains, islands) when enough real places exist.
    const placesOnly = locations.filter((location) => isPlaceFeature(location.featureCode));
    if (placesOnly.length > 0) locations = placesOnly;

    // Never silently choose an unrelated country/admin1 when a qualifier was given.
    if (qualifier && locations.length > 0 &&
        !locations.some((location) => matchesHintText(location, qualifier))) {
      locations = [];
    }

    if (locations.length === 0) {
      throw apiError("not-found",
        `We couldn't find "${trimmed}". Try a city, town or state name, or add a country, for example "Paris, France".`);
    }

    return { locations: locations.slice(0, limit), best: locations[0] };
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
    windDirectionLabel,
    locationTypeLabel
  };
})(window);
