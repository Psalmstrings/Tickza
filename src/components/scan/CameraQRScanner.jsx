import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  Camera, CameraOff, RefreshCw, Zap, ZapOff,
  AlertCircle, Video, SwitchCamera, Upload, FlipHorizontal2
} from 'lucide-react';

const DECODER_HOST_ID = 'tickza-qr-decoder-host';
const FILE_DECODER_HOST_ID = 'tickza-qr-file-decoder-host';
const SCAN_INTERVAL_MS = 100;
const SAME_CODE_COOLDOWN_MS = 3000;
const MAX_DECODE_CANVAS_SIZE = 800;

const stopMediaStream = (stream) => {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => {
      try {
        track.onended = null;
        track.stop();
      } catch (e) {}
    });
  } catch (e) {}
};

const pickPreferredRearDevice = (devices) => {
  const videoInputs = devices.filter((d) => d.kind === 'videoinput');
  const rearCandidates = videoInputs.filter((d) => {
    const label = d.label || '';
    const isRear = /back|rear|environment/i.test(label);
    const isFront = /front|user|selfie|facetime/i.test(label);
    const isAuxiliary = /depth|ir|infrared|virtual|tof/i.test(label);
    return isRear && !isFront && !isAuxiliary;
  });

  if (rearCandidates.length === 0) return null;

  // Prefer main/wide camera 0 over telephoto/macro/ultra-wide when multiple rear sensors exist
  const primary = rearCandidates.find((d) =>
    /main|camera2 0|0, facing back|back camera$|\bwide\b/i.test(d.label || '') &&
    !/ultra|tele|macro/i.test(d.label || '')
  );
  return primary || rearCandidates[0];
};

const pickPreferredFrontDevice = (devices) => {
  const videoInputs = devices.filter((d) => d.kind === 'videoinput');
  return (
    videoInputs.find((d) => /front|user|selfie|facetime/i.test(d.label || '')) ||
    null
  );
};

const waitForVideoPlayback = (videoEl, stream, isStale) => {
  return new Promise((resolve, reject) => {
    let settled = false;
    let pollTimer = null;
    let timeoutTimer = null;

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      videoEl.removeEventListener('loadedmetadata', checkReady);
      videoEl.removeEventListener('loadeddata', checkReady);
      videoEl.removeEventListener('playing', checkReady);
      videoEl.removeEventListener('canplay', checkReady);
      videoEl.removeEventListener('resize', checkReady);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const checkReady = () => {
      if (isStale()) {
        const aborted = new Error('Operation superseded');
        aborted.code = 'ABORTED';
        fail(aborted);
        return;
      }

      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') {
        const endedErr = new Error('Camera track ended before playback started');
        endedErr.code = 'VIDEO_NOT_READY';
        fail(endedErr);
        return;
      }

      if (
        videoEl.videoWidth > 0 &&
        videoEl.videoHeight > 0 &&
        videoEl.readyState >= 2 &&
        !videoEl.paused
      ) {
        succeed();
      }
    };

    videoEl.addEventListener('loadedmetadata', checkReady);
    videoEl.addEventListener('loadeddata', checkReady);
    videoEl.addEventListener('playing', checkReady);
    videoEl.addEventListener('canplay', checkReady);
    videoEl.addEventListener('resize', checkReady);

    videoEl.muted = true;
    videoEl.defaultMuted = true;
    videoEl.playsInline = true;
    videoEl.autoplay = true;
    videoEl.setAttribute('muted', '');
    videoEl.setAttribute('playsinline', '');
    videoEl.setAttribute('webkit-playsinline', '');
    videoEl.setAttribute('autoplay', '');
    videoEl.srcObject = stream;

    const playPromise = videoEl.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          checkReady();
        })
        .catch((err) => {
          if (isStale()) {
            const aborted = new Error('Operation superseded');
            aborted.code = 'ABORTED';
            fail(aborted);
            return;
          }
          // AbortError can occur if srcObject changed mid-play
          if (err?.name === 'NotAllowedError') {
            err.code = 'AUTOPLAY_BLOCKED';
            fail(err);
          } else if (err?.name !== 'AbortError') {
            err.code = 'VIDEO_PLAY_FAILED';
            fail(err);
          }
        });
    }

    // Fallback poll for mobile Safari where resize/playing events can lag behind videoWidth population
    pollTimer = setInterval(checkReady, 60);

    timeoutTimer = setTimeout(() => {
      if (
        videoEl.videoWidth > 0 &&
        videoEl.videoHeight > 0 &&
        !videoEl.paused
      ) {
        succeed();
      } else {
        const err = new Error('Timed out waiting for live camera video frames');
        err.code = 'VIDEO_NOT_READY';
        fail(err);
      }
    }, 4500);
  });
};

export default function CameraQRScanner({
  onScan,
  active = true,
  paused = false,
  autoStart = true,
}) {
  const [cameras, setCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [facingMode, setFacingMode] = useState('environment');
  const [mirrorFrontPreview, setMirrorFrontPreview] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');
  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [isProcessingFile, setIsProcessingFile] = useState(false);

  const videoRef = useRef(null);
  const activeStreamRef = useRef(null);
  const decodeCanvasRef = useRef(null);
  const smallDecodeCanvasRef = useRef(null);
  const decoderInstanceRef = useRef(null);
  const fileDecoderInstanceRef = useRef(null);
  const scanTimerRef = useRef(null);
  const fileInputRef = useRef(null);

  const mountedRef = useRef(true);
  const opIdRef = useRef(0);
  const isScanningRef = useRef(false);
  const startingRef = useRef(false);
  const facingModeRef = useRef('environment');
  const pausedRef = useRef(paused);
  const prevPausedRef = useRef(paused);
  const activeRef = useRef(active);
  const userStoppedRef = useRef(false);
  const wasActiveBeforeHideRef = useRef(false);
  const onScanRef = useRef(onScan);
  const lastScannedRef = useRef({ text: '', time: 0 });
  const frameCountRef = useRef(0);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    const wasPaused = prevPausedRef.current;
    pausedRef.current = paused;
    prevPausedRef.current = paused;
    // Allow immediate re-scan of any ticket (including duplicate check-in tests) when unpaused
    if (wasPaused && !paused) {
      lastScannedRef.current = { text: '', time: 0 };
    }
  }, [paused]);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  // Audio & Haptic Feedback
  const playFeedback = useCallback((success = true) => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (success) {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(880, ctx.currentTime);
          osc.frequency.exponentialRampToValueAtTime(1760, ctx.currentTime + 0.12);
          gain.gain.setValueAtTime(0.3, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.12);
          osc.start();
          osc.stop(ctx.currentTime + 0.12);
        } else {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(220, ctx.currentTime);
          gain.gain.setValueAtTime(0.3, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
          osc.start();
          osc.stop(ctx.currentTime + 0.25);
        }
      }
    } catch (e) {}

    if (navigator.vibrate) {
      try {
        navigator.vibrate(success ? [80, 40, 80] : [200, 100, 200]);
      } catch (e) {}
    }
  }, []);

  // Lazily create QR decoder shim from html5-qrcode (restricted strictly to QR_CODE for speed)
  const getLiveDecoder = useCallback(() => {
    if (!decoderInstanceRef.current) {
      const host = document.getElementById(DECODER_HOST_ID);
      if (host) {
        decoderInstanceRef.current = new Html5Qrcode(DECODER_HOST_ID, {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          useBarCodeDetectorIfSupported: true,
          verbose: false,
        });
      }
    }
    return decoderInstanceRef.current?.qrcode || null;
  }, []);

  const getFileDecoder = useCallback(() => {
    if (!fileDecoderInstanceRef.current) {
      const host = document.getElementById(FILE_DECODER_HOST_ID);
      if (host) {
        fileDecoderInstanceRef.current = new Html5Qrcode(FILE_DECODER_HOST_ID, {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          useBarCodeDetectorIfSupported: true,
          verbose: false,
        });
      }
    }
    return fileDecoderInstanceRef.current;
  }, []);

  // Read-only device enumeration (NEVER opens a second getUserMedia stream)
  const refreshDeviceList = useCallback(async (activeDeviceId = '') => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return [];
      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = allDevices
        .filter((d) => d.kind === 'videoinput')
        .map((d) => ({ id: d.deviceId, label: d.label }));
      if (mountedRef.current) {
        setCameras(videoInputs);
        if (activeDeviceId) {
          setSelectedCameraId(activeDeviceId);
        }
      }
      return videoInputs;
    } catch (e) {
      return [];
    }
  }, []);

  const stopDecodeLoop = useCallback(() => {
    if (scanTimerRef.current) {
      clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
  }, []);

  // Cleanly stop active stream and detach from <video>
  const cleanupStreamAndVideo = useCallback(() => {
    stopDecodeLoop();

    if (activeStreamRef.current) {
      stopMediaStream(activeStreamRef.current);
      activeStreamRef.current = null;
    }

    const videoEl = videoRef.current;
    if (videoEl) {
      if (videoEl.srcObject) {
        stopMediaStream(videoEl.srcObject);
      }
      try {
        videoEl.pause();
      } catch (e) {}
      videoEl.srcObject = null;
      try {
        videoEl.removeAttribute('src');
      } catch (e) {}
    }

    isScanningRef.current = false;
    if (mountedRef.current) {
      setIsScanning(false);
      setTorchOn(false);
      setHasTorch(false);
    }
  }, [stopDecodeLoop]);

  // Public stop handler (marks userStopped so autoStart/visibility won't hijack)
  const stopCamera = useCallback((isUserAction = true) => {
    if (isUserAction) {
      userStoppedRef.current = true;
    }
    opIdRef.current += 1;
    cleanupStreamAndVideo();
    startingRef.current = false;
    if (mountedRef.current) {
      setStarting(false);
    }
  }, [cleanupStreamAndVideo]);

  // Continuous QR frame decode loop
  const scheduleNextDecode = useCallback((myOpId) => {
    stopDecodeLoop();

    const runTick = async () => {
      if (
        !mountedRef.current ||
        !isScanningRef.current ||
        opIdRef.current !== myOpId
      ) {
        return;
      }

      if (pausedRef.current || document.hidden) {
        scanTimerRef.current = setTimeout(runTick, 150);
        return;
      }

      const videoEl = videoRef.current;
      const decoder = getLiveDecoder();

      if (
        videoEl &&
        decoder &&
        videoEl.readyState >= 2 &&
        videoEl.videoWidth > 0 &&
        videoEl.videoHeight > 0 &&
        !videoEl.paused
      ) {
        try {
          if (!decodeCanvasRef.current) {
            decodeCanvasRef.current = document.createElement('canvas');
          }
          if (!smallDecodeCanvasRef.current) {
            smallDecodeCanvasRef.current = document.createElement('canvas');
          }

          const canvas = decodeCanvasRef.current;
          const smallCanvas = smallDecodeCanvasRef.current;
          const vw = videoEl.videoWidth;
          const vh = videoEl.videoHeight;
          const cropSize = Math.min(vw, vh);
          const sx = Math.floor((vw - cropSize) / 2);
          const sy = Math.floor((vh - cropSize) / 2);
          const targetSize = Math.min(cropSize, MAX_DECODE_CANVAS_SIZE);

          const tryDecodeCanvas = async (targetCanvas, drawSize, flipped, padding = 0) => {
            const totalSize = drawSize + padding * 2;
            if (targetCanvas.width !== totalSize || targetCanvas.height !== totalSize) {
              targetCanvas.width = totalSize;
              targetCanvas.height = totalSize;
            }
            const c = targetCanvas.getContext('2d', { willReadFrequently: true });
            if (!c) return null;
            c.imageSmoothingEnabled = false;
            c.setTransform(1, 0, 0, 1, 0, 0);
            if (padding > 0) {
              c.fillStyle = '#FFFFFF';
              c.fillRect(0, 0, totalSize, totalSize);
            }
            if (flipped) {
              c.setTransform(-1, 0, 0, 1, totalSize, 0);
            }
            c.drawImage(videoEl, sx, sy, cropSize, cropSize, padding, padding, drawSize, drawSize);
            c.setTransform(1, 0, 0, 1, 0, 0);
            try {
              return await decoder.decodeRobustlyAsync(targetCanvas);
            } catch (e) {
              return null;
            }
          };

          frameCountRef.current += 1;
          const fallbackSize = frameCountRef.current % 2 === 0 ? 360 : 320;

          // 1. Standard orientation (full resolution, then padded 360px/320px crisp fallback)
          let decodedResult = await tryDecodeCanvas(canvas, targetSize, false, 0);
          if (
            !decodedResult &&
            mountedRef.current &&
            isScanningRef.current &&
            opIdRef.current === myOpId &&
            !pausedRef.current
          ) {
            decodedResult = await tryDecodeCanvas(smallCanvas, fallbackSize, false, 100);
          }

          // 2. Horizontally un-flipped pass for mirrored front camera streams (and periodic fallback)
          const shouldCheckFlipped =
            !decodedResult &&
            (facingModeRef.current === 'user' || frameCountRef.current % 4 === 0);

          if (
            shouldCheckFlipped &&
            mountedRef.current &&
            isScanningRef.current &&
            opIdRef.current === myOpId &&
            !pausedRef.current
          ) {
            decodedResult = await tryDecodeCanvas(canvas, targetSize, true, 0);
            if (
              !decodedResult &&
              mountedRef.current &&
              isScanningRef.current &&
              opIdRef.current === myOpId &&
              !pausedRef.current
            ) {
              decodedResult = await tryDecodeCanvas(smallCanvas, fallbackSize, true, 100);
            }
          }

          if (
            decodedResult?.text &&
            mountedRef.current &&
            isScanningRef.current &&
            opIdRef.current === myOpId &&
            !pausedRef.current
          ) {
            const now = Date.now();
            const isDuplicate =
              decodedResult.text === lastScannedRef.current.text &&
              now - lastScannedRef.current.time < SAME_CODE_COOLDOWN_MS;

            if (!isDuplicate) {
              lastScannedRef.current = { text: decodedResult.text, time: now };
              playFeedback(true);
              if (onScanRef.current) {
                onScanRef.current(decodedResult.text, decodedResult);
              }
            }
          }
        } catch (err) {
          // Ignore transient frame read errors
        }
      }

      if (
        mountedRef.current &&
        isScanningRef.current &&
        opIdRef.current === myOpId
      ) {
        scanTimerRef.current = setTimeout(runTick, SCAN_INTERVAL_MS);
      }
    };

    scanTimerRef.current = setTimeout(runTick, SCAN_INTERVAL_MS);
  }, [getLiveDecoder, playFeedback, stopDecodeLoop]);

  // Start or switch camera cleanly with serialized operation token
  const startCamera = useCallback(async (overrideFacingMode, overrideCameraId) => {
    const myOpId = ++opIdRef.current;
    const isStale = () => !mountedRef.current || opIdRef.current !== myOpId;

    userStoppedRef.current = false;
    const wasActive = Boolean(activeStreamRef.current || isScanningRef.current);
    const requestedMode = overrideFacingMode || facingModeRef.current || 'environment';
    const explicitDeviceId = typeof overrideCameraId === 'string' ? overrideCameraId : '';

    facingModeRef.current = requestedMode;
    startingRef.current = true;

    if (mountedRef.current) {
      setFacingMode(requestedMode);
      setStarting(true);
      setErrorMessage('');
      setErrorCode('');
      setNoticeMessage('');
    }

    // Stop previous stream completely before opening a new camera
    cleanupStreamAndVideo();

    // Give mobile camera HAL time to release previous lens when switching
    if (wasActive) {
      await new Promise((resolve) => setTimeout(resolve, 160));
      if (isStale()) return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      startingRef.current = false;
      if (mountedRef.current) {
        setStarting(false);
        setErrorCode('UNSUPPORTED');
        if (typeof window !== 'undefined' && !window.isSecureContext) {
          setErrorMessage(
            'Camera access requires HTTPS. Please open Tickza over a secure HTTPS URL, or enter the Ticket ID manually below.'
          );
        } else {
          setErrorMessage(
            'Camera streaming is not supported in this browser. Please use Safari (iOS) or Chrome (Android), or enter the Ticket ID manually below.'
          );
        }
      }
      return;
    }

    const tryAcquireAndRender = async (videoConstraints) => {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraints,
      });

      if (isStale()) {
        stopMediaStream(stream);
        const aborted = new Error('Operation superseded');
        aborted.code = 'ABORTED';
        throw aborted;
      }

      const videoEl = videoRef.current;
      if (!videoEl) {
        stopMediaStream(stream);
        const noEl = new Error('Video element not mounted');
        noEl.code = 'ABORTED';
        throw noEl;
      }

      try {
        await waitForVideoPlayback(videoEl, stream, isStale);
        return stream;
      } catch (err) {
        stopMediaStream(stream);
        if (videoEl.srcObject === stream) {
          videoEl.srcObject = null;
        }
        throw err;
      }
    };

    const isPermissionError = (err) => {
      const msg = `${err?.name || ''} ${err?.message || ''}`;
      return (
        err?.name === 'NotAllowedError' ||
        err?.name === 'PermissionDeniedError' ||
        err?.name === 'SecurityError' ||
        /permission|denied|not allowed/i.test(msg)
      );
    };

    const isConstraintOrNotFoundError = (err) => {
      return (
        err?.name === 'OverconstrainedError' ||
        err?.name === 'ConstraintNotSatisfiedError' ||
        err?.name === 'NotFoundError' ||
        err?.name === 'DevicesNotFoundError' ||
        err?.code === 'VIDEO_NOT_READY'
      );
    };

    const isHardwareBusyError = (err) => {
      return (
        err?.name === 'NotReadableError' ||
        err?.name === 'TrackStartError' ||
        err?.name === 'AbortError'
      );
    };

    let acquiredStream = null;
    let resolvedMode = requestedMode;
    let fallbackNotice = '';
    let lastError = null;

    try {
      if (explicitDeviceId) {
        // Explicit camera selected from device dropdown
        acquiredStream = await tryAcquireAndRender({
          deviceId: { exact: explicitDeviceId },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        });
      } else if (requestedMode === 'environment') {
        // Strategy 1: Strict rear camera constraint
        try {
          acquiredStream = await tryAcquireAndRender({
            facingMode: { exact: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          });
        } catch (err) {
          lastError = err;
          if (err?.code === 'ABORTED' || isPermissionError(err) || err?.code === 'AUTOPLAY_BLOCKED') {
            throw err;
          }

          // Retry once if hardware was still releasing after camera switch
          if (isHardwareBusyError(err)) {
            await new Promise((resolve) => setTimeout(resolve, 350));
            if (isStale()) return;
            try {
              acquiredStream = await tryAcquireAndRender({
                facingMode: { exact: 'environment' },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              });
            } catch (retryErr) {
              lastError = retryErr;
              if (retryErr?.code === 'ABORTED' || isPermissionError(retryErr)) throw retryErr;
            }
          }
        }

        // Strategy 2: Rear deviceId fallback (only if constraint/not-found, never steals stream)
        if (!acquiredStream && lastError && isConstraintOrNotFoundError(lastError)) {
          try {
            const rawDevices = await navigator.mediaDevices.enumerateDevices();
            const rearDev = pickPreferredRearDevice(rawDevices);
            if (rearDev?.deviceId) {
              acquiredStream = await tryAcquireAndRender({
                deviceId: { exact: rearDev.deviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              });
            }
          } catch (err) {
            lastError = err;
            if (err?.code === 'ABORTED' || isPermissionError(err)) throw err;
          }
        }

        // Strategy 3: Non-exact facingMode 'environment' (handles desktop webcams / older WebViews)
        if (!acquiredStream && lastError && isConstraintOrNotFoundError(lastError)) {
          try {
            const candidateStream = await tryAcquireAndRender({
              facingMode: 'environment',
              width: { ideal: 1280 },
              height: { ideal: 720 },
            });

            const track = candidateStream.getVideoTracks()[0];
            const settings = track?.getSettings?.() || {};
            const label = track?.label || '';
            const resolvedToFront =
              settings.facingMode === 'user' ||
              (/front|user|selfie|facetime/i.test(label) && !/back|rear|environment/i.test(label));

            if (resolvedToFront && wasActive) {
              // User explicitly asked to switch TO rear camera, but only front camera opened -> surface explicit error
              stopMediaStream(candidateStream);
              if (videoRef.current) videoRef.current.srcObject = null;
              const unavailErr = new Error('Rear camera unavailable on this device');
              unavailErr.code = 'REAR_CAMERA_UNAVAILABLE';
              throw unavailErr;
            }

            if (resolvedToFront || (!settings.facingMode && !/back|rear|environment/i.test(label))) {
              resolvedMode = 'user';
              fallbackNotice =
                'Rear camera was not detected on this device — using the available front camera instead.';
            }
            acquiredStream = candidateStream;
          } catch (err) {
            lastError = err;
            if (
              err?.code === 'ABORTED' ||
              err?.code === 'REAR_CAMERA_UNAVAILABLE' ||
              isPermissionError(err)
            ) {
              throw err;
            }
          }
        }

        if (!acquiredStream && lastError) {
          throw lastError;
        }
      } else {
        // Front Camera ('user')
        try {
          acquiredStream = await tryAcquireAndRender({
            facingMode: { exact: 'user' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          });
        } catch (err) {
          lastError = err;
          if (err?.code === 'ABORTED' || isPermissionError(err) || err?.code === 'AUTOPLAY_BLOCKED') {
            throw err;
          }

          if (isHardwareBusyError(err)) {
            await new Promise((resolve) => setTimeout(resolve, 350));
            if (isStale()) return;
            try {
              acquiredStream = await tryAcquireAndRender({
                facingMode: { exact: 'user' },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              });
            } catch (retryErr) {
              lastError = retryErr;
              if (retryErr?.code === 'ABORTED' || isPermissionError(retryErr)) throw retryErr;
            }
          }
        }

        if (!acquiredStream && lastError && isConstraintOrNotFoundError(lastError)) {
          try {
            acquiredStream = await tryAcquireAndRender({
              facingMode: 'user',
              width: { ideal: 1280 },
              height: { ideal: 720 },
            });
          } catch (err) {
            lastError = err;
            if (err?.code === 'ABORTED' || isPermissionError(err)) throw err;
          }
        }

        if (!acquiredStream && lastError && isConstraintOrNotFoundError(lastError)) {
          try {
            const rawDevices = await navigator.mediaDevices.enumerateDevices();
            const frontDev = pickPreferredFrontDevice(rawDevices);
            if (frontDev?.deviceId) {
              acquiredStream = await tryAcquireAndRender({
                deviceId: { exact: frontDev.deviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              });
            }
          } catch (err) {
            lastError = err;
            if (err?.code === 'ABORTED' || isPermissionError(err)) throw err;
          }
        }

        if (!acquiredStream && lastError) {
          throw lastError;
        }
      }

      if (isStale()) {
        stopMediaStream(acquiredStream);
        return;
      }

      // Stream is live and rendering frames on videoRef.current
      activeStreamRef.current = acquiredStream;
      facingModeRef.current = resolvedMode;
      isScanningRef.current = true;
      startingRef.current = false;

      const videoTrack = acquiredStream.getVideoTracks()[0];
      const trackSettings = videoTrack?.getSettings?.() || {};

      // Detect unexpected track termination (e.g., OS preemption, backgrounding)
      if (videoTrack) {
        videoTrack.onended = () => {
          if (opIdRef.current !== myOpId || !mountedRef.current || !isScanningRef.current) {
            return;
          }
          cleanupStreamAndVideo();
          setErrorCode('TRACK_ENDED');
          setErrorMessage('Camera feed was interrupted. Tap Start Camera to resume scanning.');
        };
      }

      const caps = videoTrack?.getCapabilities?.();
      const torchSupported = Boolean(caps && caps.torch);

      if (mountedRef.current) {
        setFacingMode(resolvedMode);
        setIsScanning(true);
        setStarting(false);
        setHasTorch(torchSupported);
        setErrorMessage('');
        setErrorCode('');
        setNoticeMessage(fallbackNotice);
      }

      // Safe read-only enumeration now that permissions are active
      refreshDeviceList(trackSettings.deviceId || '');
      scheduleNextDecode(myOpId);
    } catch (err) {
      if (err?.code === 'ABORTED' || isStale()) {
        return;
      }

      cleanupStreamAndVideo();
      startingRef.current = false;

      if (!mountedRef.current) return;

      setStarting(false);
      const errString = `${err?.name || ''} ${err?.message || ''}`.trim();

      if (isPermissionError(err)) {
        setErrorCode('PERMISSION_DENIED');
        setErrorMessage(
          'Camera permission was denied. Please allow camera access in your browser site settings (Safari: aA -> Website Settings -> Camera; Chrome: Lock icon -> Permissions) and tap Retry.'
        );
      } else if (err?.code === 'AUTOPLAY_BLOCKED') {
        setErrorCode('AUTOPLAY_BLOCKED');
        setErrorMessage(
          'Your browser paused automatic camera playback. Tap "Start Camera Scanner" below to activate the camera.'
        );
      } else if (err?.code === 'REAR_CAMERA_UNAVAILABLE') {
        setErrorCode('REAR_UNAVAILABLE');
        setErrorMessage(
          'The rear camera is unavailable on this device. You can switch to the Front Camera or enter the Ticket ID manually below.'
        );
      } else if (
        err?.name === 'NotFoundError' ||
        err?.name === 'DevicesNotFoundError' ||
        err?.name === 'OverconstrainedError'
      ) {
        setErrorCode('CAMERA_NOT_FOUND');
        setErrorMessage(
          requestedMode === 'environment'
            ? 'No rear camera could be initialized on this device. Try switching to Front Camera or enter the Ticket ID manually below.'
            : 'No camera hardware was detected on this device. You can enter the Ticket ID manually below.'
        );
      } else if (isHardwareBusyError(err)) {
        setErrorCode('HARDWARE_BUSY');
        setErrorMessage(
          'Camera hardware is busy or in use by another app. Close other camera apps and tap Retry.'
        );
      } else if (err?.code === 'VIDEO_NOT_READY') {
        setErrorCode('VIDEO_NOT_READY');
        setErrorMessage(
          'Camera opened but no live video frames appeared. Tap Retry or try switching cameras.'
        );
      } else {
        setErrorCode('UNKNOWN');
        setErrorMessage(
          errString
            ? `Could not start camera: ${errString}. You can also enter the Ticket ID manually below.`
            : 'Could not access device camera. Please check camera permissions and retry.'
        );
      }
    }
  }, [cleanupStreamAndVideo, refreshDeviceList, scheduleNextDecode]);

  // Switch between Back ('environment') and Front ('user') cameras
  const switchCameraMode = useCallback(async (newMode) => {
    if (newMode === facingModeRef.current && isScanningRef.current && !startingRef.current) {
      return;
    }
    setSelectedCameraId('');
    await startCamera(newMode, '');
  }, [startCamera]);

  // Quick Flip Camera (Back <-> Front)
  const flipCamera = useCallback(async () => {
    const nextFacing = facingModeRef.current === 'environment' ? 'user' : 'environment';
    await switchCameraMode(nextFacing);
  }, [switchCameraMode]);

  // Switch to a specific camera from dropdown
  const handleCameraChange = useCallback(async (e) => {
    const newId = e.target.value;
    setSelectedCameraId(newId);
    const chosen = cameras.find((c) => c.id === newId);
    const inferredMode =
      chosen?.label && /front|user|selfie|facetime/i.test(chosen.label)
        ? 'user'
        : 'environment';
    if (isScanningRef.current || startingRef.current) {
      await startCamera(inferredMode, newId);
    } else {
      facingModeRef.current = inferredMode;
      setFacingMode(inferredMode);
    }
  }, [cameras, startCamera]);

  // Toggle Torch / Flashlight on active video track
  const toggleTorch = useCallback(async () => {
    const track = activeStreamRef.current?.getVideoTracks?.()[0];
    if (!track || !hasTorch) return;
    try {
      const nextTorch = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: nextTorch }],
      });
      setTorchOn(nextTorch);
    } catch (err) {
      console.warn('[Torch Error]', err);
    }
  }, [hasTorch, torchOn]);

  // Photo / Screenshot QR File Upload (uses isolated Html5Qrcode instance so it works even while live camera runs)
  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsProcessingFile(true);
    setErrorMessage('');
    setErrorCode('');

    try {
      const fileDecoder = getFileDecoder();
      if (!fileDecoder) {
        throw new Error('QR decoder not ready');
      }
      const decodedText = await fileDecoder.scanFile(file, false);
      playFeedback(true);
      if (onScanRef.current) {
        onScanRef.current(decodedText, { source: 'file' });
      }
    } catch (err) {
      playFeedback(false);
      setErrorMessage('Could not find a valid QR code in the uploaded image. Please try a clearer photo.');
    } finally {
      setIsProcessingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Handle autoStart & active tab transitions cleanly
  useEffect(() => {
    mountedRef.current = true;
    if (!active) {
      if (isScanningRef.current || startingRef.current) {
        stopCamera(false);
      }
      return;
    }

    if (autoStart && !userStoppedRef.current && !isScanningRef.current && !startingRef.current) {
      startCamera(facingModeRef.current || 'environment');
    }
  }, [active, autoStart, startCamera, stopCamera]);

  // Recover cleanly on mobile browser tab/app switch (Safari/Chrome suspend video tracks in background)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        wasActiveBeforeHideRef.current = isScanningRef.current;
      } else if (document.visibilityState === 'visible') {
        if (
          wasActiveBeforeHideRef.current &&
          activeRef.current &&
          !userStoppedRef.current
        ) {
          const track = activeStreamRef.current?.getVideoTracks?.()[0];
          const videoEl = videoRef.current;
          if (!track || track.readyState !== 'live' || !videoEl || videoEl.videoWidth === 0) {
            startCamera(facingModeRef.current || 'environment');
          } else if (videoEl.paused) {
            videoEl.play().catch(() => {
              startCamera(facingModeRef.current || 'environment');
            });
          }
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [startCamera]);

  // Strict unmount cleanup (prevents StrictMode double-mount and navigation track leaks)
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      opIdRef.current += 1;
      cleanupStreamAndVideo();
    };
  }, [cleanupStreamAndVideo]);

  const showFrontMirror = facingMode === 'user' && mirrorFrontPreview;

  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      {/* Offscreen host elements for Html5Qrcode decoding shim & file upload */}
      <div
        id={DECODER_HOST_ID}
        aria-hidden="true"
        style={{
          position: 'absolute',
          width: '300px',
          height: '1px',
          overflow: 'hidden',
          opacity: 0,
          pointerEvents: 'none',
          zIndex: -1,
        }}
      />
      <div
        id={FILE_DECODER_HOST_ID}
        aria-hidden="true"
        style={{
          position: 'absolute',
          width: '300px',
          height: '1px',
          overflow: 'hidden',
          opacity: 0,
          pointerEvents: 'none',
          zIndex: -1,
        }}
      />

      {/* Scanner Viewport */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: '420px',
          aspectRatio: '1 / 1',
          minHeight: '260px',
          maxHeight: '380px',
          backgroundColor: '#070B19',
          borderRadius: '16px',
          overflow: 'hidden',
          boxShadow: isScanning
            ? '0 10px 30px rgba(16, 185, 129, 0.25), 0 0 0 2px #10B981'
            : '0 8px 24px rgba(11, 16, 38, 0.12), 0 0 0 1px #E2E8F0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'box-shadow 0.25s ease',
        }}
      >
        {/* Live Camera Video Element - always visible in DOM so mobile Safari/Chrome never stall playback */}
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            backgroundColor: '#070B19',
            transform: showFrontMirror ? 'scaleX(-1)' : 'none',
            borderRadius: '14px',
          }}
        />

        {/* Inactive Overlay (When camera is off) */}
        {!isScanning && !starting && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              padding: '24px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '14px',
              backgroundColor: '#0B1026',
              zIndex: 4,
            }}
          >
            <div
              style={{
                width: '68px',
                height: '68px',
                borderRadius: '50%',
                backgroundColor: 'rgba(255, 255, 255, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: errorMessage ? '#F59E0B' : '#10B981',
                boxShadow: '0 0 20px rgba(16, 185, 129, 0.15)',
              }}
            >
              {errorMessage ? <CameraOff size={34} /> : <Camera size={34} />}
            </div>
            <div>
              <p style={{ color: '#FFFFFF', fontWeight: 800, fontSize: '15px', margin: '0 0 6px' }}>
                {errorMessage ? 'Camera Not Active' : 'Camera Scanner Ready'}
              </p>
              <p style={{ color: '#94A3B8', fontSize: '12.5px', margin: 0, maxWidth: '270px', lineHeight: 1.4 }}>
                {errorMessage
                  ? 'Tap below to retry camera access or switch cameras.'
                  : 'Instant gate validation using your device rear or front camera.'}
              </p>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={() => startCamera(facingMode)}
                style={{
                  marginTop: '4px',
                  padding: '10px 20px',
                  borderRadius: '999px',
                  backgroundColor: '#10B981',
                  color: '#FFFFFF',
                  fontWeight: 700,
                  fontSize: '13.5px',
                  border: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 14px rgba(16, 185, 129, 0.35)',
                  touchAction: 'manipulation',
                }}
              >
                <Camera size={16} /> {errorMessage ? 'Retry Camera' : 'Tap to Open Camera'}
              </button>

              {(errorCode === 'REAR_UNAVAILABLE' || errorCode === 'CAMERA_NOT_FOUND') &&
                facingMode === 'environment' && (
                  <button
                    type="button"
                    onClick={() => switchCameraMode('user')}
                    style={{
                      marginTop: '4px',
                      padding: '10px 16px',
                      borderRadius: '999px',
                      backgroundColor: 'rgba(255, 255, 255, 0.14)',
                      color: '#FFFFFF',
                      fontWeight: 700,
                      fontSize: '13px',
                      border: '1px solid rgba(255, 255, 255, 0.25)',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      touchAction: 'manipulation',
                    }}
                  >
                    <SwitchCamera size={15} /> Use Front Camera
                  </button>
                )}
            </div>
          </div>
        )}

        {/* Starting Spinner */}
        {starting && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '12px',
              backgroundColor: '#0B1026',
              color: '#FFFFFF',
              zIndex: 5,
            }}
          >
            <RefreshCw size={32} className="animate-spin" color="#10B981" />
            <p style={{ fontSize: '13px', color: '#94A3B8', margin: 0, fontWeight: 600 }}>
              Starting {facingMode === 'environment' ? 'rear' : 'front'} camera…
            </p>
          </div>
        )}

        {/* Visual Target Frame & Active Controls when scanning */}
        {isScanning && (
          <>
            {/* Viewfinder target box */}
            <div
              style={{
                position: 'absolute',
                width: '70%',
                height: '70%',
                maxWidth: '240px',
                maxHeight: '240px',
                pointerEvents: 'none',
                zIndex: 6,
              }}
            >
              <div className="org-scanner-corner tl" style={{ borderColor: '#10B981', width: 28, height: 28 }} />
              <div className="org-scanner-corner tr" style={{ borderColor: '#10B981', width: 28, height: 28 }} />
              <div className="org-scanner-corner bl" style={{ borderColor: '#10B981', width: 28, height: 28 }} />
              <div className="org-scanner-corner br" style={{ borderColor: '#10B981', width: 28, height: 28 }} />
              {!paused && (
                <div
                  style={{
                    position: 'absolute',
                    left: '6px',
                    right: '6px',
                    height: '2px',
                    background: 'linear-gradient(90deg, transparent, #10B981, #34D399, transparent)',
                    boxShadow: '0 0 10px #10B981',
                    animation: 'orgScanline 2s ease-in-out infinite',
                  }}
                />
              )}
            </div>

            {/* Active Camera Indicator Pill */}
            <div
              style={{
                position: 'absolute',
                top: '12px',
                left: '12px',
                backgroundColor: paused ? 'rgba(15, 23, 42, 0.82)' : 'rgba(16, 185, 129, 0.92)',
                color: '#FFFFFF',
                fontSize: '11px',
                fontWeight: 700,
                padding: '4px 10px',
                borderRadius: '20px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                backdropFilter: 'blur(6px)',
                zIndex: 10,
                boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
              }}
            >
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  backgroundColor: paused ? '#FBBF24' : '#FFFFFF',
                  animation: paused ? 'none' : 'pulse 1s infinite',
                }}
              />
              {facingMode === 'environment' ? 'REAR CAMERA' : 'FRONT CAMERA'}
              {paused ? ' (PAUSED)' : ''}
            </div>

            {/* Action buttons inside camera view */}
            <div
              style={{
                position: 'absolute',
                top: '12px',
                right: '12px',
                display: 'flex',
                gap: '8px',
                zIndex: 10,
              }}
            >
              {/* Front Camera Mirror View Toggle */}
              {facingMode === 'user' && (
                <button
                  type="button"
                  onClick={() => setMirrorFrontPreview((prev) => !prev)}
                  title={mirrorFrontPreview ? 'Un-mirror front preview' : 'Mirror front preview'}
                  aria-label="Toggle Front Camera Mirror"
                  style={{
                    backgroundColor: mirrorFrontPreview ? '#4F46E5' : 'rgba(0, 0, 0, 0.6)',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '50%',
                    width: '36px',
                    height: '36px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    backdropFilter: 'blur(4px)',
                    touchAction: 'manipulation',
                  }}
                >
                  <FlipHorizontal2 size={17} />
                </button>
              )}

              {/* Torch Toggle */}
              {hasTorch && (
                <button
                  type="button"
                  onClick={toggleTorch}
                  aria-label="Toggle Flashlight"
                  style={{
                    backgroundColor: torchOn ? '#F59E0B' : 'rgba(0, 0, 0, 0.6)',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '50%',
                    width: '36px',
                    height: '36px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    backdropFilter: 'blur(4px)',
                    touchAction: 'manipulation',
                  }}
                >
                  {torchOn ? <ZapOff size={18} /> : <Zap size={18} />}
                </button>
              )}

              {/* Quick Flip Camera Button */}
              <button
                type="button"
                onClick={flipCamera}
                aria-label="Flip Camera"
                style={{
                  backgroundColor: 'rgba(0, 0, 0, 0.6)',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '50%',
                  width: '36px',
                  height: '36px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  backdropFilter: 'blur(4px)',
                  touchAction: 'manipulation',
                }}
              >
                <SwitchCamera size={18} />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Fallback Notice (e.g. desktop without rear camera) */}
      {noticeMessage && !errorMessage && (
        <div
          style={{
            marginTop: '10px',
            width: '100%',
            maxWidth: '420px',
            backgroundColor: '#FFFBEB',
            border: '1px solid #FDE68A',
            borderRadius: '10px',
            padding: '8px 12px',
            color: '#92400E',
            fontSize: '12px',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
            lineHeight: 1.4,
            textAlign: 'left',
          }}
        >
          <AlertCircle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{noticeMessage}</span>
        </div>
      )}

      {/* Error Alert */}
      {errorMessage && (
        <div
          style={{
            marginTop: '12px',
            width: '100%',
            maxWidth: '420px',
            backgroundColor: '#FEF2F2',
            border: '1px solid #FECACA',
            borderRadius: '10px',
            padding: '10px 14px',
            color: '#B91C1C',
            fontSize: '12.5px',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
            lineHeight: 1.4,
            textAlign: 'left',
          }}
        >
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Camera Controls & Selector Bar */}
      <div
        style={{
          marginTop: '12px',
          width: '100%',
          maxWidth: '420px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        {/* Dedicated Camera Selection: Back Camera (Rear) vs Front Camera (Selfie) */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          <button
            type="button"
            onClick={() => switchCameraMode('environment')}
            style={{
              padding: '9px 12px',
              borderRadius: '8px',
              border: facingMode === 'environment' ? '2px solid #10B981' : '1px solid #CBD5E1',
              backgroundColor: facingMode === 'environment' ? '#ECFDF5' : '#FFFFFF',
              color: facingMode === 'environment' ? '#065F46' : '#64748B',
              fontWeight: 700,
              fontSize: '12.5px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              cursor: 'pointer',
              boxShadow: facingMode === 'environment' ? '0 1px 3px rgba(16, 185, 129, 0.2)' : 'none',
              touchAction: 'manipulation',
              transition: 'all 0.15s ease',
            }}
          >
            <Camera size={15} color={facingMode === 'environment' ? '#10B981' : '#64748B'} />
            <span>Back Camera</span>
            {facingMode === 'environment' && (
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10B981' }} />
            )}
          </button>

          <button
            type="button"
            onClick={() => switchCameraMode('user')}
            style={{
              padding: '9px 12px',
              borderRadius: '8px',
              border: facingMode === 'user' ? '2px solid #10B981' : '1px solid #CBD5E1',
              backgroundColor: facingMode === 'user' ? '#ECFDF5' : '#FFFFFF',
              color: facingMode === 'user' ? '#065F46' : '#64748B',
              fontWeight: 700,
              fontSize: '12.5px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              cursor: 'pointer',
              boxShadow: facingMode === 'user' ? '0 1px 3px rgba(16, 185, 129, 0.2)' : 'none',
              touchAction: 'manipulation',
              transition: 'all 0.15s ease',
            }}
          >
            <SwitchCamera size={15} color={facingMode === 'user' ? '#10B981' : '#64748B'} />
            <span>Front Camera</span>
            {facingMode === 'user' && (
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10B981' }} />
            )}
          </button>
        </div>

        {/* Primary Start / Stop Button & Quick Flip */}
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            onClick={() => (isScanning || starting ? stopCamera(true) : startCamera(facingMode))}
            style={{
              flex: 1,
              minHeight: '46px',
              borderRadius: '10px',
              border: 'none',
              backgroundColor: isScanning || starting ? '#EF4444' : '#10B981',
              color: '#FFFFFF',
              fontWeight: 700,
              fontSize: '14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              cursor: 'pointer',
              boxShadow: isScanning || starting
                ? '0 2px 10px rgba(239, 68, 68, 0.25)'
                : '0 2px 10px rgba(16, 185, 129, 0.25)',
              touchAction: 'manipulation',
            }}
          >
            {starting ? (
              <>
                <RefreshCw size={17} className="animate-spin" /> Cancel / Stop Camera
              </>
            ) : isScanning ? (
              <>
                <CameraOff size={17} /> Stop Camera
              </>
            ) : (
              <>
                <Camera size={17} /> Start Camera Scanner
              </>
            )}
          </button>

          <button
            type="button"
            onClick={flipCamera}
            title="Switch front / rear camera"
            aria-label="Switch front or rear camera"
            style={{
              width: '46px',
              minHeight: '46px',
              borderRadius: '10px',
              border: '1px solid #CBD5E1',
              backgroundColor: '#FFFFFF',
              color: '#1E293B',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
              touchAction: 'manipulation',
            }}
          >
            <SwitchCamera size={18} />
          </button>
        </div>

        {/* Secondary: Device Dropdown & Photo Upload option */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
          {cameras.length > 1 && cameras.some((c) => c.label) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: 1, minWidth: '180px' }}>
              <Video size={14} color="#64748B" style={{ flexShrink: 0 }} />
              <select
                value={selectedCameraId}
                onChange={handleCameraChange}
                style={{
                  flex: 1,
                  padding: '7px 10px',
                  borderRadius: '6px',
                  border: '1px solid #E2E8F0',
                  fontSize: '12px',
                  color: '#1E293B',
                  backgroundColor: '#FFFFFF',
                  outline: 'none',
                  cursor: 'pointer',
                }}
              >
                {cameras.map((cam, idx) => (
                  <option key={cam.id} value={cam.id}>
                    {cam.label || `Camera ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              color: '#4F46E5',
              cursor: 'pointer',
              padding: '6px 10px',
              borderRadius: '6px',
              backgroundColor: '#EEF2FF',
              fontWeight: 600,
              marginLeft: 'auto',
              touchAction: 'manipulation',
            }}
          >
            {isProcessingFile ? (
              <RefreshCw size={13} className="animate-spin" />
            ) : (
              <Upload size={13} />
            )}
            <span>Scan from Image</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileUpload}
              style={{ display: 'none' }}
              disabled={isProcessingFile}
            />
          </label>
        </div>
      </div>
    </div>
  );
}
