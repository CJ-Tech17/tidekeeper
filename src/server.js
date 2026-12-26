import 'dotenv/config';
import { matchesAccessCode, createAuthRateLimiter } from './access-control.js';
import express from 'express';
import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { processFrame } from './frame-processor.js';
import { createSmartSpectra } from './smartspectra.js';

const app = express();
const server = createServer(app);

const PORT = Number(process.env.PORT) || 3000;
const API_KEY = process.env.SMARTSPECTRA_API_KEY;
const ACCESS_CODE = process.env.TIDEKEEPER_ACCESS_CODE;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN;

const MAX_SESSION_MS = 10 * 60 * 1000;
const MIN_FRAME_INTERVAL_MS = 40;
const AUTH_TIMEOUT_MS = 10000;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 5;


let activeSession = null;
let cleanupPromise = Promise.resolve();

app.use(express.static('public'));

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    application: 'TIDEKEEPER',
    version: '0.1.0',
    smartspectraConfigured: Boolean(API_KEY),
    sessionActive: Boolean(activeSession),
  });
});

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 2 * 1024 * 1024,
  perMessageDeflate: false,
});

function isAllowedOrigin(request) {
  const origin = request.headers.origin;
  const host = request.headers.host;

  if (!origin || !host) return false;

  try {
    const parsed = new URL(origin);

    if (ALLOWED_ORIGIN) {
      return parsed.origin === ALLOWED_ORIGIN;
    }

    const forwardedProtocol = request.headers['x-forwarded-proto'];
    const isLocal = ['localhost', '127.0.0.1'].includes(parsed.hostname);

    if (
      parsed.host !== host ||
      (!isLocal && parsed.protocol !== 'https:')
    ) {
      return false;
    }

    if (
      forwardedProtocol &&
      !String(forwardedProtocol).split(',').includes(parsed.protocol.slice(0, -1))
    ) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

const authLimiter = createAuthRateLimiter({
  maxAttempts: AUTH_MAX_ATTEMPTS,
  windowMs: AUTH_WINDOW_MS,
});

server.on('upgrade', (request, socket, head) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;

  if (pathname !== '/stream' || !isAllowedOrigin(request)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request);
  });
});

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function cleanupSession(session) {
  if (session.cleanupPromise) return session.cleanupPromise;

  session.closed = true;
  clearTimeout(session.timeout);

  if (activeSession === session) {
    activeSession = null;
  }

  session.cleanupPromise = cleanupPromise.then(async () => {
    if (session.processor) {
      try {
        await session.processor.stop();
      } catch (error) {
        console.error('SmartSpectra cleanup failed:', error.message);
      }
    }
  });

  cleanupPromise = session.cleanupPromise;
  return session.cleanupPromise;
}

wss.on('connection', (ws, request) => {
  if (!API_KEY || !ACCESS_CODE) {
    ws.close(1011, 'Server access is not configured.');
    return;
  }

  const address = request.socket.remoteAddress || 'unknown';

  if (authLimiter.isRateLimited(address)) {
    ws.close(1008, 'Too many failed authorization attempts.');
    return;
  }

  const authTimeout = setTimeout(() => {
    authLimiter.registerFailedAttempt(address);
    ws.close(1008, 'Authorization timed out.');
  }, AUTH_TIMEOUT_MS);

  ws.once('close', () => clearTimeout(authTimeout));

  function authorize(data, isBinary) {
    if (isBinary) {
      authLimiter.registerFailedAttempt(address);
      ws.close(1008, 'Authorization required.');
      return;
    }

    let message;

    try {
      message = JSON.parse(data.toString());
    } catch {
      authLimiter.registerFailedAttempt(address);
      ws.close(1008, 'Invalid authorization request.');
      return;
    }

    if (
      message?.type !== 'authorize' ||
      !matchesAccessCode(message.code, ACCESS_CODE)
    ) {
      authLimiter.registerFailedAttempt(address);
      ws.close(1008, 'Invalid access code.');
      return;
    }

    clearTimeout(authTimeout);
    authLimiter.clear(address);
    ws.off('message', authorize);
    startSession();
  }

  ws.on('message', authorize);

  async function startSession() {
    if (ws.readyState !== WebSocket.OPEN) return;

    if (activeSession) {
      ws.close(1013, 'Another experience is already active.');
      return;
    }

    const session = {
      processor: null,
      closed: false,
      processingFrame: false,
      lastFrameAt: 0,
      frameStats: {
        received: 0,
        busyDropped: 0,
        intervalDropped: 0,
        processed: 0,
        accepted: 0,
        rejected: 0,
        processingMs: 0,
        lastReceivedAt: 0,
        receiveIntervalMs: 0,
        receiveIntervals: 0,
      },
      timeout: null,
    };

    activeSession = session;

    ws.on('close', () => cleanupSession(session));
    ws.on('error', () => cleanupSession(session));

    try {
      await cleanupPromise;

      if (session.closed || ws.readyState !== WebSocket.OPEN) {
        await cleanupSession(session);
        return;
      }

      session.processor = createSmartSpectra({
        apiKey: API_KEY,
        onMetrics(metrics, timestampUs) {
          send(ws, { type: 'metrics', metrics, timestampUs });
        },
        onStatus(status) {
          send(ws, { type: 'status', status });
        },
        onError(error) {
          const retryable = error.retryable ?? false;
          send(ws, {
            type: 'error',
            message: error.message || 'SmartSpectra processing error.',
            retryable,
          });
          if (retryable === false) {
            void cleanupSession(session);
            if (ws.readyState === WebSocket.OPEN) {
              ws.close(1011, 'SmartSpectra processing failed.');
            }
          }
        },
      });


    ws.on('message', async (data, isBinary) => {
      if (session.closed || !session.processor) return;

      if (!isBinary) {
        try {
          const message = JSON.parse(data.toString());

          if (message?.type === 'client_diagnostics') {
            console.log('[TIDEKEEPER] Browser camera diagnostics:', message);
          }
        } catch {
          console.warn('[TIDEKEEPER] Ignored invalid client diagnostic message.');
        }
        return;
      }

      const stats = session.frameStats;
      const receivedAt = performance.now();
      stats.received += 1;

      if (stats.lastReceivedAt) {
        stats.receiveIntervalMs += receivedAt - stats.lastReceivedAt;
        stats.receiveIntervals += 1;
      }
      stats.lastReceivedAt = receivedAt;

      if (stats.received % 10 === 0) {
        console.log('[TIDEKEEPER] Frame throughput:', {
          ...stats,
          averageReceiveIntervalMs: stats.receiveIntervals
            ? Number((stats.receiveIntervalMs / stats.receiveIntervals).toFixed(1))
            : 0,
          averageReceiveFps: stats.receiveIntervalMs
            ? Number((stats.receiveIntervals * 1000 / stats.receiveIntervalMs).toFixed(1))
            : 0,
          averageProcessingMs: stats.processed
            ? Number((stats.processingMs / stats.processed).toFixed(1))
            : 0,
        });
      }

      if (session.processingFrame) {
        stats.busyDropped += 1;
        return;
      }

      const now = Date.now();

      if (now - session.lastFrameAt < MIN_FRAME_INTERVAL_MS) {
        stats.intervalDropped += 1;
        return;
      }

      session.lastFrameAt = now;
      session.processingFrame = true;

      try {
        const processingStartedAt = Date.now();
        const frame = await processFrame(data);
        stats.processed += 1;
        stats.processingMs += Date.now() - processingStartedAt;

        if (!session.closed) {
          const accepted = session.processor.sendFrame(frame);

          if (accepted) {
            stats.accepted += 1;
          } else {
            stats.rejected += 1;
            send(ws, { type: 'frame_rejected' });
          }
        }
      } catch (error) {
        send(ws, {
          type: 'frame_error',
          message: error.message,
        });
      } finally {
        session.processingFrame = false;
      }
    });

      send(ws, { type: "connected" });

      await session.processor.ready;

      if (session.closed || ws.readyState !== WebSocket.OPEN) {
        await cleanupSession(session);
        return;
      }

      session.timeout = setTimeout(() => {
        send(ws, {
          type: 'session_timeout',
          message: 'The ten-minute session limit has been reached.',
        });

        ws.close(1000, 'Session time limit reached.');
      }, MAX_SESSION_MS);

    } catch (error) {
      console.error('SmartSpectra initialization failed:', error.message);

      send(ws, {
        type: 'error',
        message: 'SmartSpectra initialization failed.',
      });

      await cleanupSession(session);
      ws.close(1011, 'SmartSpectra initialization failed.');
      return;
    }


  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`TIDEKEEPER listening on port ${PORT}`);
});
