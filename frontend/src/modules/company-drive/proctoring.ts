/**
 * Camera and whole-screen capture for STANDARD tests, and the face count check.
 *
 * Everything runs in the student's browser. MediaPipe only counts faces in the camera picture: it does
 * not identify anyone, and no video leaves the device. What is sent is a small photo at intervals.
 */
import type { FaceDetector } from '@mediapipe/tasks-vision';

export interface Streams {
  camera: MediaStream;
  screen: MediaStream;
}
export type CaptureKind = 'CAMERA' | 'SCREEN';

export const openCamera = () => navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });

/** Only a whole screen will do. Browsers that can't say what was shared are turned away. */
export async function openScreen() {
  if (!navigator.mediaDevices.getDisplayMedia) throw new Error('This browser can’t share the screen. Use Chrome or Edge on a computer.');
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'monitor' }, audio: false, monitorTypeSurfaces: 'include' } as DisplayMediaStreamOptions);
  if (stream.getVideoTracks()[0]?.getSettings().displaySurface !== 'monitor') {
    stopStream(stream);
    throw new Error('Choose “Entire screen”, not a window or a tab. Use Chrome or Edge on a computer.');
  }
  return stream;
}

export const stopStream = (s?: MediaStream | null) => s?.getTracks().forEach((t) => t.stop());
export const isLive = (s: MediaStream) => s.getVideoTracks()[0]?.readyState === 'live';

export function videoFor(stream: MediaStream) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.srcObject = stream;
  void v.play().catch(() => undefined);
  return v;
}

/** A small JPEG, kept under the server's size limit. Null until the video has a picture. */
export async function snapshot(video: HTMLVideoElement, maxWidth: number): Promise<File | null> {
  if (!video.videoWidth) return null;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.6, 0.4, 0.25]) {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality));
    if (blob && blob.size <= 300 * 1024) return new File([blob], 'photo.jpg', { type: 'image/jpeg' });
  }
  return null;
}

/** Loaded only for STANDARD tests. Every file comes from this site, not from a third party. */
export async function loadFaceDetector(): Promise<FaceDetector> {
  const [{ FaceDetector }, loader, binary] = await Promise.all([
    import('@mediapipe/tasks-vision'),
    import('@mediapipe/tasks-vision/vision_wasm_internal.js?url'),
    import('@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'),
  ]);
  return FaceDetector.createFromOptions(
    { wasmLoaderPath: loader.default, wasmBinaryPath: binary.default },
    { baseOptions: { modelAssetPath: '/models/blaze_face_short_range.tflite' }, runningMode: 'VIDEO' },
  );
}
