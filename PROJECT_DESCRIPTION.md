# Alankar Jewellery — Complete Project Documentation

**Alankar Jewellery** is a luxury fine-jewellery boutique web application combining an editorial storefront, interactive 3D/scroll-driven visual galleries, a Gold & Silver SIP (Systematic Investment Plan) calculator with live INR bullion rate integration, and MongoDB-backed user authentication served through Flask.

---

## 1. Technology Stack

| Layer | Technologies Used |
| :--- | :--- |
| **Frontend Markup** | HTML5 (semantic sections, native `<dialog>` modals, inline SVG sprite icons) |
| **Styling** | CSS3 (custom properties/CSS variables, CSS Grid & Flexbox, 3D transforms, responsive media queries, `prefers-reduced-motion` support, Google Fonts: `Cormorant Garamond` & `Manrope`) |
| **Frontend Logic** | Vanilla JavaScript (`ES6+`, `Fetch API`, `IntersectionObserver`, `MutationObserver`, `localStorage`, `Blob` file downloads) |
| **Animation Library** | GSAP `3.12.2` + `ScrollTrigger` (loaded via CDN in `cinema.html`, with a vanilla JS scroll fallback) |
| **Backend Server (Auth & Full Stack)** | Python `3`, **Flask** (`>=3.0.0`), **Werkzeug** (password hashing), **python-dotenv** (`>=1.0.0`) |
| **Database** | **MongoDB** via **PyMongo** (`>=4.6.0`) |
| **Node.js Dev & Serverless** | Built-in Node.js (`node:http`, `node:fs`, `node:path`, `node:url`) for local dev (`dev-server.mjs`) and **Vercel Serverless Function** (`api/rates.js`) |
| **External APIs** | **GoldAPI.io** (`/api/XAU/INR` and `/api/XAG/INR`) for live gold & silver per-gram rates |

---

## 2. Project Directory Structure

```text
jwellery/
├── index.html               # Main boutique landing page & interactive store
├── cinema.html              # 3D Z-axis scroll-through video tunnel experience
├── page5.html               # Parallax floating video exhibition & lightbox modal
├── login.html               # Member Sign In & Create Account page
├── logout.html              # Active session summary & Sign Out page
├── style.css                # Base light-theme layout, modals, typography & components
├── heritage.css             # Heritage styling, orbital carousel & Mirror Hall 3D curve
├── midnight.css             # Dark "midnight" theme overrides, SIP calculator & rate card
├── auth.css                 # Styling for login/logout pages & header auth controls
├── app.js                   # Store catalog, bag, favourites, finder, videos, SIP & rates
├── campaign-carousel.js     # Mirror Hall 3D curved scroll/drag carousel logic
├── auth.js                  # Frontend auth state sync + login/register/logout handlers
├── dev-server.mjs           # Local Node.js static server + /api/rates + Flask auth proxy
├── api/
│   └── rates.js             # Vercel serverless function fetching live INR bullion rates
├── server/
│   ├── app.py               # Flask app: MongoDB auth API, /api/rates & static serving
│   ├── requirements.txt     # Python dependencies (Flask, pymongo, python-dotenv)
│   ├── .env.example         # Template for MONGO_URI, MONGO_DB, FLASK_SECRET_KEY, PORT
│   └── .env                 # Local environment configuration (git-ignored)
├── assets/                  # Brand logos, hero/product WebP images & background MP4 films
├── images/                  # 27 campaign & gallery JPEG photographs
├── videos/                  # 22 gallery MP4 clips for Cinema & Cinematics pages
├── .venv/                   # Local Python virtual environment (dependencies installed)
└── .gitignore               # Ignores .env*, __pycache__, .vercel, node_modules
```

---

## 3. How the Architecture Works

### A. Request & Server Flow
The project supports two ways of running locally:
1. **Unified Flask Server (`server/app.py`, port `5000`)**:
   - Serves all HTML, CSS, JS, and media files directly from `jwellery/` while blocking access to `server/`, `api/`, `dev-server.mjs`, and hidden/dotfiles (`.env`, `.git`, `.gitignore`).
   - Handles `/api/auth/*`, `/api/health`, and `/api/rates` on the same origin.
2. **Node.js Dev Server (`dev-server.mjs`, port `8000`) + Flask (`port 5000`)**:
   - `dev-server.mjs` serves static assets and executes `api/rates.js` locally.
   - Any request to `/api/auth/*` or `/api/health` is proxied by `dev-server.mjs` to `http://127.0.0.1:5000` (`FLASK_URL`), forwarding `Cookie` and `Set-Cookie` headers so browser sessions stay on the same origin.

### B. Authentication & Database Flow (Flask + MongoDB)
1. **Registration (`POST /api/auth/register`)**:
   - Validates `name` (min 2 chars), `email` (regex), and `password` (min 6 chars).
   - Hashes the password using `werkzeug.security.generate_password_hash`.
   - Inserts `{ name, email, password_hash, created_at }` into the MongoDB `users` collection (with a unique index on `email`).
   - Sets `user_id`, `user_name`, and `user_email` in Flask's HTTP-only, `SameSite=Lax` signed session cookie.
2. **Login (`POST /api/auth/login`)**:
   - Looks up the user by normalized lowercase `email` in MongoDB and checks `check_password_hash`.
   - On match, creates the Flask session cookie and returns the public user object (`id`, `name`, `email`).
3. **Session Hydration (`GET /api/auth/me`)**:
   - On every page load, `auth.js` calls `/api/auth/me`.
   - If authenticated, the header updates from `Login` to the user's first name + `Logout` button (linking to `logout.html`), and the mobile menu updates accordingly.
4. **Logout (`POST /api/auth/logout`)**:
   - Triggered from `logout.html`, clears the Flask session (`session.clear()`) and updates the UI to confirm sign-out.

### C. Storefront & Live Bullion Flow
- **Favourites & Bag**: Stored client-side in `localStorage` under keys `AURIELLE-favourites` and `AURIELLE-bag`.
- **Live Gold & Silver Rates**: On load, `app.js` fetches `/api/rates`. If `GOLDAPI_KEY` is configured, live 24K/22K/18K/9K gold and 999 silver INR/gram rates update the rate board, sticky rate widget, and SIP calculator; otherwise indicative fallback rates remain active.

---

## 4. Detailed File-by-File Description

### HTML Pages

#### `index.html`
The main boutique storefront (`Alankar Jewellery — A story in every jewel`):
- **Header & Mobile Menu**: Sticky navigation bar with links to sections (`#signature`, `#collections`, `#diamonds`, `#sip`), Cinema pages, search/favourites/bag triggers, and the dynamic `#auth-nav-slot` (`Login` / `Logout`).
- **Hero & Intro Strip**: Full-screen showroom backdrop (`assets/alankar-showroom.webp` + deferred `assets/alankar-showroom.mp4` video toggle) and curtain reveal intro animation.
- **Collections & Revolving Jewel Orbit**: Category tiles (Rings, Necklaces, Earrings) and a 10-card 3D revolving jewel gallery (`#jewel-orbit`).
- **Mirror Hall (`#campaigns`)**: 10 campaign portraits with upside-down CSS reflections controlled by `campaign-carousel.js`.
- **Signature Store (`#signature`)**: Filterable product grid (`All`, `Rings`, `Necklaces`, `Earrings`, `Bracelets`, `Diamonds`) populated by `app.js`.
- **The Diamond Salon (`#diamonds`)**: Interactive lighting switcher (`Warm` vs `Moonlight`), hotspot product trigger, film modal trigger, and 3D-tilting diamond cards.
- **Maison, Spotlight & Heritage Edit**: Brand storytelling sections and direct product/category shortcuts.
- **Gold & Silver Rates & SIP (`#sip`)**: Live/indicative 5-metal rate board and interactive SIP calculator (metal tabs, monthly amount slider/presets, tenure selector including `11+1 Months Bonus`, custom rate input, and `.txt` plan download).
- **Sticky Rate Card (`#sticky-rate-card`)**: Floating corner widget showing live Silver 999 and cycling Gold 24K/22K/18K/9K rates.
- **Native `<dialog>` Modals**: Catalog search/filter modal, product detail modal (with Indian ring sizes), slide-over bag drawer, 3-step signature finder quiz, and cinema video modal.

#### `cinema.html`
An immersive 3D scroll-driven video gallery (`Alankar Jewellery - The Cinema`):
- Embeds 22 video cards (`videos/gallery-01.mp4` through `videos/gallery-22.mp4`) positioned along the Z-axis (`data-z` from `0` down to `-17600`) inside a sticky `3300vh` scroll container.
- Uses **GSAP + ScrollTrigger** (with a fallback scroll listener if GSAP is unavailable) to fly the camera through the Z-tunnel, auto-playing only videos within visible Z-depth, fading cards by distance, and unmuting on hover.
- Shares the site header, footer, auth controls (`auth.js`), and interactive store dialogs (`app.js`).

#### `page5.html`
A parallax floating video exhibition (`Alankar Jewellery - The Cinematics`):
- Displays all 22 gallery clips (`videos/gallery-01.mp4`–`gallery-22.mp4`) across a `400vh` dark canvas, each with its own `data-speed` parallax multiplier.
- Plays clips on hover and opens a full-screen `#video-modal` player when a clip is clicked.
- Includes the shared header, footer, auth controls (`auth.js`), and store dialogs (`app.js`).

#### `login.html`
Dedicated authentication page (`Alankar Jewellery — Member Login`):
- Two-column editorial layout styled in the midnight navy & gold palette.
- Provides tab switching between **Sign In** (`#login-form`) and **Create Account** (`#register-form`), password visibility toggles (`Show`/`Hide`), inline error/success banners, and a fallback `#already-signed-in-view` if the visitor already has an active session.

#### `logout.html`
Dedicated session & sign-out page (`Alankar Jewellery — Sign Out`):
- Checks the current user via `/api/auth/me`.
- If signed in, displays the user's name, email, and active status with a **Sign out** button (`#confirm-logout-btn`) that sends `POST /api/auth/logout`.
- Once signed out (or if no active session exists), displays confirmation with links back to `login.html` or `index.html`.

---

### Stylesheets (CSS)

#### `style.css`
Core design system and base styles:
- Imports `Cormorant Garamond` (serif headings) and `Manrope` (UI/body sans-serif).
- Defines layout and styling for the header, mobile menu drawer, hero section, collection grid, product cards, maison split layout, spotlight, care accordions, footer, toast notifications, and all `<dialog>` modals (catalog, product detail, bag slide-over drawer, signature finder, and film player), with responsive breakpoints at `1150px`, `800px`, and `560px`.

#### `heritage.css`
Heritage aesthetic & specialized gallery styles:
- Adds arched card treatments, diamond-pattern backgrounds, curtain reveal animation keyframes, 3D perspective rules for `#jewel-orbit`, `.vision-accordion` hover-expand panels, and the `.campaign-track` / `.campaign-window` / `.campaign-card` 3D curved Mirror Hall gallery with upside-down blurred `.hall-reflection` masks.

#### `midnight.css`
Dark luxury theme layer (activated by `<html class="midnight">`):
- Overrides CSS custom properties (`--paper: #101b2a`, `--ivory: #19283a`, `--ink: #f0eef4`, `--gold: #e1c79f`, `--floor: #080e19`, `--hall-surface` radial/linear dark navy gradient).
- Styles the `.alankar-logo` SVG matte filter, the `.rate-board` 5-column rate grid, `.sticky-rate-card` floating widget, and the `.sip-shell` SIP calculator controls & summary panel.

#### `auth.css`
Authentication UI styles:
- Styles `.auth-nav-slot`, `.auth-nav-link`, and `.auth-user-chip` in the site navbar.
- Styles `.auth-page-main`, `.auth-shell` split layout, `.auth-editorial` left panel, `.auth-tabs`, `.auth-input-wrap`, `.auth-status` (`.error` / `.success`), and `.session-card` on `login.html` and `logout.html`.

---

### Frontend JavaScript

#### `app.js`
Core storefront and interactive features (`294` lines):
- **Product Catalog (`products`)**: Defines 6 jewellery items (`Solène`, `Verdant`, `Lumière`, `ÉÉternelle`, `Céleste`, `Infinite`) with prices in INR, materials, finishes, and sizes.
- **Favourites & Selection Bag**: Persists saved IDs and bag items (`{id, size, qty}`) in `localStorage`, updates navbar badge counts, renders product cards and bag totals, and exports selections as a downloadable `.txt` file.
- **Signature Finder Quiz**: 3-step interactive questionnaire matching mood, occasion, and placement to a recommended piece.
- **Deferred Video Playback**: Uses `IntersectionObserver` and `MutationObserver` to lazy-load/play background films only when visible, respect `prefers-reduced-motion`, and pause background videos while any `<dialog>` is open.
- **Revolving Jewel Orbit**: Drives the 10-card `#jewel-orbit` carousel with auto-rotation, pause toggle, and prev/next controls.
- **SIP Calculator & Live Rates Sync**: Computes contributed capital, 11+1 month maison bonus, total redemption value, and estimated grams; downloads SIP summaries; fetches `/api/rates` to update the rate board, sticky rate card, and SIP calculator via a custom `alankar:rates` event.

#### `campaign-carousel.js`
Mirror Hall 3D carousel controller (`106` lines):
- Calculates circular 3D positions (`sin`/`cos` curve with `translate3d` and `rotateY`) for all 10 `.campaign-card` figures.
- Supports scroll-linked progress (`scrollStep`), previous/next buttons, keyboard arrow keys (`ArrowLeft`/`ArrowRight`), and pointer drag/swipe gestures with smooth `requestAnimationFrame` interpolation.

#### `auth.js`
Frontend authentication & navbar session controller:
- Wraps `fetch('/api/auth/...')` with `credentials: 'same-origin'`.
- Runs on `DOMContentLoaded` across all pages (`index.html`, `cinema.html`, `page5.html`, `login.html`, `logout.html`) to check `/api/auth/me` and update `#auth-nav-slot` and `#mobile-auth-link`.
- Initializes login/registration tab switching, password match checks, password visibility toggles, and post-login redirects on `login.html`, as well as active session display and logout confirmation on `logout.html`.

---

### Backend, Dev Server & Serverless Files

#### `server/app.py`
Flask + MongoDB backend server:
- Loads environment variables from `server/.env` and `.env.local` using `python-dotenv`.
- Connects lazily to MongoDB via `MongoClient(MONGO_URI, serverSelectionTimeoutMS=5000)` and creates a unique index on `users.email`.
- Exposes `/api/health`, `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, and `/api/rates`.
- Adds credentialed CORS headers for local `localhost` / `127.0.0.1` origins.
- Serves frontend static files from `jwellery/` while returning `404` for hidden/dotfiles and backend source directories (`server/`, `api/`, `dev-server.mjs`).

#### `server/requirements.txt`
Lists the Python backend packages:
- `Flask>=3.0.0`
- `pymongo>=4.6.0`
- `python-dotenv>=1.0.0`

#### `server/.env.example` & `server/.env`
Environment configuration for the Flask backend:
- `MONGO_URI` — MongoDB connection string (local `mongodb://localhost:27017/` or MongoDB Atlas URI)
- `MONGO_DB` — Database name (default `alankar_jewellery`)
- `FLASK_SECRET_KEY` — Secret key used by Flask to sign session cookies
- `PORT` — Flask listening port (default `5000`)

#### `dev-server.mjs`
Local Node.js development server (`PORT=8000` by default):
- Loads `.env.local` if present.
- Serves static files with proper MIME types (`html`, `css`, `js`, `mjs`, `webp`, `mp4`, etc.).
- Routes `/api/rates` to `api/rates.js`.
- Proxies `/api/auth/*` and `/api/health` to the Flask server (`FLASK_URL`, default `http://127.0.0.1:5000`), forwarding `Cookie` and `Set-Cookie` headers.

#### `api/rates.js`
Vercel Serverless Function for live bullion prices:
- Fetches `XAU` (Gold) and `XAG` (Silver) spot prices in `INR` from `https://www.goldapi.io/api/{symbol}/INR` using `process.env.GOLDAPI_KEY`.
- Computes rounded per-gram prices for `gold24`, `gold22`, `gold18`, `gold9`, and `silver`.
- Sets edge caching (`s-maxage=900, stale-while-revalidate=300`) and returns `503` if `GOLDAPI_KEY` is unset.

#### `.gitignore` & `.venv/`
- `.gitignore`: Excludes `.env`, `.env.local`, `.env*.local`, `server/.env`, `__pycache__/`, `*.pyc`, `.vercel`, and `node_modules` from Git tracking.
- `.venv/`: Local Python virtual environment containing installed Python dependencies.

---

### Media Directories
- `assets/`: `15` core brand & product assets (`alankar-logo.png`, `alankar-emblem.png`, product `.webp` images, and 4 background `.mp4` films).
- `images/`: `27` `.jpg.jpeg` campaign/editorial photographs used by the Mirror Hall and Jewel Orbit carousels.
- `videos/`: `22` `.mp4` gallery clips (`gallery-01.mp4`–`gallery-22.mp4`) used in `cinema.html` and `page5.html`.

---

## 5. API Endpoints Reference

| Endpoint | Method | Handler | Description |
| :--- | :--- | :--- | :--- |
| `/api/health` | `GET` | `server/app.py` | Pings MongoDB and returns connection status (`200` or `503`) |
| `/api/auth/register` | `POST` | `server/app.py` | Validates input, hashes password, inserts user into MongoDB, starts session |
| `/api/auth/login` | `POST` | `server/app.py` | Verifies email & password hash against MongoDB, starts session |
| `/api/auth/logout` | `POST` | `server/app.py` | Clears the active Flask session cookie |
| `/api/auth/me` | `GET` | `server/app.py` | Returns `{ authenticated, user }` for the current session |
| `/api/rates` | `GET` | `server/app.py` / `api/rates.js` | Returns live INR per-gram gold & silver rates from GoldAPI.io |

---

## 6. Running the Project

### Option 1: Run Everything via Flask (Recommended when using Auth)
1. Configure `jwellery/server/.env` (using `server/.env.example` as a guide) with your `MONGO_URI` (local MongoDB or MongoDB Atlas) and `FLASK_SECRET_KEY`.
2. Start the Flask server from `c:\Users\admin\Desktop\muskan\jwelles\jwellery`:
   ```powershell
   cd c:\Users\admin\Desktop\muskan\jwelles\jwellery
   python server\app.py
   ```
   *(Or, if using the local virtual environment: `.venv\Scripts\python.exe server\app.py`)*
3. Open **http://localhost:5000** (Login: **http://localhost:5000/login.html**, Logout: **http://localhost:5000/logout.html**).

### Option 2: Run Node Dev Server + Flask Together
- Terminal 1 (Auth backend on port `5000`):
  ```powershell
  cd c:\Users\admin\Desktop\muskan\jwelles\jwellery
  python server\app.py
  ```
- Terminal 2 (Node frontend server on port `8000`, proxying `/api/auth/*` to Flask):
  ```powershell
  cd c:\Users\admin\Desktop\muskan\jwelles\jwellery
  node dev-server.mjs
  ```
- Open **http://localhost:8000**.
