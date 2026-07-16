import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { parseGIF, decompressFrames } from "gifuct-js";
import { decodeAnimated as decodeAnimatedWebp, init as initWebp } from "@jsquash/webp/decode";
import webpWasmUrl from "@jsquash/webp/codec/dec/webp_dec.wasm?url";

// @jsquash/webp's WASM module uses `new URL("webp_dec.wasm", import.meta.url)` to
// locate the .wasm file. In a Vite-bundled Tauri app this path doesn't resolve,
// causing a 404 → decodeAnimated rejects → dialog closes immediately.
// Fix: use Vite's ?url import to get the correct asset URL, then manually
// compile and init the WASM module before first use.
let webpInitPromise: Promise<void> | null = null;
function ensureWebpInitialized(): Promise<void> {
  if (!webpInitPromise) {
    webpInitPromise = fetch(webpWasmUrl)
      .then((res) => res.arrayBuffer())
      .then((buf) => WebAssembly.compile(buf))
      .then((mod) => initWebp(mod))
      .then(() => {});
  }
  return webpInitPromise;
}
import { useI18n } from "../../i18n";
import { PreviewDialogShell } from "./common/PreviewDialogShell";

/** Detect whether a source likely points to an animated image (GIF or WebP). */
function isAnimatedImageSource(src: string, filePath?: string): boolean {
  if (src.startsWith("data:image/gif") || src.startsWith("data:image/webp")) return true;
  const candidate = filePath ?? src;
  const ext = candidate.toLowerCase();
  return ext.endsWith(".gif") || ext.endsWith(".webp");
}

/** Check if a buffer starts with GIF87a or GIF89a magic bytes. */
function isGifBuffer(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer);
  return bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46; // "GIF"
}

/**
 * Canvas-based animated image player.
 *
 * **GIF**: Uses gifuct-js for full frame-by-frame decoding, bypassing the
 * webview's native `<img>` GIF decoder which may only render the first frame
 * for custom `pi-media://` protocol URLs.
 *
 * **WebP**: Uses @jsquash/webp's WASM-based `decodeAnimated()` to extract
 * all animation frames (each as ImageData + duration), then renders them
 * on a `<canvas>` via `putImageData` with `setTimeout` scheduling — same
 * pattern as GIF.
 *
 * Data acquisition is handled internally to avoid DOM element swapping
 * (which caused flicker): the canvas is mounted once and populated when
 * data arrives.
 */
function AnimatedImagePlayer({
  src,
  filePath,
  className,
  onError,
}: {
  src: string;
  filePath?: string;
  className: string;
  onError: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // onError is an unstable inline closure from the parent; keep it in a ref
  // so the main useEffect only re-runs when src/filePath actually change.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !src) return;

    const handleError = () => onErrorRef.current();

    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    // Resolve the image bytes as an ArrayBuffer.
    const canFetchDirectly = src.startsWith("data:") || src.startsWith("blob:");

    const getBuffer = (): Promise<ArrayBuffer> => {
      if (canFetchDirectly) {
        return fetch(src).then((res) => res.arrayBuffer());
      }
      if (filePath) {
        return invoke<string>("read_content_file_data_url", { input: { file_path: filePath } }).then((dataUrl) =>
          fetch(dataUrl).then((res) => res.arrayBuffer()),
        );
      }
      return Promise.reject(new Error("Cannot fetch image: no filePath for protocol URL"));
    };

    getBuffer()
      .then((buffer) => {
        if (cancelled) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          handleError();
          return;
        }

        if (isGifBuffer(buffer)) {
          // ── GIF: frame-by-frame rendering via gifuct-js ──────────────
          const gif = parseGIF(buffer);
          const frames = decompressFrames(gif, true);
          if (!frames.length) {
            handleError();
            return;
          }

          // GIF frames have disposal types and sub-rect offsets; use the
          // full GIF-specific rendering with disposal handling.
          canvas.width = gif.lsd.width;
          canvas.height = gif.lsd.height;

          const offCanvas = document.createElement("canvas");
          const offCtx = offCanvas.getContext("2d");
          if (!offCtx) {
            handleError();
            return;
          }

          let frameIndex = 0;
          let savedState: ImageData | null = null;

          const renderGifFrame = () => {
            if (cancelled) return;
            const frame = frames[frameIndex];
            if (!frame) return;

            const prevIdx = (frameIndex - 1 + frames.length) % frames.length;
            const prev = frames[prevIdx];
            if (prev) {
              if (prev.disposalType === 2) {
                ctx.clearRect(prev.dims.left, prev.dims.top, prev.dims.width, prev.dims.height);
              } else if (prev.disposalType === 3 && savedState) {
                ctx.putImageData(savedState, 0, 0);
              }
            }

            if (frame.disposalType === 3) {
              savedState = ctx.getImageData(0, 0, canvas.width, canvas.height);
            }

            offCanvas.width = frame.dims.width;
            offCanvas.height = frame.dims.height;
            const imageData = new ImageData(new Uint8ClampedArray(frame.patch), frame.dims.width, frame.dims.height);
            offCtx.putImageData(imageData, 0, 0);
            ctx.drawImage(offCanvas, frame.dims.left, frame.dims.top);

            const delay = Math.max(frame.delay || 100, 20);
            frameIndex = (frameIndex + 1) % frames.length;
            timeoutId = setTimeout(renderGifFrame, delay);
          };

          renderGifFrame();
        } else {
          // ── WebP: WASM-based animated frame decoding via @jsquash/webp ─
          ensureWebpInitialized()
            .then(() => decodeAnimatedWebp(buffer))
            .then((webpFrames) => {
              if (cancelled || !webpFrames || !webpFrames.length) {
                handleError();
                return;
              }

              // Convert WebPFrame[] to the common frame format.
              // WebPFrame = { imageData: ImageData, duration: number } (ms)
              // All WebP animated frames are full-canvas (no sub-rect offsets).
              const frames = webpFrames.map((f) => ({ imageData: f.imageData, delay: f.duration }));

              const width = frames[0].imageData.width;
              const height = frames[0].imageData.height;

              // Clear canvas before each frame (WebP disposal = background)
              let frameIndex = 0;
              canvas.width = width;
              canvas.height = height;

              const renderWebpFrame = () => {
                if (cancelled) return;
                const frame = frames[frameIndex];
                if (!frame) return;

                // WebP animated frames are full-canvas with "restore to background"
                // disposal — clear before drawing each frame.
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                ctx.putImageData(frame.imageData, 0, 0);

                const delay = Math.max(frame.delay || 100, 20);
                frameIndex = (frameIndex + 1) % frames.length;
                timeoutId = setTimeout(renderWebpFrame, delay);
              };

              renderWebpFrame();
            })
            .catch((e) => {
              if (!cancelled) {
                console.error("[AnimatedImagePlayer] WebP decode failed:", e);
                handleError();
              }
            });
        }
      })
      .catch((e) => {
        if (!cancelled) {
          console.error("[AnimatedImagePlayer] Failed:", e);
          handleError();
        }
      });

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [src, filePath]); // onError intentionally omitted — see onErrorRef above

  return <canvas ref={canvasRef} className={className} />;
}

export default function ImagePreviewDialog({
  isOpen,
  onOpenChange,
  imageSrc,
  filePath,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  imageSrc: string;
  /**
   * Filesystem path of the image file. When provided and the file is a GIF
   * or WebP, the AnimatedImagePlayer uses it to fetch a data URL via
   * `read_content_file_data_url` — needed because CSP `connect-src 'self'`
   * blocks direct `fetch()` of `pi-media://` URLs.
   */
  filePath?: string;
}) {
  const { t } = useI18n();

  if (!imageSrc) return null;

  const useCanvasPlayer = isAnimatedImageSource(imageSrc, filePath);

  return (
    <PreviewDialogShell isOpen={isOpen} onOpenChange={onOpenChange}>
      {useCanvasPlayer ?
        <AnimatedImagePlayer
          src={imageSrc}
          filePath={filePath}
          className="max-h-[90vh] xl:max-w-[1280px] object-contain rounded-2xl overflow-hidden perfect-flat"
          onError={() => onOpenChange(false)}
        />
      : <img
          key={imageSrc}
          src={imageSrc}
          alt={t("previewDialog.imageLabel")}
          className="max-h-[90vh] xl:max-w-[1280px] object-contain rounded-2xl overflow-hidden perfect-flat"
          onError={() => onOpenChange(false)}
        />
      }
    </PreviewDialogShell>
  );
}
