let fast: boolean | undefined;

/** The names of drivers that draw on the processor: Chrome, Linux and Windows without a graphics chip. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

/**
 * False when this browser would draw 3D in software, or not at all. One frame of the city can then take
 * seconds, and the page cannot be clicked in the meantime. Chrome does not always report its own software
 * driver as slow, so the name of the driver counts too.
 */
export function fastGraphics(): boolean {
  if (fast === undefined) {
    const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    fast = gl !== null && !(info && SOFTWARE.test(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))));
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return fast;
}
