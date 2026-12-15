/** Runs the STANDARD safeguards while a test is open: photos, face count, and noticing a stopped camera or share. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, files } from '@/lib/api';
import { isLive, loadFaceDetector, openCamera, openScreen, snapshot, videoFor, type CaptureKind, type Streams } from './proctoring';

const PHOTO_EVERY_MS = 30_000;
const FACE_EVERY_MS = 4_000;
const SAME_FLAG_GAP_MS = 30_000;

/** The page that opened the streams owns them and switches them off; `keep` tells it about replacements. */
export function useProctoring(active: boolean, initial: Streams | null, base: string, sessionKey: string, keep: (s: MediaStream) => void) {
  const streams = useRef<Streams | null>(initial);
  const videos = useRef<{ CAMERA?: HTMLVideoElement; SCREEN?: HTMLVideoElement }>({});
  const lastFlag = useRef(new Map<string, number>());
  const [stopped, setStopped] = useState<CaptureKind[]>([]);
  const [warning, setWarning] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const note = useCallback((kind: string) => {
    if (Date.now() - (lastFlag.current.get(kind) ?? 0) < SAME_FLAG_GAP_MS) return;
    lastFlag.current.set(kind, Date.now());
    api.post(`${base}/event`, { sessionKey, kind }).catch(() => undefined);
  }, [base, sessionKey]);

  const send = useCallback(async (kind: CaptureKind) => {
    const video = videos.current[kind];
    if (!video || !streams.current || !isLive(kind === 'CAMERA' ? streams.current.camera : streams.current.screen)) return;
    const photo = await snapshot(video, kind === 'CAMERA' ? 480 : 1280);
    // A lost photo shows up to the reviewer as a gap; it must not interrupt the test.
    if (photo) await files.upload(`${base}/capture/${kind}`, photo, 'POST', { 'X-Test-Session': sessionKey }).catch(() => undefined);
  }, [base, sessionKey]);

  // Attach to the current streams and watch for them ending.
  useEffect(() => {
    if (!active || !streams.current) return;
    const current = streams.current;
    videos.current = { CAMERA: videoFor(current.camera), SCREEN: videoFor(current.screen) };
    const watch = (kind: CaptureKind, stream: MediaStream) => {
      const ended = () => { setStopped((s) => (s.includes(kind) ? s : [...s, kind])); note(`${kind}_STOPPED`); };
      const track = stream.getVideoTracks()[0];
      track?.addEventListener('ended', ended);
      return () => track?.removeEventListener('ended', ended);
    };
    const undo = [watch('CAMERA', current.camera), watch('SCREEN', current.screen)];
    return () => undo.forEach((u) => u());
  }, [active, note, version]);

  useEffect(() => {
    if (!active) return;
    if ((window.screen as Screen & { isExtended?: boolean }).isExtended) note('SECOND_SCREEN');
    const both = () => {
      for (const kind of ['CAMERA', 'SCREEN'] as const) {
        const stream = streams.current?.[kind === 'CAMERA' ? 'camera' : 'screen'];
        // A track switched off by a script raises no event, so look for it too.
        if (stream && !isLive(stream)) { setStopped((s) => (s.includes(kind) ? s : [...s, kind])); note(`${kind}_STOPPED`); }
        else void send(kind);
      }
    };
    const first = window.setTimeout(both, 2000);
    const timer = window.setInterval(both, PHOTO_EVERY_MS);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [active, note, send]);

  useEffect(() => {
    if (!active) return;
    let over = false;
    let timer: number | undefined;
    let close: (() => void) | undefined;
    loadFaceDetector().then((detector) => {
      if (over) return detector.close();
      close = () => detector.close();
      // Two readings in a row, so a glance away or a blink is not reported.
      let previous = 1;
      timer = window.setInterval(() => {
        const video = videos.current.CAMERA;
        if (!video?.videoWidth || !streams.current || !isLive(streams.current.camera)) return;
        const faces = detector.detectForVideo(video, performance.now()).detections.length;
        const kind = faces === 0 && previous === 0 ? 'NO_FACE' : faces > 1 && previous > 1 ? 'MANY_FACES' : null;
        previous = faces;
        setWarning(kind === 'NO_FACE' ? 'Your face isn’t visible. Sit facing the camera.' : kind === 'MANY_FACES' ? 'More than one face is visible.' : null);
        if (kind) { note(kind); void send('CAMERA'); }
      }, FACE_EVERY_MS);
    }).catch((e) => {
      console.warn('Face check could not start', e);
      note('FACE_CHECK_UNAVAILABLE');
    });
    return () => { over = true; window.clearInterval(timer); close?.(); };
  }, [active, note, send]);

  const restart = useCallback(async (kind: CaptureKind) => {
    const stream = await (kind === 'CAMERA' ? openCamera() : openScreen());
    keep(stream);
    streams.current = { ...streams.current!, [kind === 'CAMERA' ? 'camera' : 'screen']: stream };
    setStopped((s) => s.filter((k) => k !== kind));
    setVersion((v) => v + 1);
  }, [keep]);

  return { stopped, warning, restart, camera: active ? streams.current?.camera ?? null : null };
}
