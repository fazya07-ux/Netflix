# Framevault — Pure FTP / BDIX Cinema Hub with Auto Subtitles

A Netflix-inspired media hub built strictly for **FTP & BDIX servers**, with **automatic multi-source English subtitles**, **adaptive quality streaming**, **series next-episode preloading**, **voice control**, and **three ready-to-use builds** in one repository.

## Configured DhakaFlix & BDIX Servers

| Category | URL |
| --- | --- |
| English Movies | `http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/` |
| TV & Web Series | `http://172.16.50.12/DHAKA-FLIX-12/TV-WEB-Series/` |
| Hindi Movies | `http://172.16.50.14/DHAKA-FLIX-14/Hindi%20Movies/` |
| English Movies (1080p) | `http://172.16.50.14/DHAKA-FLIX-14/English%20Movies%20%281080p%29/` |
| Ebox Live (Secondary) | `http://fs.ebox.live/` |

## Direct Links to Your Ready-to-Use Files

- **Deployment Pages Hub**: [`public/pages.html`](./public/pages.html) (served at `/pages`, `/webfiles`, and `/downloads`, and auto-deployed as the root of **GitHub Pages**)
- **Standalone Webfile**: [`public/framevault-web.html`](./public/framevault-web.html) — single self-contained HTML file with auto-sync for all 4 DhakaFlix directories, inline video player, and `.srt`/`.vtt` loader.
- **Lightweight TV File**: [`public/framevault-tv.html`](./public/framevault-tv.html) — minimal D-pad/remote Smart TV launcher with direct buttons for English Movies, TV-WEB-Series, Hindi Movies, and English 1080p.
- **Kodi / VLC Playlist**: [`public/framevault-library.m3u`](./public/framevault-library.m3u) — M3U playlist export of your saved library.
- **Full-Stack App (PWA)**: Run locally below for the desktop, Cinevia-inspired mobile layout, TV remote pairing, FFmpeg adaptive transcoding, IMDb seasons/episodes, and live multi-server FTP search.

## GitHub Pages Deployment

The included workflow (`.github/workflows/deploy-pages.yml`) automatically publishes a clean webfiles portal (`public/pages.html`) along with `framevault-web.html`, `framevault-tv.html`, and `framevault-library.m3u`:

1. Push this repo to GitHub.
2. Open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Once deployed, your Pages URL opens directly to the webfiles hub with one-click links to open or download every file and all four DhakaFlix directories.

## Core Features

- **Automatic Category Mapping** — Searches prioritize `TV-WEB-Series` for shows and English/Hindi movie servers for films, labeling each result with its exact server and folder.
- **Multi-Source English Subtitles** — Sidecar `.srt`/`.vtt` pairing plus English-only fallback from **OpenSubtitles v3**, **YIFY Subtitles**, **OpenSubtitles API**, and **SubDL** with timing sync and upload.
- **Adaptive Quality & Preloading** — Real FFmpeg adaptive streaming (`original` / `720p` / `480p` / `360p`) and background next-episode sideloading for series.
- **Voice Control** — Web Speech API voice commands across web, mobile, and TV builds.

## Running Locally on Your ISP / BDIX Network

```bash
npm install
ALLOW_LAN_INDEX=true npm run dev
```

Open `http://localhost:3000`, visit **FTP Servers**, and click **Browse** or **Re-sync** on any of the four DhakaFlix portals.

Optional keys in `.env` for extra subtitle APIs:

```bash
OPENSUBTITLES_API_KEY="your_key"
SUBDL_API_KEY="your_key"
```

## Security Safeguards

- By default (`ALLOW_LAN_INDEX=false`), loopback, private, and link-local IP addresses are blocked on hosted deployments; only set `ALLOW_LAN_INDEX=true` when running locally on your own ISP network.
- Web subtitle fetching restricts requests to allowlisted subtitle domains and enforces a 2 MB size cap.
- FTP passwords stay in server memory for your active session token only and are never written to browser storage or exported files.
