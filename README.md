# Sentinel GuardOps

Enterprise security operations management platform developed by **Samley Technologies** for private security companies operating across Ghana. Coordinates guards, field supervisors, client stations, real-time GPS tracking, emergency SOS alerts, digital occurrence logs, attendance, incidents, and shift verification from a unified platform.

## Key Capabilities

- **Multi-Role Portals**: Dedicated workspaces for **Company Owners**, **Field Supervisors**, **Security Guards**, and **Platform Administrators**.
- **Real-Time Ghana Live Map**: Powered by Google Maps Platform (`@vis.gl/react-google-maps`) restricted to Ghana with zoomed-in street-level default views, station pinning, and live guard GPS telemetry.
- **SOS Panic Broadcast & Siren Alerts**: Guards can trigger instant geo-broadcast SOS alerts with real-time audio/visual dashboard alarms for immediate dispatch response.
- **Workforce Invite Links & Account Management**: Owners register guards and supervisors, triggering real-time SMS invite links (`/activate?token=...`) so staff set their own passwords securely, with real-time edit/remove controls and instant session updates.
- **Digital Occurrence Book, Incidents & Shift Verification**: End-to-end shift reporting, supervisor review/return workflows, and client onboarding with SMS notifications.
- **Real-Time Sync**: Express + WebSocket (`ws`) event broadcasting paired with Supabase PostgreSQL persistence.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, React Router, Recharts, Lucide Icons
- **Maps**: Google Maps Platform (`@vis.gl/react-google-maps`)
- **Backend**: Node.js, Express, WebSockets (`ws`), `tsx`
- **Database & Auth**: Supabase (`@supabase/supabase-js`)
- **SMS Gateway**: SasuSync SMS API

## Prerequisites

- Node.js 20+
- A Supabase project initialized with `supabase/schema.sql`
- A Google Cloud project with **Maps JavaScript API** and **Geocoding API** enabled
- (Optional) SasuSync SMS credentials for live SMS delivery

## Environment Configuration

1. Copy `.env.example` to `.env`:

   ```bash
   cp .env.example .env
   ```

2. Fill in your environment values inside `.env` (**never commit `.env` or real API keys to source control**):

   | Variable | Scope | Description |
   | --- | --- | --- |
   | `APP_URL` | Server | Base application URL used when generating SMS invite links |
   | `VITE_GOOGLE_MAPS_API_KEY` | Client (Vite) | Google Maps JavaScript API key for rendering live operations maps |
   | `GOOGLE_MAPS_API_KEY` | Server | Optional server-side Geocoding API key (falls back to `VITE_GOOGLE_MAPS_API_KEY`) |
   | `VITE_SUPABASE_URL` | Client | Supabase project URL |
   | `VITE_SUPABASE_ANON_KEY` | Client | Supabase public anonymous key |
   | `SUPABASE_URL` | Server | Supabase project URL for backend operations |
   | `SUPABASE_ANON_KEY` | Server | Supabase anonymous key |
   | `SUPABASE_SERVICE_ROLE_KEY` | Server only | Supabase service-role key (never expose in `VITE_*` variables) |
   | `GEMINI_API_KEY` | Server | Gemini API key |
   | `SASUSYNC_API_KEY` | Server | SasuSync SMS API key |
   | `SASUSYNC_SENDER_ID` | Server | Registered SMS sender ID |
   | `SASUSYNC_MODE` | Server | `sandbox` or `live` |
   | `SASUSYNC_BASE_URL` | Server | SasuSync API base URL (`https://sms.sasusync.com`) |

### Google Maps Key Restrictions

In Google Cloud Console:
- Restrict `VITE_GOOGLE_MAPS_API_KEY` by **HTTP referrers** matching your development and production domains, and allow **Maps JavaScript API** (and **Geocoding API** if shared with the backend).
- If using a separate `GOOGLE_MAPS_API_KEY` on the server, restrict it to **Geocoding API**.

## Running Locally

1. Install dependencies:

   ```bash
   npm install
   ```

2. Start the development server (runs Express + Vite middleware on port `3000`):

   ```bash
   npm run dev
   ```

3. Open `http://localhost:3000`.

## Scripts

- `npm run dev` — Start full-stack dev server on port 3000
- `npm run build` — Build frontend assets to `dist/`
- `npm start` — Run production server (`node server.ts`)
- `npm run lint` — Type-check TypeScript (`tsc --noEmit`)
- `npx --yes tsx --test src/utils/operations.test.ts` — Run unit tests
