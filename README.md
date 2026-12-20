# Night Sky Right Now

> Real-time astronomical telemetry and interactive celestial cartography for any location on Earth.

[![Status](https://img.shields.io/badge/status-active-brightgreen)](./package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-informational)](./package.json)

A privacy-first, offline-capable Progressive Web App (PWA) built with vanilla HTML, CSS, and ES modules with zero backend servers. All astronomical calculations run client-side via self-hosted `astronomy-engine` and `satellite.js`, paired with free, CORS-open public APIs (Open-Meteo, NOAA SWPC, CelesTrak, and WhereTheISS), deployed as static assets on Cloudflare Workers.

## Features

- **Interactive Polar Sky View** — 60fps Canvas 2D planisphere with Yale BSC5 stars (`Vmag ≤ 4.5`), 44 constellations, ecliptic & Milky Way band, Messier deep-sky objects, wheel/pinch zoom, dynamic twilight backdrop, tap-to-identify reticle, and optical-aid badges.
- **Nightly Observing Planner** — Composite Stargaze Score (user-selectable Bortle 1–9), best observing window tonight, hourly cloud-cover timeline (low/mid/high), dew-point spread, and jet-stream estimated seeing.
- **Live Satellite Fleet Tracking** — SGP4 propagation and pass predictions for ISS, Tiangong (CSS), Hubble (HST), and active Starlink shells with world ground-track map, day/night terminator, and upcoming pass list.
- **Aurora & Space Weather** — NOAA SWPC Kp index, 3-day Kp forecast, real-time solar wind (`Bz`, `Bt`, speed), and OVATION auroral oval mini-map.
- **Celestial Events & Field Utilities** — Moon-aware meteor shower countdowns, local solar eclipses, lunar eclipses, oppositions, conjunctions, lunar apsis, planetary elongations, Jupiter's Galilean moons, `.ics` calendar export, Wake Lock, and opt-in Sky Link sharing.
- **Time Simulation & Mobile Ergonomics** — ±12h/+24h scrubber, twilight presets, Play/Pause timelapse, date jump, WMM-2025 true-north gyro "Look Up" mode, and persistent 640nm Scotopic Red-Vision theme.
- **Privacy & Accessibility** — Coordinates stay strictly in `localStorage`, strict CSP (`script-src 'self'`), WCAG 2.2 AAA contrast in both modes, and offline Service Worker precaching.

## Quick Start

Requires Node.js `>=22`.

```bash
npm install
npm test          # Run the full Node.js unit & contract test suite
npm run dev       # Start local Cloudflare Workers dev server
npm run deploy    # Deploy static assets with Wrangler
```

To rebuild the Yale BSC5 star catalog and constellation assets:

```bash
npm run build:stars
```

## License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.
