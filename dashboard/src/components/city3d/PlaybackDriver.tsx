import React from 'react';
import { useFrame } from '@react-three/fiber';
import { usePlaybackClock } from '../../sim/playbackClock';

/**
 * Advances the client-side visual playback clock once per rendered frame.
 * Reads via getState() so it never triggers React re-renders, and never
 * touches the backend simulation clock.
 */
export const PlaybackDriver: React.FC = () => {
  useFrame((_, delta) => {
    usePlaybackClock.getState().tick(delta);
  });
  return null;
};
