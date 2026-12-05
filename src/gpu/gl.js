/** Small WebGL2 helpers shared by the particle renderer and the atlas. */

export const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export function createContext(canvas, attrs = {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    premultipliedAlpha: false, powerPreference: 'high-performance', ...attrs
  });
  if (!gl) throw Object.assign(new Error('WebGL2 is not available'), { code: 'no-webgl2' });
  if (!gl.getExtension('EXT_color_buffer_float')) {
    throw Object.assign(new Error('Floating-point render targets are not available'), { code: 'no-float' });
  }
  return gl;
}

/**
 * Starts compiling and linking a program without waiting for the driver. With
 * KHR_parallel_shader_compile the work happens off the main thread and
 * programReady() can be polled; finishProgram() then checks it and reads uniforms.
 */
export function startProgram(gl, vsSource, fsSource) {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vs, vsSource);
  gl.compileShader(vs);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(fs, fsSource);
  gl.compileShader(fs);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  return { program, vs, fs };
}

export function programReady(gl, pending) {
  const ext = gl.getExtension('KHR_parallel_shader_compile');
  return !ext || gl.getProgramParameter(pending.program, ext.COMPLETION_STATUS_KHR);
}

/** Returns { program, u } where u maps uniform names to locations. Throws if it did not link. */
export function finishProgram(gl, { program, vs, fs }) {
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    let log = '';
    for (const sh of [fs, vs]) if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) log = log || gl.getShaderInfoLog(sh);
    log = log || gl.getProgramInfoLog(program);
    gl.deleteShader(vs); gl.deleteShader(fs); gl.deleteProgram(program);
    throw Object.assign(new Error(`Shader failed to compile: ${log}`), { code: 'shader' });
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  const u = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const name = gl.getActiveUniform(program, i).name.replace(/\[0\]$/, '');
    u[name] = gl.getUniformLocation(program, name);
  }
  return { program, u };
}

/** Links a program, waiting for the driver. */
export function createProgram(gl, vsSource, fsSource) {
  return finishProgram(gl, startProgram(gl, vsSource, fsSource));
}

/**
 * Compiled programs by source, so returning to a system costs nothing and the
 * next one can be compiled ahead of time. Entries in use are never evicted.
 */
export class ProgramCache {
  constructor(gl, max = 72) {
    this.gl = gl;
    this.max = max;
    this.map = new Map();
    gl.getExtension('KHR_parallel_shader_compile');
  }

  request(vs, fs) {
    const key = vs + '\u0000' + fs;
    let e = this.map.get(key);
    if (e) this.map.delete(key);
    else e = { pending: startProgram(this.gl, vs, fs), prog: null, error: null, uses: 0 };
    this.map.set(key, e);
    if (this.map.size > this.max) {
      for (const [k, old] of this.map) {
        if (this.map.size <= this.max) break;
        if (old.uses > 0 || old === e) continue;
        if (old.prog) this.gl.deleteProgram(old.prog.program);
        else if (old.pending) { const p = old.pending; this.gl.deleteShader(p.vs); this.gl.deleteShader(p.fs); this.gl.deleteProgram(p.program); }
        this.map.delete(k);
      }
    }
    return e;
  }

  ready(e) {
    return !!(e.prog || e.error || programReady(this.gl, e.pending));
  }

  /** The linked program; throws the compile error if there was one. */
  get(e) {
    if (!e.prog && !e.error) {
      try { e.prog = finishProgram(this.gl, e.pending); } catch (err) { e.error = err; }
      e.pending = null;
    }
    if (e.error) throw e.error;
    return e.prog;
  }
}

export function createTexture(gl, w, h, internalFormat, format, type, filter = gl.NEAREST, data = null) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

export function createFramebuffer(gl, textures) {
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  textures.forEach((tex, i) => {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0);
  });
  gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    throw Object.assign(new Error('Framebuffer is incomplete'), { code: 'no-float' });
  }
  return fbo;
}

export function bindTexture(gl, unit, tex, location) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(location, unit);
}

export const HASH_GLSL = `
float hash13(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
vec4 rand4(vec2 c, float seed) {
  return vec4(hash13(vec3(c, seed)), hash13(vec3(c, seed + 1.7)),
              hash13(vec3(c, seed + 3.1)), hash13(vec3(c, seed + 5.3)));
}`;
