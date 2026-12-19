import {
  SmartSpectraSDK,
  FrameTransform,
  PixelFormat,
  breathingMetrics,
  cardioMetrics,
} from '@smartspectra/node-sdk';

import { decodeMetrics } from '@smartspectra/node-sdk/messages';

export function createSmartSpectra({ apiKey, onMetrics, onStatus, onError }) {
  if (!apiKey) {
    throw new Error('SMARTSPECTRA_API_KEY is not configured.');
  }

  const sdk = new SmartSpectraSDK({
    apiKey,
    requestedMetrics: [...breathingMetrics, ...cardioMetrics],
  });

  sdk.on('processingStatus', (status) => {
    onStatus?.({ type: 'processing', status });
  });

  sdk.on('validationStatus', (code, timestamp, hint) => {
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
    onError?.({ code, message, retryable });
  });

  sdk.useCustomInput(FrameTransform.kNone);
  sdk.start();

  return {
    sendFrame(frame) {
      return sdk.sendFrame(
        frame.rgb,
        frame.width,
        frame.height,
        frame.stride,
        PixelFormat.kRGB,
        frame.timestampUs,
      );
    },

    async stop() {
      await sdk.stopAsync();
      await sdk.destroy();
    },
  };
}
