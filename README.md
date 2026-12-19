# TIDEKEEPER
### A living world powered by human signals.

TIDEKEEPER is an interactive ocean experience that transforms real-time human signals into environmental changes.

Powered by the Presage SmartSpectra Node.js SDK, it uses available heart-rate and breathing measurements to influence a responsive digital ocean.

## The Experience

- **Heart rate:** Influences environmental energy and ocean glow.
- **Breathing rate:** Influences wave rhythm and movement.
- **Signal feedback:** Communicates processing and measurement status.
- **Living environment:** Responds to available measurements.

Physiological measurements are creative inputs, not medical assessments or performance scores.

## Technology

- Presage SmartSpectra Node.js SDK
- Node.js and Express
- WebSockets
- Sharp
- HTML, CSS and JavaScript

## How It Works

1. The visitor enters an experience access code.
2. The server validates the code before starting a session.
3. The browser requests camera permission.
4. Camera frames are sent to the server over a WebSocket connection.
5. Sharp converts the received JPEG frames into RGB data.
6. SmartSpectra processes the frames on the server.
7. Available measurements are sent back to the browser.
8. The ocean responds to those measurements.

## Requirements

- Node.js 20 or later.
- A compatible Linux x64 or ARM64 server environment.
- A SmartSpectra API key.
- A camera-enabled browser.
- HTTPS and secure WebSockets in production.

The SmartSpectra native runtime must run on a supported server architecture. It is not intended to run on unsupported Android device architectures.

## Configuration

Set these environment variables in your hosting provider:

| Variable | Description |
|---|---|
| `PORT` | Server port. Defaults to `3000`. |
| `SMARTSPECTRA_API_KEY` | Private SmartSpectra API key. |
| `ALLOWED_ORIGIN` | Optional exact browser origin allowed to connect. |
| `TIDEKEEPER_ACCESS_CODE` | Private code required to start an experience. |

For local development, copy `.env.example` to `.env` on a compatible environment and fill in the values. Never commit `.env` or expose credentials in frontend code.

## Running and Testing

On a compatible Linux environment, install dependencies and start the server:

```bash
npm install
npm start
```

Run the automated tests:

```bash
npm test
```

The health endpoint is `/health`.

## Security and Privacy

- WebSocket connections are checked against the configured allowed origin.
- Experience sessions require access-code authorization.
- Failed authorization attempts are rate-limited.
- Authorization attempts have a timeout.
- Sessions have a maximum duration.
- Camera permission is requested only after successful authorization.
- The application processes camera frames for the experience and does not intentionally store them.

Use HTTPS in production and keep API keys and access codes private.

## Project Status

TIDEKEEPER is under active development.

The browser interface, server architecture, frame-processing pipeline, SmartSpectra adapter, access-code authorization and initial automated authorization tests are implemented.

End-to-end SmartSpectra processing, production deployment and final cross-device testing remain to be completed.

## Developer

**Joshua Onofe (CJ-Tech17)**

GitHub: https://github.com/CJ-Tech17

Built for the Presage SmartSpectra SDK Challenge — Round Two.
