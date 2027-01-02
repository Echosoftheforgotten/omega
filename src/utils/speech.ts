export function stripMarkdownForSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\$\$[\s\S]*?\$\$/g, ' Equation omitted. ')
    .replace(/\$([^$]+)\$/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>`|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function isSpeechSynthesisSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export interface RecognitionHandle {
  stop: () => void;
}

interface MinimalSpeechEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface MinimalRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: MinimalSpeechEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function startVoiceDictation(handlers: {
  onTranscript: (finalChunk: string, interim: string) => void;
  onError?: (message: string) => void;
  onEnd?: () => void;
}): RecognitionHandle | null {
  if (!isSpeechRecognitionSupported()) return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => MinimalRecognition;
    webkitSpeechRecognition?: new () => MinimalRecognition;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = navigator.language || 'en-US';
  rec.continuous = true;
  rec.interimResults = true;

  rec.onresult = (event) => {
    let finalText = '';
    let interimText = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const chunk = res[0]?.transcript || '';
      if (res.isFinal) {
        finalText += chunk;
      } else {
        interimText += chunk;
      }
    }
    handlers.onTranscript(finalText, interimText);
  };

  rec.onerror = (ev) => {
    if (ev.error === 'no-speech' || ev.error === 'aborted') return;
    if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
      handlers.onError?.('Microphone permission was blocked. Allow microphone access in your browser to dictate.');
    } else {
      handlers.onError?.(`Voice input stopped (${ev.error || 'unavailable'}).`);
    }
  };

  rec.onend = () => {
    handlers.onEnd?.();
  };

  try {
    rec.start();
    return {
      stop: () => {
        try {
          rec.stop();
        } catch {
          // Ignore stop errors after recognition already ended
        }
      },
    };
  } catch {
    handlers.onError?.('Unable to start voice dictation in this browser.');
    return null;
  }
}

export function speakText(
  rawText: string,
  onEnd?: () => void
): boolean {
  if (!isSpeechSynthesisSupported()) return false;
  const cleaned = stripMarkdownForSpeech(rawText);
  if (!cleaned) return false;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(cleaned.slice(0, 6000));
    utter.rate = 1.02;
    utter.onend = () => onEnd?.();
    utter.onerror = () => onEnd?.();
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    onEnd?.();
    return false;
  }
}

export function stopSpeaking() {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore cancel errors
  }
}
