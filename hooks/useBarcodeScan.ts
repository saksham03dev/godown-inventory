"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Html5Qrcode, Html5QrcodeSupportedFormats } from "html5-qrcode";

interface UseBarcodeScanOptions {
  onScan: (barcode: string) => void;
  enabled?: boolean;
  fps?: number;
  qrboxSize?: number;
  /** Ignore the same barcode for this many ms after a successful detect */
  debounceMs?: number;
  /** Unique DOM id when multiple scanner regions may exist */
  scannerElementId?: string;
}

interface UseBarcodeScanReturn {
  isScanning: boolean;
  cameraError: string | null;
  startScanning: () => Promise<void>;
  stopScanning: () => Promise<void>;
  resetDebounce: () => void;
  scannerElementId: string;
}

function stopElementMediaTracks(elementId: string) {
  const container = document.getElementById(elementId);
  if (!container) return;

  const videos = container.querySelectorAll("video");
  videos.forEach((video) => {
    const stream = video.srcObject;
    if (stream instanceof MediaStream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
    }
    video.srcObject = null;
  });
}

type CameraErrorKind =
  | "permission"
  | "busy"
  | "not_found"
  | "overconstrained"
  | "unsupported"
  | "unknown";

function getErrorText(err: unknown): string {
  if (err instanceof Error) {
    return `${err.name} ${err.message}`.trim();
  }
  if (typeof err === "string") {
    return err.trim();
  }
  return "";
}

function classifyCameraError(err: unknown): CameraErrorKind {
  const text = getErrorText(err);
  if (
    /NotAllowedError|PermissionDeniedError|Permission denied|Permission dismissed/i.test(
      text
    )
  ) {
    return "permission";
  }
  if (
    /NotReadableError|TrackStartError|Could not start video source/i.test(text)
  ) {
    return "busy";
  }
  if (
    /NotFoundError|DevicesNotFoundError|Requested device not found/i.test(
      text
    )
  ) {
    return "not_found";
  }
  if (/OverconstrainedError|ConstraintNotSatisfiedError/i.test(text)) {
    return "overconstrained";
  }
  if (
    /NotSupportedError|SecurityError|streaming not supported|mediaDevices|insecure context/i.test(
      text
    )
  ) {
    return "unsupported";
  }
  return "unknown";
}

function getFriendlyCameraError(err: unknown, isAutoResume = false): string {
  switch (classifyCameraError(err)) {
    case "permission":
      return isAutoResume
        ? "Camera paused when switching apps. Tap Retry to resume, or allow camera access in browser settings."
        : "Camera permission denied. Allow camera access in browser settings and retry.";
    case "busy":
      return "Camera is busy or locked by another app/tab. Close it and tap Retry.";
    case "not_found":
      return "No camera found on this device.";
    case "overconstrained":
      return "Camera constraints not supported on this device. Tap Retry.";
    case "unsupported":
      return "Camera requires HTTPS or localhost, or is not supported in this browser.";
    case "unknown": {
      if (err instanceof Error && err.message.trim()) {
        return err.message;
      }
      const text = getErrorText(err);
      return text || "Unable to access camera. Check permissions.";
    }
  }
}

export function useBarcodeScan({
  onScan,
  enabled = true,
  fps = 10,
  qrboxSize = 250,
  debounceMs = 2200,
  scannerElementId: scannerElementIdProp,
}: UseBarcodeScanOptions): UseBarcodeScanReturn {
  const reactId = useId().replace(/:/g, "");
  const scannerElementId =
    scannerElementIdProp ?? `barcode-scanner-${reactId}`;
  const scannerElementIdRef = useRef(scannerElementId);
  scannerElementIdRef.current = scannerElementId;

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastScanRef = useRef<string>("");
  const lastScanTimeRef = useRef<number>(0);
  const onScanRef = useRef(onScan);
  const startingRef = useRef(false);
  const sessionIdRef = useRef(0);
  const trackCleanupRef = useRef<(() => void) | null>(null);
  const blankCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumeOnVisibleRef = useRef(false);
  const [isScanning, setIsScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  const resetDebounce = useCallback(() => {
    lastScanRef.current = "";
    lastScanTimeRef.current = 0;
  }, []);

  const clearWatchers = useCallback(() => {
    if (blankCheckTimerRef.current) {
      clearTimeout(blankCheckTimerRef.current);
      blankCheckTimerRef.current = null;
    }
    if (trackCleanupRef.current) {
      trackCleanupRef.current();
      trackCleanupRef.current = null;
    }
  }, []);

  const stopScanning = useCallback(async () => {
    sessionIdRef.current += 1;
    startingRef.current = false;
    clearWatchers();

    const scanner = scannerRef.current;
    scannerRef.current = null;

    if (scanner) {
      try {
        if (scanner.isScanning) {
          // Guard against html5-qrcode's close() hanging when video tracks are empty
          await Promise.race([
            scanner.stop(),
            new Promise<void>((resolve) => setTimeout(resolve, 1500)),
          ]);
        }
      } catch {
        // Scanner may already be stopped
      }
      try {
        scanner.clear();
      } catch {
        // Element may already be cleared
      }
    }

    // Always release any underlying MediaStreamTracks directly
    stopElementMediaTracks(scannerElementIdRef.current);
    setIsScanning(false);
  }, [clearWatchers]);

  const startCameraSession = useCallback(
    async (isAutoResume = false) => {
      if (!enabled || startingRef.current) return;

      resumeOnVisibleRef.current = false;
      startingRef.current = true;
      setCameraError(null);

      try {
        if (
          typeof window !== "undefined" &&
          (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        ) {
          throw new Error(
            "NotSupportedError Camera requires HTTPS or localhost."
          );
        }

        // Only await stopScanning when an active scanner exists; otherwise clean up
        // synchronously so getUserMedia stays inside the user's tap/click gesture.
        if (scannerRef.current) {
          await stopScanning();
          startingRef.current = true;
        } else {
          sessionIdRef.current += 1;
          clearWatchers();
          stopElementMediaTracks(scannerElementIdRef.current);
        }

        const sessionId = ++sessionIdRef.current;
        const elementId = scannerElementIdRef.current;
        let el = document.getElementById(elementId);
        if (!el) {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve())
          );
          if (sessionIdRef.current !== sessionId) return;
          el = document.getElementById(elementId);
        }
        if (!el) {
          throw new Error("Scanner view is not ready. Try again.");
        }

        const scanner = new Html5Qrcode(elementId, {
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.QR_CODE,
          ],
          verbose: false,
        });

        scannerRef.current = scanner;

        const scanConfig = {
          fps,
          qrbox: { width: qrboxSize, height: qrboxSize },
          disableFlip: false,
        };

        const onDecodeSuccess = (decodedText: string) => {
          const now = Date.now();
          if (
            decodedText === lastScanRef.current &&
            now - lastScanTimeRef.current < debounceMs
          ) {
            return;
          }
          lastScanRef.current = decodedText;
          lastScanTimeRef.current = now;
          onScanRef.current(decodedText);
        };

        const onDecodeFailure = () => {
          // Frame-level decode failures are expected; ignore silently
        };

        try {
          await scanner.start(
            { facingMode: "environment" },
            scanConfig,
            onDecodeSuccess,
            onDecodeFailure
          );
        } catch (primaryErr) {
          if (sessionIdRef.current !== sessionId) {
            stopElementMediaTracks(elementId);
            return;
          }
          const errKind = classifyCameraError(primaryErr);
          if (errKind === "permission" || errKind === "unsupported") {
            throw primaryErr;
          }
          // Fallback: enumerate cameras and pick a rear camera by deviceId
          stopElementMediaTracks(elementId);
          const cameras = await Html5Qrcode.getCameras().catch(() => []);
          if (!cameras.length || sessionIdRef.current !== sessionId) {
            throw primaryErr;
          }
          const backCamera =
            cameras.find((cam) => /back|rear|environment/i.test(cam.label)) ??
            cameras[cameras.length - 1];
          await scanner.start(
            backCamera.id,
            scanConfig,
            onDecodeSuccess,
            onDecodeFailure
          );
        }

        // If stopScanning() or unmount happened while getUserMedia was pending, clean up immediately
        if (sessionIdRef.current !== sessionId) {
          try {
            if (scanner.isScanning) {
              await Promise.race([
                scanner.stop(),
                new Promise<void>((resolve) => setTimeout(resolve, 1000)),
              ]);
            }
            scanner.clear();
          } catch {
            // Ignore cleanup errors
          }
          stopElementMediaTracks(elementId);
          return;
        }

        // Monitor the active MediaStreamTrack for OS/browser revocation or black frames
        const videoEl = document
          .getElementById(elementId)
          ?.querySelector("video");
        const stream = videoEl?.srcObject;
        const videoTrack =
          stream instanceof MediaStream
            ? stream.getVideoTracks()[0]
            : undefined;

        if (videoTrack) {
          const handleTrackEnded = () => {
            if (sessionIdRef.current !== sessionId) return;
            void stopScanning().then(() => {
              setCameraError("Camera stream ended. Tap Retry to restart.");
            });
          };
          videoTrack.addEventListener("ended", handleTrackEnded);
          trackCleanupRef.current = () => {
            videoTrack.removeEventListener("ended", handleTrackEnded);
          };

          if (videoTrack.readyState === "ended") {
            handleTrackEnded();
            return;
          }
        }

        // Detect wedged/black camera HAL where videoWidth stays 0
        blankCheckTimerRef.current = setTimeout(() => {
          if (sessionIdRef.current !== sessionId) return;
          const currentVideo = document
            .getElementById(elementId)
            ?.querySelector("video");
          if (
            currentVideo &&
            (currentVideo.videoWidth === 0 || currentVideo.readyState === 0)
          ) {
            void stopScanning().then(() => {
              setCameraError(
                "Camera feed is blank. Close other apps using the camera and tap Retry."
              );
            });
          }
        }, 2000);

        setIsScanning(true);
      } catch (err) {
        stopElementMediaTracks(scannerElementIdRef.current);
        setCameraError(getFriendlyCameraError(err, isAutoResume));
        setIsScanning(false);
        scannerRef.current = null;
      } finally {
        startingRef.current = false;
      }
    },
    [enabled, fps, qrboxSize, debounceMs, clearWatchers, stopScanning]
  );

  const startScanning = useCallback(
    () => startCameraSession(false),
    [startCameraSession]
  );

  // Release camera when mobile browser backgrounds the tab or locks the screen,
  // and resume automatically when the user returns.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        if (scannerRef.current || startingRef.current) {
          resumeOnVisibleRef.current = true;
          void stopScanning();
        }
      } else if (
        document.visibilityState === "visible" &&
        resumeOnVisibleRef.current
      ) {
        resumeOnVisibleRef.current = false;
        if (enabled) {
          void startCameraSession(true);
        }
      }
    };

    const handlePageHide = () => {
      resumeOnVisibleRef.current = false;
      void stopScanning();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [enabled, startCameraSession, stopScanning]);

  useEffect(() => {
    return () => {
      resumeOnVisibleRef.current = false;
      void stopScanning();
    };
  }, [stopScanning]);

  return {
    isScanning,
    cameraError,
    startScanning,
    stopScanning,
    resetDebounce,
    scannerElementId,
  };
}
