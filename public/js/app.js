const $ = (id) => document.getElementById(id);

const elements = {
  consent: $('consentCheck'),
  accessCode: $('accessCode'),
  start: $('startButton'),
  stop: $('stopButton'),
  status: $('controlStatus'),
  connection: $('connectionText'),
  dot: $('statusDot'),
  video: $('cameraPreview'),
  scene: $('oceanScene'),
  sceneState: $('sceneState'),
  sceneMessage: $('sceneMessage'),
  worldStatus: $('worldStatus'),
  signalTag: $('signalTag'),
  heart: $('heartValue'),
  breathing: $('breathingValue'),
  quality: $('qualityValue'),
};

let cameraStream = null;
let socket = null;
let frameTimer = null;
let canvas = null;
let context = null;
let active = false;
let signalResetTimer = null;
let framePending = false;
let clientSentFrames = 0;
let clientEncodeTotalMs = 0;
let clientLastSendAt = 0;
let clientSendIntervalTotalMs = 0;
let clientSendIntervals = 0;
let clientDiagnosticsSent = false;

function updateStartAvailability() {
  elements.start.disabled =
    !elements.consent.checked ||
    !elements.accessCode.value.trim() ||
    active;
}

elements.consent.addEventListener('change', updateStartAvailability);
elements.accessCode.addEventListener('input', updateStartAvailability);

function setConnection(connected) {
  elements.connection.textContent = connected ? 'CONNECTED' : 'OFFLINE';
  elements.dot.classList.toggle('connected', connected);
}

function setStatus(message) {
  elements.status.textContent = message;
}

function stopCamera() {
  framePending = false;
  if (frameTimer) {
    clearInterval(frameTimer);
    frameTimer = null;
  }

  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }

  elements.video.srcObject = null;
  elements.video.style.display = 'none';
}

function resetOceanResponse() {
  elements.scene.style.setProperty('--ocean-glow-opacity', '.12');
  elements.scene.style.setProperty('--ocean-brightness', '1');
  elements.scene.style.setProperty('--wave-duration-one', '7s');
  elements.scene.style.setProperty('--wave-duration-two', '9s');
  elements.scene.style.setProperty('--wave-duration-three', '11s');
}

function resetSignals() {
  clearTimeout(signalResetTimer);
  signalResetTimer = null;
  resetOceanResponse();
  elements.heart.textContent = '—';
  elements.breathing.textContent = '—';
  elements.quality.textContent = '—';
  elements.signalTag.textContent = 'NOT ACTIVE';
}

function endExperience(message = 'Experience ended.') {
  active = false;
  stopCamera();

  if (socket) {
    const currentSocket = socket;
    socket = null;

    if (
      currentSocket.readyState === WebSocket.OPEN ||
      currentSocket.readyState === WebSocket.CONNECTING
    ) {
      currentSocket.close();
    }
  }

  elements.start.hidden = false;
  updateStartAvailability();
  elements.stop.hidden = true;

  elements.scene.classList.remove('active');
  elements.sceneState.textContent = 'DORMANT';
  elements.sceneMessage.innerHTML =
    '<span class="center-symbol">≈</span><span>Waiting for your signal</span>';
  elements.worldStatus.textContent = 'AWAITING CONNECTION';

  resetSignals();
  setConnection(false);
  setStatus(message);
}

function sendFrame() {
  if (
    !active ||
    !socket ||
    socket.readyState !== WebSocket.OPEN ||
    !elements.video.videoWidth ||
    framePending
  ) {
    return;
  }

  framePending = true;
  const encodeStartedAt = performance.now();

  try {
    const videoWidth = elements.video.videoWidth;
    const videoHeight = elements.video.videoHeight;
    const scale = Math.min(360 / videoWidth, 480 / videoHeight, 1);

    canvas.width = Math.round(videoWidth * scale);
    canvas.height = Math.round(videoHeight * scale);

    context.drawImage(elements.video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob((blob) => {
      try {
        const encodeMs = performance.now() - encodeStartedAt;

        if (blob && active && socket && socket.readyState === WebSocket.OPEN) {
          const sentAt = performance.now();

          clientSentFrames += 1;
          clientEncodeTotalMs += encodeMs;

          if (clientLastSendAt) {
            clientSendIntervalTotalMs += sentAt - clientLastSendAt;
            clientSendIntervals += 1;
          }

          clientLastSendAt = sentAt;
          socket.send(blob);

          if (clientSentFrames % 10 === 0) {
            const track = cameraStream?.getVideoTracks()[0];
            socket.send(JSON.stringify({
              type: 'client_diagnostics',
              sentFrames: clientSentFrames,
              cameraSettings: track?.getSettings?.() || {},
              videoWidth: elements.video.videoWidth,
              videoHeight: elements.video.videoHeight,
              averageEncodeMs: Number((clientEncodeTotalMs / clientSentFrames).toFixed(1)),
              averageSendFps: clientSendIntervals
                ? Number((clientSendIntervals * 1000 / clientSendIntervalTotalMs).toFixed(1))
                : 0,
            }));
          }
        }
      } finally {
        framePending = false;
      }
    }, 'image/jpeg', 0.45);
  } catch (error) {
    framePending = false;
    setStatus('Camera frame could not be captured.');
  }
}

function connectSocket(accessCode) {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${protocol}//${location.host}/stream`;

  return new Promise((resolve, reject) => {
    const connection = new WebSocket(url);
    socket = connection;
    connection.binaryType = 'arraybuffer';

    let settled = false;

    function finish(error = null) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);

      if (error) {
        reject(error);
      } else {
        resolve();
      }
    }

    const timeout = setTimeout(() => {
      finish(new Error('SmartSpectra session startup timed out.'));
      connection.close();
    }, 45000);

    connection.addEventListener('open', () => {
      if (socket !== connection) return;

      setConnection(true);
      setStatus('Checking access code...');

      connection.send(JSON.stringify({
        type: 'authorize',
        code: accessCode,
      }));
    }, { once: true });

    connection.addEventListener('message', (event) => {
      let data;

      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }

      handleServerMessage(data);

      if (data.type === 'connected') {
        finish();
      }

      if (data.type === 'error' && !active && data.retryable === false) {
        finish(new Error(data.message || 'SmartSpectra error.'));
      }
    });

    connection.addEventListener('error', () => {
      finish(new Error('Unable to connect to the TIDEKEEPER server.'));
    }, { once: true });

    connection.addEventListener('close', (event) => {
      finish(new Error(
        event.reason || 'Server connection closed before the session was ready.'
      ));

      if (socket === connection) {
        setConnection(false);

        if (active) {
          const reason = event.reason || (
            event.code === 1006
              ? 'The connection was lost unexpectedly.'
              : 'The server closed the connection without a reason.'
          );

          endExperience(`Connection closed (${event.code}): ${reason}`);
        }
      }
    });
  });
}

function handleServerMessage(data) {
  if (data.type === 'connected') {
    setStatus('SmartSpectra session connected.');
    return;
  }

  if (data.type === 'status') {
    const detail = data.status;

    if (detail?.type === 'validation') {
      setStatus(detail.hint || 'Validating camera signal...');
    } else {
      setStatus(
        detail?.status?.message ||
        detail?.status?.status ||
        'SmartSpectra is processing.'
      );
    }

    return;
  }

  if (data.type === 'session_timeout') {
    endExperience(
      data.message || 'The session time limit has been reached.'
    );
    return;
  }

  if (data.type === 'metrics') {
    displayMetrics(data.metrics);
    return;
  }

  if (data.type === 'metrics_unavailable') {
    setStatus(data.message);
    return;
  }

  if (data.type === 'frame_error' || data.type === 'error') {
    setStatus(data.message || 'Processing error.');
  }
}

function latestMeasurement(samples) {
  if (!Array.isArray(samples) || samples.length === 0) return null;

  const sample = samples[samples.length - 1];
  const value = sample?.value;

  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : null;
}

function applyOceanResponse(heartRate, breathingRate) {
  const scene = elements.scene;

  if (Number.isFinite(heartRate) && heartRate > 0) {
    const intensity = Math.max(0, Math.min(1, (heartRate - 45) / 95));

    scene.style.setProperty(
      '--ocean-glow-opacity',
      (0.12 + intensity * 0.30).toFixed(3)
    );

    scene.style.setProperty(
      '--ocean-brightness',
      (0.94 + intensity * 0.18).toFixed(3)
    );
  }

  if (Number.isFinite(breathingRate) && breathingRate > 0) {
    const rhythm = Math.max(0, Math.min(1, (breathingRate - 6) / 24));

    scene.style.setProperty(
      '--wave-duration-one',
      `${(11 - rhythm * 5).toFixed(2)}s`
    );

    scene.style.setProperty(
      '--wave-duration-two',
      `${(13 - rhythm * 6).toFixed(2)}s`
    );

    scene.style.setProperty(
      '--wave-duration-three',
      `${(15 - rhythm * 7).toFixed(2)}s`
    );
  }
}

function displayMetrics(metrics) {
  if (!metrics || typeof metrics !== 'object') return;

  const heartRate = latestMeasurement(metrics.cardio?.pulseRate);
  const breathingRate = latestMeasurement(metrics.breathing?.rate);

  // Ignore empty or invalid measurement updates.
  if (heartRate === null && breathingRate === null) {
    return;
  }

  applyOceanResponse(heartRate, breathingRate);

  clearTimeout(signalResetTimer);
  signalResetTimer = setTimeout(() => {
    resetOceanResponse();
    elements.heart.textContent = '—';
    elements.breathing.textContent = '—';
    elements.quality.textContent = '—';
    elements.signalTag.textContent = 'SIGNAL PAUSED';
    elements.sceneState.textContent = 'RESTING';
    elements.worldStatus.textContent = 'AWAITING SIGNALS';
  }, 5000);

  if (heartRate !== null) {
    elements.heart.textContent = heartRate.toFixed(1);
  }

  if (breathingRate !== null) {
    elements.breathing.textContent = breathingRate.toFixed(1);
  }

  elements.signalTag.textContent = 'RECEIVING DATA';
  elements.quality.textContent = 'RECEIVING';

  elements.scene.classList.add('active');
  elements.sceneState.textContent = 'RESPONDING';
  elements.sceneMessage.innerHTML =
    '<span class="center-symbol">≈</span><span>Your world is responding</span>';
  elements.worldStatus.textContent = 'SIGNALS RECEIVED';
}

async function startExperience() {
  if (!elements.consent.checked || active) return;

  const accessCode = elements.accessCode.value.trim();

  if (!accessCode) {
    setStatus('Enter the experience access code first.');
    updateStartAvailability();
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus('Camera access requires HTTPS or localhost.');
    return;
  }

  elements.start.disabled = true;
  setStatus('Verifying experience access...');

  try {
    await connectSocket(accessCode);
    active = true;

    setStatus('Access verified. Requesting camera permission...');

    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 30 },
      },
    });

    if (!active || !socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error('Server connection closed before camera startup.');
    }

    elements.video.srcObject = cameraStream;
    elements.video.style.display = 'block';
    await elements.video.play();

    canvas = document.createElement('canvas');
    context = canvas.getContext('2d', { alpha: false });

    if (!context) {
      throw new Error('Camera frame processing is unavailable.');
    }

    elements.start.hidden = true;
    elements.stop.hidden = false;

    elements.scene.classList.add('active');
    elements.sceneState.textContent = 'INITIALIZING';
    elements.sceneMessage.innerHTML =
      '<span class="center-symbol">≈</span><span>Finding your signal...</span>';
    elements.worldStatus.textContent = 'PROCESSING';
    elements.signalTag.textContent = 'INITIALIZING';

    setStatus('Camera active. Sending frames for processing.');
    frameTimer = setInterval(sendFrame, 40);
  } catch (error) {
    endExperience(error.message || 'Unable to start experience.');
  }
}

elements.start.addEventListener('click', startExperience);
elements.stop.addEventListener('click', () => endExperience());

window.addEventListener('beforeunload', () => {
  stopCamera();
  socket?.close();
});

updateStartAvailability();
setConnection(false);
