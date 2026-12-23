# Skycast

Skycast is a responsive, frontend-only weather dashboard built with HTML, CSS, and vanilla JavaScript. Stage 2 displays live weather and a five-day forecast from the [Open-Meteo](https://open-meteo.com/) API. No API key is required for Open-Meteo's free non-commercial tier.

The project is a static site: `index.html` sits at the project root, all styling, scripts, and icons are local, and no build step, framework, or server-side code is required.

## Features

- Live current conditions and 5-day forecast for any city worldwide via Open-Meteo.
- City search with alternative location matches for ambiguous names.
- Celsius / Fahrenheit switch applied consistently to every temperature.
- System, Light, and Dark colour themes (manual choice saved in local storage).
- Detail cards for feels-like, humidity, wind speed and direction, visibility, precipitation chance, and sunrise/sunset.
- Recent searches for the current browser session.
- Loading, error, and retry states, in-memory caching, and protection against stale responses.
- Responsive layout for desktop and mobile screens, with accessible landmarks and controls.

## Technology stack

- **HTML5** — semantic markup and inline SVG `<use>` references
- **CSS3** — custom properties, grid/flex layout, dark/light themes, responsive media queries
- **Vanilla JavaScript (ES2018+)** — classic scripts (no bundler or ES modules), Fetch API, local storage
- **Open-Meteo API** — public geocoding and forecast endpoints (no key, no secrets)
- **Optional external resource** — Inter font from Google Fonts (falls back to system fonts)
- **Deployment** — any static host, including Vercel (no `vercel.json` or build configuration needed)

## Project structure

```text
Skycast/
├── index.html                      # Static entry point (dashboard markup)
├── README.md                       # Project and deployment documentation
├── .gitignore                      # Excludes dependencies, env files, secrets, temp artifacts
├── css/
│   └── style.css                   # Layout, theme variables, responsive styles
├── js/
│   ├── weather-api.js              # Open-Meteo geocoding + forecast, WMO code mapping
│   └── app.js                      # State, caching, rendering, units, themes
└── assets/
    └── icons/
        └── weather-icons.svg       # Local SVG icon sprite
```

## Run locally

Skycast needs an internet connection to reach Open-Meteo. Open `index.html` in a modern browser, or for reliable loading of the local SVG icon sprite start a small static server from this folder:

```powershell
python -m http.server 8000
```

Then visit `http://localhost:8000`.

The Inter font is loaded from Google Fonts when available. The layout, theme styles, and weather icons are local.

## Open-Meteo API

Skycast uses two public Open-Meteo endpoints directly from the browser (no backend, no API key, no secrets in the client):

| Purpose | Endpoint |
|---|---|
| City search / coordinates | `https://geocoding-api.open-meteo.com/v1/search` |
| Current conditions & 5-day forecast | `https://api.open-meteo.com/v1/forecast` |

Documentation: [Weather Forecast API](https://open-meteo.com/en/docs) and [Geocoding API](https://open-meteo.com/en/docs/geocoding-api). Weather data is provided by Open-Meteo from national weather services; location data is based on GeoNames.

## How geocoding works

- Submitting the search form calls the Geocoding API with `name=<query>`, `count=8`, `language=en`, and `format=json`. The query can include a country or admin-area qualifier, for example `Paris, France` or `Berlin, Germany`.
- Search is triggered only on form submission (not on every keystroke), keeping request volume low.
- Results are sorted so exact, more populous city matches come first. The best match is loaded immediately, and its city name, country name, and country code are displayed.
- When several locations match, compact "Other matches" buttons let you switch to a different city with the same or similar name (for example, Wellington in New Zealand versus Wellington in the United States).
- If no results are returned (or the name is shorter than two characters), a clear inline error explains what to try instead of showing weather for another city.

## How weather data is retrieved

The selected location's latitude and longitude are sent to the Forecast API with:

- `current`: `temperature_2m`, `apparent_temperature`, `relative_humidity_2m`, `weather_code`, `wind_speed_10m`, `wind_direction_10m`, `visibility`, `is_day`
- `daily`: `weather_code`, `temperature_2m_max`, `temperature_2m_min`, `sunrise`, `sunset`, `precipitation_probability_max`
- `timezone=auto`, `forecast_days=5`, `temperature_unit=celsius`, `wind_speed_unit=kmh`

Open-Meteo returns numeric WMO weather interpretation codes; `js/weather-api.js` maps the documented codes (0–99) to plain-text descriptions and the existing local SVG weather icons. Wind direction in degrees is mapped to a compass direction, visibility is converted from metres to kilometres, and sunrise/sunset plus the current observation time are formatted in the location's local time.

All temperatures are kept in Celsius internally and converted only when rendering, so the °C/°F switch applies consistently to current temperature, feels-like, daily high/low, and every forecast high/low.

Geocoding results are cached for 24 hours and forecast results for 10 minutes in page memory. In-flight requests are aborted when a new search starts, and a request sequence guard prevents a slow, outdated response from overwriting a newer one. During loading or after a failure, weather values are cleared to dashes and marked `UPDATING` / `NO DATA` so stale data is never presented as current. Missing API fields render as `—`; network failures, timeouts, and HTTP/API errors show friendly messages with a Retry button.

## Interactions

- Search any city worldwide using the Open-Meteo Geocoding API; pick from alternative matches when a name is ambiguous.
- Switch between Celsius and Fahrenheit; every displayed temperature uses the same conversion.
- Choose System, Light, or Dark appearance. Manual selections are saved in local storage.
- Select a recent city to reload its live weather using saved coordinates. Recent searches are kept for the current page session only.
- On first load, live weather is shown for Wellington, New Zealand (coordinates only; no sample weather data is bundled).

## Known limitations

- An internet connection and access to `api.open-meteo.com` and `geocoding-api.open-meteo.com` are required; the dashboard cannot show live weather offline.
- Open-Meteo's free non-commercial API has usage limits and provides model-based forecasts (estimates), not official observations. Attribution to Open-Meteo is included in the footer.
- Weather and observation times reflect the most recent model run and the fixed UTC offset returned for the location; daylight-saving transitions within the forecast window are not recalculated client-side.
- Some locations or models may omit optional fields (such as visibility or precipitation probability); those cards display `—`.
- No browser geolocation, automatic refresh/polling, weather alerts, or persistent search history. Search history resets on page reload.
- Opening `index.html` directly via `file://` works in most browsers for API requests, but a local static server is recommended for the local SVG icon sprite.

## Deploy to GitHub and Vercel

### 1. Push the project to GitHub

No Git repository or remote is configured in the project folder yet. From the `Skycast` folder:

```powershell
cd "C:\Users\OJIMZ\Desktop\Skycast"
git init
git add .
git commit -m "Initial Skycast static weather dashboard"
```

Create a new empty repository on [GitHub](https://github.com/new) (no README, license, or `.gitignore` generated by GitHub, to avoid merge conflicts), then connect and push it:

```powershell
git remote add origin https://github.com/<your-username>/<your-repository>.git
git branch -M main
git push -u origin main
```

`.gitignore` already excludes `node_modules/`, `.env` and `.env.*` files, credentials/keys, build outputs, temporary files, and local editor/Vercel artifacts. Keep API keys and credentials out of the repository; Skycast does not need any.

### 2. Import into Vercel

1. Sign in to [Vercel](https://vercel.com) and choose **Add New… → Project**.
2. Under **Import Git Repository**, select the GitHub repository you just created (if needed, install/authorize the Vercel GitHub app and grant access to that repository).
3. Configure the project:
   - **Root Directory**: `.` (leave as default) when `index.html` is at the root of the GitHub repository. If you pushed `Skycast` as a subfolder of a repository, select that `Skycast` folder instead.
   - **Framework Preset**: **Other** (or leave the detected static/None preset).
   - **Build Command**: leave empty / override with no command.
   - **Output Directory**: leave default (project root / `.`).
   - **Install Command**: leave empty (not needed).
   - **Environment Variables**: none required.
4. Click **Deploy**. Vercel serves `index.html`, `css/style.css`, `js/weather-api.js`, `js/app.js`, and `assets/icons/weather-icons.svg` directly as static files over HTTPS.

No `vercel.json`, `package.json`, or build tooling is necessary. After deploying, verify that the live weather dashboard loads, icons render, the °C/°F and theme controls work, and the layout looks right on mobile widths. Future `git push` commits to `main` automatically trigger a new Vercel deployment.
