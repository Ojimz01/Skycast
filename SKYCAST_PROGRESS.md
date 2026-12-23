# SKYCAST_PROGRESS

## Project
- Name: Skycast
- Live URL: https://skycast-ojimz.vercel.app/
- Repo: https://github.com/Ojimz01/Skycast (branch `main`)
- Stack: static HTML/CSS/Vanilla JS (no framework/build)
- Local dir: `C:\Users\OJIMZ\Desktop\Skycast`

## Architecture (actual)
- `index.html` — static UI shell; loads `css/style.css`, `js/weather-api.js`, `js/app.js`.
- `js/weather-api.js` — Open-Meteo geocoding + forecast requests, timeout/retry, response normalization, WMO code mapping, wind direction labels. Exposes `window.SkycastAPI`.
- `js/app.js` — state/rendering/events: search, recent searches, unit/theme persistence, request sequencing/abort, loading/error/success UI states.
- `assets/icons/weather-icons.svg` — local SVG sprite.
- `css/style.css` — responsive styles.

## Weather data flow
- Geocoding: `https://geocoding-api.open-meteo.com/v1/search?name=...&count=8&language=en&format=json`
- Forecast: `https://api.open-meteo.com/v1/forecast?latitude=...&longitude=...&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,visibility,is_day,pressure_msl,surface_pressure,uv_index&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max&timezone=auto&forecast_days=5&temperature_unit=celsius&wind_speed_unit=kmh`
- Temperatures stored as Celsius from API; converted to °F only in display (`F = C * 9/5 + 32`).
- Current temperature uses `current.temperature_2m` (not daily max). Daily high/low use daily max/min.

## Confirmed root causes / fixes
1. **Mixed loading/error/stale-weather UI (screenshot bug)** — old `loadWeatherForLocation` catch nulled condition but left previous city/temp/details/forecast/icon visible and did not fully reset state; geocoding catch could leave loading header text. Fixed by atomic clear+error+loading-stop in both catch paths (`8676077`, `59ae512/83cbe81`). Verified on production.
2. **Stale request mutating active state** — `loadWeatherForLocation` set location/cleared lastFailedQuery before stale-run guard. Fixed with top runId guard (`790201e`).
3. **Common city+country/abbreviation searches returning not found** — Open-Meteo geocoding returns empty for some formats like `London, UK` / `New York, USA` (while `Lagos, Nigeria` works). Fixed by fallback: retry with city-name part and prefer country-hint match (`js/weather-api.js`, this session).

## Files modified (deployed history)
- `8676077`: `js/weather-api.js`, `js/app.js`, `css/style.css`, `README.md`
- `59ae512`, `83cbe81`, `790201e`: `js/app.js`
- `24962e5`: `css/style.css`
- This session (pending commit): `js/weather-api.js`, `SKYCAST_PROGRESS.md`

## Tests performed (real API/UI)
- Nigerian cities (UI + API): Lagos, Abuja, Jos, Kaduna, Kano, Port Harcourt, Ibadan, Enugu, Benin City, Maiduguri, Calabar, Uyo. All resolved to correct NG locations/timezone (Africa/Lagos), displayed live current temp/conditions/details/5-day forecast. Temps plausible vs API (e.g. Jos 24°C/75°F cooler than Lagos 29°C/83°F).
- International (UI + API): London, New York, Tokyo, Paris, Dubai, Sydney, Toronto, Nairobi, Johannesburg, Wellington, Singapore, Cairo. All resolved to intended cities/countries/timezones; displayed values matched API (rounded).
- Search format fix tested locally: `London, UK` -> London GB; `New York, USA` -> New York US; `Lagos, Nigeria`/`Paris, France`/`Wellington, New Zealand` still correct.
- Invalid city: clear inline not-found error, no stale weather.
- Empty search: validation error.
- Unit conversion: C/F toggles consistently (no refetch) using `F=C*9/5+32`.
- Theme: Light/Dark/System + persistence.
- Failure states: simulated geocoding/forecast outages show clear error, stop loading, clear stale weather, Retry works.
- Responsive: 320/360/375/390/430/768/1024/1280/1440/1920 no horizontal overflow (prior verified).
- Console: no app errors in verified flows.

## Known limitations / notes
- Open-Meteo provides model-based weather/current conditions (not direct station thermometer readings); values are displayed honestly as API-returned data.
- No hourly forecast UI (not added; would be new feature/risk).
- Third-party API/network/rate limits can cause temporary failures; app has 20s timeout + 1 transient retry and clear retry UI.
- README contains a minor stale sentence about "Recent searches..." session-only in one place? (Current behavior is localStorage up to 5; README mostly updated but should be checked if editing README.)

## Git / deployment
- Latest deployed before this session: `790201e` (Vercel success).
- This session: geocoding fallback fix + progress file pending commit/push/deploy verification.
