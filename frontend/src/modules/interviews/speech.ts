import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Voice support that stays entirely in the browser: dictation uses the Web Speech API to turn speech into
 * text (the student reviews and edits it before sending), and read-aloud uses speech synthesis. No audio is
 * recorded or uploaded by this app; the server only ever receives the final text.
 * Note: some browsers (e.g. Chrome) send dictation audio to their own speech service; the UI says so.
 */
interface RecognitionResult { isFinal: boolean; 0: { transcript: string } }
interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type RecognitionCtor = new () => Recognition;
const getCtor = (): RecognitionCtor | null => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const speechSupport = () => ({ dictation: typeof window !== 'undefined' && getCtor() !== null, readAloud: typeof window !== 'undefined' && 'speechSynthesis' in window });

export function useDictation(onFinalText: (t: string) => void, onError: (msg: string) => void) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const rec = useRef<Recognition | null>(null);
  const cb = useRef(onFinalText);
  cb.current = onFinalText;
  const err = useRef(onError);
  err.current = onError;

  const stop = useCallback(() => { rec.current?.stop(); }, []);
  const start = useCallback(() => {
    const C = getCtor();
    if (!C || rec.current) return;
    const r = new C();
    r.lang = navigator.language || 'en-IN';
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) cb.current(res[0].transcript.trim());
        else live += res[0].transcript;
      }
      setInterim(live);
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') err.current('Microphone access was blocked. Allow it in the browser address bar, or type your answer instead.');
      else if (e.error !== 'no-speech' && e.error !== 'aborted') err.current(`Voice input stopped (${e.error}). You can keep typing.`);
    };
    r.onend = () => { rec.current = null; setListening(false); setInterim(''); };
    rec.current = r;
    setListening(true);
    r.start();
  }, []);
  useEffect(() => () => rec.current?.abort(), []);
  return { listening, interim, start, stop };
}

export function useReadAloud() {
  const [on, setOn] = useState(false);
  const speak = useCallback((text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = navigator.language || 'en-IN';
    window.speechSynthesis.speak(u);
  }, []);
  const stop = useCallback(() => { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); }, []);
  useEffect(() => () => stop(), [stop]);
  return { on, setOn, speak, stop };
}
