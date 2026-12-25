import {
  SmartSpectraSDK,
  FrameTransform,
  PixelFormat,
  breathingMetrics,
  MetricType,
} from '@smartspectra/node-sdk';

import { decodeMetrics } from '@smartspectra/node-sdk/messages';

const RUNNING_STATUS = 3;
const ERROR_STATUS = 5;
const STARTUP_TIMEOUT_MS = 30000;

export function createSmartSpectra({ apiKey, onMetrics, onStatus, onError }) {
  if (!apiKey) {
    throw new Error('SMARTSPECTRA_API_KEY is not configured.');
  }

  const sdk = new SmartSpectraSDK({
    apiKey,
    requestedMetrics: [...breathingMetrics, MetricType.PULSE_RATE],
  });

  let ready = false;
  let started = false;
  let stopped = false;
  let startedAtUs = 0;
  let rejectStartup;

  let frameEvents = 0;
  let framePassed = 0;
  let frameFailed = 0;

  sdk.on('frameSentThrough', (sent, timestampUs) => {
    frameEvents += 1;

    if (sent) framePassed += 1;
    else frameFailed += 1;

    if (frameEvents <= 10 || frameEvents % 100 === 0) {
      console.log('[SmartSpectra] Frame pipeline:', {
        sent,
        timestampUs,
        frameEvents,
        framePassed,
        frameFailed,
      });
    }
  });

  const startup = new Promise((resolve, reject) => {
    let settled = false;

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('SmartSpectra did not become ready within 30 seconds.'));
    }, STARTUP_TIMEOUT_MS);

    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);

      if (error) reject(error);
      else resolve();
    }

    rejectStartup = finish;

    sdk.on('processingStatus', (status) => {
      console.log('[SmartSpectra] Processing status:', status);
      onStatus?.({ type: 'processing', status });

      if (status === RUNNING_STATUS) {
        ready = true;
        finish();
      } else if (status === ERROR_STATUS) {
        const error = new Error('SmartSpectra entered an error state.');
        error.retryable = false;

        if (ready) {
          onError?.({ message: error.message, retryable: false });
        } else {
          finish(error);
        }
      }
    });

    sdk.on('validationStatus', (code, timestamp, hint) => {
      console.log('[SmartSpectra] Validation:', { code, timestamp, hint });
      onStatus?.({ type: 'validation', code, timestamp, hint });
    });

    sdk.on('metrics', (buffer, timestampUs) => {
      try {
        onMetrics?.(decodeMetrics(buffer), timestampUs);
      } catch (error) {
        onError?.({
          message: error.message,
          retryable: false,
        });
      }
    });

    sdk.on('error', (code, message, retryable) => {
      console.error('[SmartSpectra] SDK error:', { code, message, retryable });
      const error = new Error(message || 'SmartSpectra processing error.');
      error.code = code;
      error.retryable = retryable;

      if (ready === false && retryable === true) {
        onError?.({ code, message: error.message, retryable });
      } else if (ready === false) {
        finish(error);
      } else {
        onError?.({ code, message: error.message, retryable });
      }
    });

    try {
      sdk.useCustomInput(FrameTransform.kNone);
      startedAtUs = Number(process.hrtime.bigint() / 1000n);
      sdk.start();
      started = true;
    } catch (error) {
      finish(error);
    }
  });

  return {
    ready: startup,

    sendFrame(frame) {
      if (!started || stopped) return false;

      return sdk.sendFrame(
        frame.rgb,
        frame.width,
        frame.height,
        frame.stride,
        PixelFormat.kRGB,
        frame.timestampUs - startedAtUs,
      );
    },

    async stop() {
      if (stopped) return;
      stopped = true;
      rejectStartup?.(new Error('SmartSpectra session was stopped during startup.'));

      try {
        await sdk.stopAsync();
      } finally {
        await sdk.destroy();
      }
    },
  };
}
