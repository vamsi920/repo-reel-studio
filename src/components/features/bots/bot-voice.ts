import React from "react";
import type { BotVoice } from "#/lib/bots/model";

/** The browser's speech engine, or null where there is none (jsdom, old browsers). */
function engine(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  return "speechSynthesis" in window ? window.speechSynthesis : null;
}

export function voicesSupported(): boolean {
  return engine() !== null && typeof SpeechSynthesisUtterance !== "undefined";
}

/** The installed voices; they load late in most browsers. */
export function useSpeechVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = React.useState<SpeechSynthesisVoice[]>(
    () => engine()?.getVoices() ?? [],
  );
  React.useEffect(() => {
    const synth = engine();
    if (!synth) return undefined;
    const load = () => setVoices(synth.getVoices());
    load();
    synth.addEventListener?.("voiceschanged", load);
    return () => synth.removeEventListener?.("voiceschanged", load);
  }, []);
  return voices;
}

/**
 * Says one line with the bot's voice. The newest line wins: anything still
 * being spoken is cut. Returns false when the browser cannot speak.
 */
export function speakAs(
  voice: BotVoice,
  text: string,
  onState?: (speaking: boolean) => void,
): boolean {
  const synth = engine();
  const line = text.trim();
  if (!synth || !voicesSupported() || !line) return false;
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(line.slice(0, 400));
  const chosen = synth.getVoices().find((v) => v.voiceURI === voice.voiceUri);
  if (chosen) utterance.voice = chosen;
  utterance.rate = voice.rate;
  utterance.pitch = voice.pitch;
  utterance.onstart = () => onState?.(true);
  utterance.onend = () => onState?.(false);
  utterance.onerror = () => onState?.(false);
  synth.speak(utterance);
  return true;
}

export function stopSpeaking() {
  engine()?.cancel();
}

/**
 * Speaks each new line the bot says while its voice is on. A line already on
 * screen when the page opens is not repeated. Returns whether it is talking.
 */
export function useBotSpeech(voice: BotVoice, saying: string): boolean {
  const [speaking, setSpeaking] = React.useState(false);
  const lastRef = React.useRef(saying);
  React.useEffect(() => {
    if (saying === lastRef.current) return;
    lastRef.current = saying;
    if (!voice.enabled || !saying) return;
    speakAs(voice, saying, setSpeaking);
  }, [saying, voice]);
  React.useEffect(() => () => stopSpeaking(), []);
  return speaking;
}
