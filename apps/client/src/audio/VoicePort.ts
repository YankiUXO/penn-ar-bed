export interface VoiceSpeakOptions {
  voiceId?: string;
  lang?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
}

export interface VoicePort {
  speak(text: string, options?: VoiceSpeakOptions): Promise<void>;
  stop(): void;
  isSupported(): boolean;
}

export class NoopVoicePort implements VoicePort {
  async speak(_text: string, _options?: VoiceSpeakOptions): Promise<void> {
    return Promise.resolve();
  }

  stop(): void {
    // No-op in Vertical Slice default voice adapter
  }

  isSupported(): boolean {
    return false;
  }
}

export type VoicePortKind = 'noop' | 'web_speech';

export function createVoicePort(kind: VoicePortKind = 'noop'): VoicePort {
  if (kind === 'web_speech' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const synth = window.speechSynthesis;
    return {
      async speak(text: string, options?: VoiceSpeakOptions): Promise<void> {
        if (!text.trim()) return;
        await new Promise<void>((resolve) => {
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = options?.lang ?? 'fr-FR';
          if (typeof options?.rate === 'number') utterance.rate = options.rate;
          if (typeof options?.pitch === 'number') utterance.pitch = options.pitch;
          if (typeof options?.volume === 'number') utterance.volume = options.volume;
          utterance.onend = () => resolve();
          utterance.onerror = () => resolve();
          synth.speak(utterance);
        });
      },
      stop(): void {
        synth.cancel();
      },
      isSupported(): boolean {
        return true;
      }
    };
  }

  return new NoopVoicePort();
}
