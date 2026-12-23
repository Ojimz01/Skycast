/* Skycast dashboard state, rendering, and interactions.
 * API and geocoding requests are handled by js/weather-api.js.
 */
(function () {
  "use strict";

  const API = window.SkycastAPI;

  // Coordinates only: used as the default live-weather location on first load.
  // No sample weather values exist anywhere in this file.
  const DEFAULT_LOCATION = {
    id: "2179537",
    name: "Wellington",
    country: "New Zealand",
    countryCode: "NZ",
    admin1: "Wellington Region",
    latitude: -41.28664,
    longitude: 174.77557
  };

  const WEATHER_CACHE_TTL = 10 * 60 * 1000;
  const GEOCODE_CACHE_TTL = 24 * 60 * 60 * 1000;
  const UNIT_STORAGE_KEY = "skycast-unit";
  const RECENT_STORAGE_KEY = "skycast-recent-searches";

  const detailCards = [
    { key: "humidity", label: "Humidity", icon: "humidity", description: "Relative humidity" },
    { key: "pressure", label: "Pressure", icon: "pressure", description: "Atmospheric pressure" },
    { key: "uv", label: "UV index", icon: "uv", description: "Sun exposure" },
    { key: "wind", label: "Wind speed", icon: "wind-detail", description: "Current wind" },
    { key: "direction", label: "Wind direction", icon: "compass", description: "Wind is coming from" },
    { key: "visibility", label: "Visibility", icon: "visibility", description: "Distance you can see" },
    { key: "precipitation", label: "Precipitation", icon: "drop", description: "Chance of rain today" },
    { key: "sun", label: "Sunrise & sunset", icon: "sun-detail", description: "Local times" }
  ];

  const iconMarkup = {
    humidity: '<path d="M12 3.5S6.5 10 6.5 14.5a5.5 5.5 0 0 0 11 0C17.5 10 12 3.5 12 3.5Z"/><path d="M9.5 15.5a2.5 2.5 0 0 0 2.5 2.5"/>',
    pressure: '<path d="M4.5 16a9 9 0 1 1 15 0"/><path d="m12 13 3.5-4"/><circle cx="12" cy="13.5" r="1.5"/><path d="M6.5 18.5h11"/>',
    uv: '<circle cx="12" cy="15" r="4"/><path d="M12 3v3M5.6 6.6l2.1 2.1m8.6-2.1-2.1 2.1M2.5 15h2.2m14.6 0h2.2"/>',
    "wind-detail": '<path d="M3 8h13a3 3 0 1 0-2.9-3.8M3 12h17a2.5 2.5 0 1 1-2.4 3.2M3 16h9a2.5 2.5 0 1 1-2.4 3.2"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2.3 4.7-4.7 2.3 2.3-4.7 4.7-2.3Z"/>',
    visibility: '<path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/>',
    drop: '<path d="M12 3.5S6 10.5 6 15a6 6 0 0 0 12 0c0-4.5-6-11.5-6-11.5Z"/><path d="M9.5 15.5a2.5 2.5 0 0 0 2.5 2.5"/>',
    "sun-detail": '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'
  };

  const elements = {
    themeSelect: document.querySelector("#theme-select"),
    searchForm: document.querySelector("#search-form"),
    searchInput: document.querySelector("#city-search"),
    searchError: document.querySelector("#search-error"),
    searchStatus: document.querySelector("#search-status"),
    suggestions: document.querySelector("#suggestions"),
    locationMatches: document.querySelector("#location-matches"),
    weatherError: document.querySelector("#weather-error"),
    weatherErrorTitle: document.querySelector("#weather-error-title"),
    weatherErrorMessage: document.querySelector("#weather-error-message"),
    retryButton: document.querySelector("#retry-button"),
    currentCard: document.querySelector("#current"),
    cityName: document.querySelector("#city-name"),
    countryCode: document.querySelector("#country-code"),
    localTime: document.querySelector("#local-time"),
    liveBadge: document.querySelector("#live-badge"),
    currentIcon: document.querySelector("#current-icon"),
    heroIconUse: document.querySelector("#hero-icon-use"),
    currentTemperature: document.querySelector("#current-temperature"),
    currentCondition: document.querySelector("#current-condition"),
    feelsLike: document.querySelector("#feels-like"),
    highTemperature: document.querySelector("#high-temperature"),
    lowTemperature: document.querySelector("#low-temperature"),
    detailsGrid: document.querySelector("#details-grid"),
    forecastGrid: document.querySelector("#forecast-grid"),
    recentSearches: document.querySelector("#recent-searches"),
    unitButtons: document.querySelectorAll(".unit-button")
  };

  const geocodeCache = new Map();
  const weatherCache = new Map();

  let selectedUnit = readStoredUnit();
  let currentLocation = null;
  let currentWeather = null;
  let lastAttemptedLocation = DEFAULT_LOCATION;
  let lastFailedQuery = null;
  let currentMatches = [];
  let currentSuggestions = [];
  let recentCities = readStoredRecent();
  let activeController = null;
  let suggestionController = null;
  let suggestionTimer = null;
  let suggestionSequence = 0;
  let requestSequence = 0;

  function readStoredUnit() {
    try {
      const stored = localStorage.getItem(UNIT_STORAGE_KEY);
      return stored === "fahrenheit" ? "fahrenheit" : "celsius";
    } catch (error) {
      console.warn("Could not read the saved temperature unit.", error);
      return "celsius";
    }
  }

  function saveStoredUnit(unit) {
    try {
      localStorage.setItem(UNIT_STORAGE_KEY, unit);
    } catch (error) {
      console.warn("Could not save the temperature unit.", error);
    }
  }

  function readStoredRecent() {
    try {
      const parsed = JSON.parse(localStorage.getItem(RECENT_STORAGE_KEY) || "[]");
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((city) => city && typeof city.name === "string" && Number.isFinite(city.latitude) && Number.isFinite(city.longitude))
        .slice(0, 5)
        .map((city) => ({
          id: city.id != null ? String(city.id) : `${city.latitude},${city.longitude}`,
          name: city.name,
          country: typeof city.country === "string" ? city.country : "",
          countryCode: typeof city.countryCode === "string" ? city.countryCode : "",
          admin1: typeof city.admin1 === "string" ? city.admin1 : "",
          latitude: city.latitude,
          longitude: city.longitude
        }));
    } catch (error) {
      return [];
    }
  }

  function saveStoredRecent(cities) {
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(cities));
    } catch (error) {
      console.warn("Could not save recent searches.", error);
    }
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function localIcon(name, className = "") {
    return `<svg class="${className}" aria-hidden="true"><use href="assets/icons/weather-icons.svg#${escapeHtml(name)}"></use></svg>`;
  }

  function temperatureLabel(celsius) {
    if (typeof celsius !== "number" || !Number.isFinite(celsius)) return "—";
    const temperature = selectedUnit === "fahrenheit"
      ? (celsius * 9) / 5 + 32
      : celsius;
    return `${Math.round(temperature)}°`;
  }

  function formatClock(isoLocalTime) {
    const match = typeof isoLocalTime === "string" ? isoLocalTime.match(/T(\d{2}):(\d{2})/) : null;
    if (!match) return null;
    const date = new Date(2000, 0, 1, Number(match[1]), Number(match[2]));
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
  }

  function formatDayLabel(dateString, index) {
    if (index === 0) return "Today";
    if (index === 1) return "Tomorrow";
    if (typeof dateString !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return `Day ${index + 1}`;
    return new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" })
      .format(new Date(`${dateString}T12:00:00Z`));
  }

  function locationKey(location) {
    return `${Number(location.latitude).toFixed(3)},${Number(location.longitude).toFixed(3)}`;
  }

  function getCached(cache, key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expires) {
      cache.delete(key);
      return null;
    }
    return entry.value;
  }

  function setCached(cache, key, value, ttl) {
    if (cache.size > 40) cache.clear();
    cache.set(key, { value, expires: Date.now() + ttl });
  }

  function beginRequest() {
    if (activeController) activeController.abort();
    activeController = new AbortController();
    requestSequence += 1;
    return { runId: requestSequence, signal: activeController.signal };
  }

  function setStatus(message) {
    if (!message) {
      elements.searchStatus.hidden = true;
      elements.searchStatus.textContent = "";
      return;
    }
    elements.searchStatus.textContent = message;
    elements.searchStatus.hidden = false;
  }

  function setBadge(state) {
    elements.liveBadge.classList.remove("is-updating", "is-error");
    if (state === "loading") {
      elements.liveBadge.classList.add("is-updating");
      elements.liveBadge.innerHTML = '<span aria-hidden="true"></span> UPDATING';
    } else if (state === "error") {
      elements.liveBadge.classList.add("is-error");
      elements.liveBadge.innerHTML = '<span aria-hidden="true"></span> NO DATA';
    } else {
      elements.liveBadge.innerHTML = '<span aria-hidden="true"></span> LIVE';
    }
  }

  function hideErrors() {
    elements.searchError.hidden = true;
    elements.searchError.textContent = "";
    elements.searchInput.removeAttribute("aria-invalid");
    elements.weatherError.hidden = true;
    elements.weatherErrorMessage.textContent = "";
  }

  function showSearchError(message) {
    elements.searchError.textContent = message;
    elements.searchError.hidden = false;
    elements.searchInput.setAttribute("aria-invalid", "true");
    setBadge("error");
  }

  function showWeatherError(error, locationName) {
    const connectionIssue = ["offline", "network", "timeout"].includes(error.skycastType);
    elements.weatherErrorTitle.textContent = connectionIssue ? "Connection problem" : "Weather unavailable";
    const base = error.message.replace(/\.$/, "");
    elements.weatherErrorMessage.textContent = locationName
      ? `${base} for ${locationName}.`
      : `${base}.`;
    elements.weatherError.hidden = false;
    setBadge("error");
  }

  function setLoadingState(isLoading) {
    elements.currentCard.classList.toggle("is-loading", isLoading);
    elements.detailsGrid.classList.toggle("is-loading", isLoading);
    elements.forecastGrid.classList.toggle("is-loading", isLoading);
    elements.currentCard.setAttribute("aria-busy", String(isLoading));
    elements.detailsGrid.setAttribute("aria-busy", String(isLoading));
    elements.forecastGrid.setAttribute("aria-busy", String(isLoading));
  }

  function setPlaceholder(message) {
    const markup = `<p class="placeholder-message">${escapeHtml(message)}</p>`;
    elements.detailsGrid.innerHTML = markup;
    elements.forecastGrid.innerHTML = markup;
  }

  function clearWeatherDisplay() {
    currentWeather = null;
    elements.cityName.textContent = "Loading…";
    elements.countryCode.hidden = true;
    elements.countryCode.textContent = "";
    elements.localTime.textContent = "Fetching live weather…";
    elements.currentTemperature.textContent = "—";
    elements.currentCondition.textContent = "Loading current conditions…";
    elements.feelsLike.textContent = "—";
    elements.highTemperature.textContent = "—";
    elements.lowTemperature.textContent = "—";
    elements.currentIcon.innerHTML = "";
    setPlaceholder("Loading live weather…");
    setLoadingState(true);
    setBadge("loading");
  }

  function uvLabel(uv) {
    if (!Number.isFinite(uv)) return "Sun exposure";
    if (uv < 3) return "Low";
    if (uv < 6) return "Moderate";
    if (uv < 8) return "High";
    if (uv < 11) return "Very high";
    return "Extreme";
  }

  function formatUv(uv) {
    if (!Number.isFinite(uv)) return "—";
    return Number.isInteger(uv) ? String(uv) : uv.toFixed(1);
  }

  function renderDetails(weather) {
    const c = weather.current;
    const today = weather.daily[0] || {};
    const windUnit = c.windSpeedUnit || "km/h";
    const pressureUnit = c.pressureUnit || "hPa";
    const direction = API.windDirectionLabel(c.windDirection);
    const sunrise = formatClock(today.sunrise);
    const sunset = formatClock(today.sunset);

    const values = {
      humidity: c.humidity == null ? "—" : `${Math.round(c.humidity)}%`,
      pressure: c.pressure == null ? "—" : `${Math.round(c.pressure)} ${pressureUnit}`,
      uv: formatUv(c.uvIndex),
      wind: c.windSpeed == null ? "—" : `${Math.round(c.windSpeed)} ${windUnit}`,
      direction: direction || "—",
      visibility: c.visibility == null
        ? "—"
        : c.visibility >= 1000
          ? `${(c.visibility / 1000).toFixed(1)} km`
          : `${Math.round(c.visibility)} m`,
      precipitation: today.precipitationProbability == null ? "—" : `${Math.round(today.precipitationProbability)}%`,
      sun: sunrise && sunset ? `${sunrise} – ${sunset}` : "—"
    };

    const descriptions = {
      uv: uvLabel(c.uvIndex),
      direction: Number.isFinite(c.windDirection) ? `From ${Math.round(c.windDirection)}°` : "Wind is coming from",
      precipitation: today.precipitationProbability == null ? "Chance of rain" : "Chance of rain today"
    };

    elements.detailsGrid.innerHTML = detailCards.map((card) => `
      <article class="detail-card">
        <span class="detail-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7">${iconMarkup[card.icon]}</svg>
        </span>
        <div>
          <p class="detail-label">${card.label}</p>
          <p class="detail-value">${escapeHtml(values[card.key])}<span class="detail-description">${escapeHtml(descriptions[card.key] || card.description)}</span></p>
        </div>
      </article>
    `).join("");
  }

  function renderForecast(days) {
    if (!Array.isArray(days) || days.length === 0) {
      elements.forecastGrid.innerHTML = '<p class="placeholder-message">Forecast information is unavailable right now.</p>';
      return;
    }

    elements.forecastGrid.innerHTML = days.map((day, index) => {
      const condition = API.describeWeatherCode(day.weatherCode);
      const label = formatDayLabel(day.date, index);
      return `
        <article class="forecast-card">
          <p class="forecast-day" title="${escapeHtml(day.date || "")}" aria-label="${escapeHtml(label)}${day.date ? `, ${escapeHtml(day.date)}` : ""}">${escapeHtml(label)}</p>
          ${localIcon(condition.icon, "forecast-icon")}
          <p class="forecast-condition">${escapeHtml(condition.label)}</p>
          <div class="forecast-temperatures">
            <span>${temperatureLabel(day.high)}</span>
            <span class="forecast-low">${temperatureLabel(day.low)}</span>
          </div>
        </article>
      `;
    }).join("");
  }

  function renderWeather() {
    if (!currentWeather || !currentLocation) return;

    const c = currentWeather.current;
    const today = currentWeather.daily[0] || {};
    const condition = API.describeWeatherCode(c.weatherCode);
    const observedTime = formatClock(currentWeather.observedAt);
    const region = [currentLocation.admin1, currentLocation.country]
      .filter(Boolean)
      .join(", ");

    elements.cityName.textContent = currentLocation.name;
    elements.countryCode.textContent = currentLocation.countryCode || "—";
    elements.countryCode.hidden = !currentLocation.countryCode;
    elements.localTime.textContent = observedTime
      ? `${region ? `${region} · ` : ""}Local time ${observedTime}`
      : `${region || "Live conditions"}`;
    const stateNote = currentLocation.type === "state" || currentLocation.featureCode === "ADM1"
      ? " · State weather is sampled at the capital's coordinates"
      : "";
    if (currentWeather.timezone) {
      elements.localTime.title = `Time zone: ${currentWeather.timezone}${stateNote}`;
    } else if (stateNote) {
      elements.localTime.title = stateNote.trim();
    } else {
      elements.localTime.removeAttribute("title");
    }

    elements.currentCondition.textContent = condition.label;
    elements.currentTemperature.textContent = temperatureLabel(c.temperature);
    elements.feelsLike.textContent = temperatureLabel(c.feelsLike);
    elements.highTemperature.textContent = temperatureLabel(today.high);
    elements.lowTemperature.textContent = temperatureLabel(today.low);
    elements.heroIconUse.setAttribute("href", `assets/icons/weather-icons.svg#${condition.icon}`);
    elements.currentIcon.innerHTML = localIcon(condition.icon);

    renderDetails(currentWeather);
    renderForecast(currentWeather.daily);
  }

  function renderRecentSearches() {
    if (recentCities.length === 0) {
      elements.recentSearches.innerHTML = '<p class="empty-recent">Your recent city searches will appear here.</p>';
      return;
    }

    elements.recentSearches.innerHTML = recentCities.map((city) => {
      const ambiguous = recentCities.some((other) =>
        other.id !== city.id &&
        other.name === city.name &&
        other.countryCode === city.countryCode
      );
      const parts = [city.name, ambiguous && city.admin1 ? city.admin1 : null, city.countryCode].filter(Boolean);
      const label = parts.join(", ");
      const fullLabel = [city.name, city.admin1, city.country].filter(Boolean).join(", ");
      return `<button class="recent-chip" type="button" data-city="${escapeHtml(city.name)}" data-location-id="${escapeHtml(city.id)}" title="${escapeHtml(fullLabel)}" aria-label="Show weather for ${escapeHtml(fullLabel)}">${escapeHtml(label)}</button>`;
    }).join("");
  }

  function addRecentCity(location) {
    recentCities = [location, ...recentCities.filter((recent) => recent.id !== location.id)].slice(0, 5);
    saveStoredRecent(recentCities);
    renderRecentSearches();
  }

  function locationMeta(location) {
    const region = [location.admin1, location.countryCode || location.country]
      .filter(Boolean)
      .join(", ");
    const type = API.locationTypeLabel(location);
    return type ? `${region ? `${region} · ` : ""}${type}` : region;
  }

  function hideSuggestions() {
    suggestionSequence += 1;
    clearTimeout(suggestionTimer);
    suggestionTimer = null;
    if (suggestionController) suggestionController.abort();
    suggestionController = null;
    currentSuggestions = [];
    elements.suggestions.hidden = true;
    elements.suggestions.innerHTML = "";
  }

  function renderSuggestions(locations) {
    currentSuggestions = locations;
    if (locations.length === 0) {
      elements.suggestions.innerHTML = '<p class="suggestion-empty">No matching locations found. Try a city, town, state or country name.</p>';
      elements.suggestions.hidden = false;
      return;
    }
    elements.suggestions.innerHTML = locations.map((location, index) => {
      const meta = locationMeta(location);
      return `<button class="suggestion-item" type="button" data-suggestion-index="${index}" aria-label="Show weather for ${escapeHtml([location.name, meta].filter(Boolean).join(", "))}">
        <span class="suggestion-name">${escapeHtml(location.name)}</span>
        ${meta ? `<span class="suggestion-meta">${escapeHtml(meta)}</span>` : ""}
      </button>`;
    }).join("");
    elements.suggestions.hidden = false;
  }

  function loadSuggestions(value) {
    clearTimeout(suggestionTimer);
    const trimmed = String(value || "").trim();
    if (trimmed.length < 2) {
      hideSuggestions();
      return;
    }
    if (suggestionController) suggestionController.abort();
    suggestionController = new AbortController();
    const runId = ++suggestionSequence;
    const signal = suggestionController.signal;
    suggestionTimer = setTimeout(async () => {
      try {
        const result = await API.searchLocations(trimmed, { signal, limit: 6 });
        if (runId !== suggestionSequence) return;
        renderSuggestions(result.locations);
      } catch (error) {
        if (runId !== suggestionSequence || error.skycastType === "cancelled") return;
        renderSuggestions([]);
      }
    }, 220);
  }

  async function selectSuggestion(index) {
    const location = currentSuggestions[index];
    if (!location) return;
    const alternatives = currentSuggestions;
    hideSuggestions();
    const { runId, signal } = beginRequest();
    hideErrors();
    elements.locationMatches.hidden = true;
    elements.locationMatches.innerHTML = "";
    clearWeatherDisplay();
    await loadWeatherForLocation(location, { runId, signal, recordRecent: true, clearInput: true });
    if (runId === requestSequence && currentWeather) {
      renderLocationMatches(alternatives, location);
    }
    document.querySelector("#current").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderLocationMatches(locations, selected) {
    currentMatches = locations;
    const alternatives = locations
      .filter((location) => location.id !== selected.id)
      .slice(0, 4);

    if (alternatives.length === 0) {
      elements.locationMatches.hidden = true;
      elements.locationMatches.innerHTML = "";
      return;
    }

    elements.locationMatches.innerHTML = `<span class="location-matches-label">Other matches:</span>${alternatives.map((location) => {
      const meta = locationMeta(location);
      const label = meta ? `${location.name}, ${meta}` : location.name;
      return `<button class="location-match" type="button" data-match-id="${escapeHtml(location.id)}" aria-label="Show weather for ${escapeHtml(label)}">${escapeHtml(label)}</button>`;
    }).join("")}`;
    elements.locationMatches.hidden = false;
  }

  function setLocationHeader(location) {
    elements.cityName.textContent = location.name;
    elements.countryCode.textContent = location.countryCode || "—";
    elements.countryCode.hidden = !location.countryCode;
    elements.localTime.textContent = `Fetching live weather for ${location.name}…`;
  }

  async function loadWeatherForLocation(location, context) {
    const { runId, signal } = context;
    if (runId !== requestSequence) return;
    lastAttemptedLocation = location;
    lastFailedQuery = null;
    setStatus(`Loading weather for ${location.name}…`);
    setLocationHeader(location);

    try {
      const key = locationKey(location);
      let weather = getCached(weatherCache, key);
      if (!weather) {
        weather = await API.fetchWeather(location, { signal });
        setCached(weatherCache, key, weather, WEATHER_CACHE_TTL);
      }
      if (runId !== requestSequence) return;

      currentLocation = location;
      currentWeather = weather;
      renderWeather();
      setLoadingState(false);
      setBadge("live");
      setStatus("");
      hideErrors();
      if (context.recordRecent) addRecentCity(location);
      if (context.clearInput) {
        elements.searchInput.value = "";
        elements.searchInput.removeAttribute("aria-invalid");
      }
    } catch (error) {
      if (error.skycastType === "cancelled" || runId !== requestSequence) return;
      clearWeatherDisplay();
      setPlaceholder("Weather information is unavailable.");
      elements.cityName.textContent = location.name;
      elements.countryCode.textContent = location.countryCode || "—";
      elements.countryCode.hidden = !location.countryCode;
      elements.localTime.textContent = "Conditions unavailable";
      elements.currentCondition.textContent = "Conditions unavailable";
      setLoadingState(false);
      setStatus("");
      showWeatherError(error, location.name);
    }
  }

  async function searchCity(query) {
    const trimmed = String(query || "").trim();
    if (trimmed.length < 2) {
      showSearchError("Enter at least two letters of a city name.");
      elements.searchInput.focus();
      return;
    }

    hideSuggestions();
    currentMatches = [];
    lastFailedQuery = trimmed;
    const { runId, signal } = beginRequest();
    hideErrors();
    elements.locationMatches.hidden = true;
    elements.locationMatches.innerHTML = "";
    clearWeatherDisplay();
    setStatus(`Finding “${trimmed}”…`);

    try {
      const cacheKey = trimmed.toLocaleLowerCase();
      let result = getCached(geocodeCache, cacheKey);
      if (!result) {
        result = await API.searchLocations(trimmed, { signal });
        setCached(geocodeCache, cacheKey, result, GEOCODE_CACHE_TTL);
      }
      if (runId !== requestSequence) return;

      elements.locationMatches.hidden = true;
      elements.locationMatches.innerHTML = "";
      await loadWeatherForLocation(result.best, {
        runId,
        signal,
        recordRecent: true,
        clearInput: true
      });
      if (runId === requestSequence && currentWeather) {
        renderLocationMatches(result.locations, result.best);
      }
    } catch (error) {
      if (error.skycastType === "cancelled" || runId !== requestSequence) return;
      clearWeatherDisplay();
      setLoadingState(false);
      setStatus("");
      // Clear the in-progress header text so no loading indicator remains after a failed search.
      elements.cityName.textContent = trimmed;
      elements.localTime.textContent = "Conditions unavailable";
      elements.currentCondition.textContent = "Conditions unavailable";
      setPlaceholder("Weather information is unavailable.");
      if (error.skycastType === "not-found" || error.skycastType === "invalid-input") {
        showSearchError(error.message);
      } else {
        showWeatherError(error, trimmed);
      }
    }
  }

  function applyTheme(preference) {
    const systemPrefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = preference === "system" ? (systemPrefersDark ? "dark" : "light") : preference;
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').setAttribute("content", theme === "dark" ? "#111a27" : "#f5f8fc");
  }

  function readThemePreference() {
    try {
      return localStorage.getItem("skycast-theme") || "system";
    } catch (error) {
      console.warn("Could not read the saved theme preference.", error);
      return "system";
    }
  }

  function saveThemePreference(preference) {
    try {
      localStorage.setItem("skycast-theme", preference);
    } catch (error) {
      console.warn("Could not save the theme preference.", error);
    }
  }

  elements.searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    searchCity(elements.searchInput.value);
  });

  elements.searchInput.addEventListener("input", () => {
    if (elements.searchInput.value.trim()) {
      elements.searchError.hidden = true;
      elements.searchInput.removeAttribute("aria-invalid");
    }
    loadSuggestions(elements.searchInput.value);
  });

  elements.suggestions.addEventListener("click", (event) => {
    const button = event.target.closest("[data-suggestion-index]");
    if (!button) return;
    selectSuggestion(Number(button.dataset.suggestionIndex));
  });

  document.addEventListener("click", (event) => {
    if (!elements.suggestions.hidden && !event.target.closest(".search-panel")) {
      hideSuggestions();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !elements.suggestions.hidden) hideSuggestions();
  });

  elements.recentSearches.addEventListener("click", (event) => {
    const button = event.target.closest("[data-location-id]");
    if (!button) return;
    const location = recentCities.find((city) => city.id === button.dataset.locationId);
    if (!location) return;

    hideSuggestions();
    const { runId, signal } = beginRequest();
    hideErrors();
    elements.locationMatches.hidden = true;
    elements.locationMatches.innerHTML = "";
    clearWeatherDisplay();
    loadWeatherForLocation(location, { runId, signal, recordRecent: false, clearInput: true });
    document.querySelector("#current").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  elements.locationMatches.addEventListener("click", (event) => {
    const button = event.target.closest("[data-match-id]");
    if (!button) return;
    const match = currentMatches.find((item) => item.id === button.dataset.matchId);
    if (!match) return;

    hideSuggestions();
    const { runId, signal } = beginRequest();
    hideErrors();
    elements.locationMatches.hidden = true;
    elements.locationMatches.innerHTML = "";
    clearWeatherDisplay();
    loadWeatherForLocation(match, { runId, signal, recordRecent: true, clearInput: true });
  });

  elements.retryButton.addEventListener("click", () => {
    if (lastFailedQuery) {
      searchCity(lastFailedQuery);
      return;
    }
    hideSuggestions();
    const { runId, signal } = beginRequest();
    hideErrors();
    elements.locationMatches.hidden = true;
    elements.locationMatches.innerHTML = "";
    clearWeatherDisplay();
    loadWeatherForLocation(lastAttemptedLocation, { runId, signal, recordRecent: true, clearInput: false });
  });

  elements.unitButtons.forEach((button) => {
    button.addEventListener("click", () => {
      selectedUnit = button.dataset.unit;
      saveStoredUnit(selectedUnit);
      elements.unitButtons.forEach((unitButton) => {
        const selected = unitButton === button;
        unitButton.classList.toggle("is-selected", selected);
        unitButton.setAttribute("aria-pressed", String(selected));
      });
      renderWeather();
    });
  });

  const savedTheme = readThemePreference();
  elements.themeSelect.value = ["system", "light", "dark"].includes(savedTheme) ? savedTheme : "system";
  applyTheme(elements.themeSelect.value);

  elements.themeSelect.addEventListener("change", () => {
    saveThemePreference(elements.themeSelect.value);
    applyTheme(elements.themeSelect.value);
  });

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (elements.themeSelect.value === "system") applyTheme("system");
  });

  elements.unitButtons.forEach((button) => {
    const selected = button.dataset.unit === selectedUnit;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });

  renderRecentSearches();

  const initialRequest = beginRequest();
  loadWeatherForLocation(DEFAULT_LOCATION, {
    runId: initialRequest.runId,
    signal: initialRequest.signal,
    recordRecent: false,
    clearInput: false
  });
})();
