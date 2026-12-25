import { paintCity } from './cityscape';

self.onmessage = ({ data: { width, height } }) => {
  const scene = new OffscreenCanvas(width, height);
  paintCity(scene);
  const bitmap = scene.transferToImageBitmap();
  self.postMessage(bitmap, { transfer: [bitmap] });
};
