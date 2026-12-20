import { Component, type ReactNode } from 'react';
import { Bloom, EffectComposer, N8AO, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';

class PostProcessingErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render(): ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

export function PostProcessing() {
  return (
    <PostProcessingErrorBoundary>
      <EffectComposer multisampling={0}>
        <N8AO
          aoSamples={8}
          denoiseSamples={4}
          aoRadius={1.2}
          intensity={1.8}
          distanceFalloff={0.8}
        />
        <Bloom
          mipmapBlur
          luminanceThreshold={1.28}
          luminanceSmoothing={0.2}
          intensity={0.24}
        />
        <Vignette eskil={false} offset={0.3} darkness={0.34} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
    </PostProcessingErrorBoundary>
  );
}
