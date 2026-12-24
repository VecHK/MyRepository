import { curlPoint } from './page-curl'
import type { PageSlotRect, PageTurnPlan } from './page-turn-layout'
import {
  getInkPalette, getPageBackgroundPalette, shouldApplyReaderColor,
  type InkColorTheme, type PageBackgroundTheme,
} from './reader-color'
import type { ReaderViewport } from './reader-layout'

const SEGMENTS = 64
const VERTICES = (SEGMENTS + 1) * 2
const FLOATS_PER_VERTEX = 6
const MAX_TEXTURE_PIXELS = 4_194_304
const MAX_FRAME_PIXELS = 8_294_400

export type CurlPage = {
  slot: PageSlotRect
  image: HTMLImageElement
  mono: boolean
  back: boolean
}

const vertexSource = `#version 300 es
layout(location = 0) in vec3 position;
layout(location = 1) in vec2 uv;
layout(location = 2) in float angle;
out vec2 paperUV;
out float tangentAngle;
void main() {
  // Perspective divide, with positive height pointing towards the reader.
  gl_Position = vec4(position.xy, -position.z, 1.0 - position.z);
  paperUV = uv;
  tangentAngle = angle;
}`

const fragmentSource = `#version 300 es
precision highp float;
uniform sampler2D page;
uniform vec4 slot;
uniform bool recolor;
uniform vec3 ink;
uniform vec3 paper;
uniform float lift;
in vec2 paperUV;
in float tangentAngle;
out vec4 color;
void main() {
  vec2 faceUV = vec2(gl_FrontFacing ? paperUV.x : 1.0 - paperUV.x, paperUV.y);
  vec2 uv = (faceUV - slot.xy) / slot.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) discard;
  vec4 pixel = texture(page, uv);
  if (recolor) {
    float gray = dot(pixel.rgb, vec3(0.213, 0.715, 0.072));
    pixel.rgb = mix(ink, paper, gray);
  }
  float facing = abs(cos(tangentAngle));
  float diffuse = 0.68 + 0.32 * facing;
  float sheen = 0.11 * lift * pow(max(0.0, cos(tangentAngle - 0.62)), 18.0);
  color = vec4(pixel.rgb * diffuse + sheen, pixel.a);
}`

function linkProgram(gl: WebGL2RenderingContext) {
  const program = gl.createProgram()
  if (!program) throw new Error('WebGL program unavailable')
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]] as const) {
      const shader = gl.createShader(type)
      if (!shader) throw new Error('WebGL shader unavailable')
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'Page curl shader link failed')
    }
    return program
  } catch (error) {
    gl.deleteProgram(program)
    throw error
  }
}

export class PageCurlRenderer {
  private readonly program: WebGLProgram
  private readonly buffer: WebGLBuffer
  private readonly vertices = new Float32Array(VERTICES * FLOATS_PER_VERTEX)
  private readonly textures = new Map<HTMLImageElement, WebGLTexture>()
  private readonly maxSize: number
  private readonly uniforms: Record<string, WebGLUniformLocation | null> = {}

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.program = linkProgram(gl)
    const buffer = gl.createBuffer()
    if (!buffer) {
      gl.deleteProgram(this.program)
      throw new Error('Page curl buffer unavailable')
    }
    this.buffer = buffer
    this.maxSize = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE))
    gl.useProgram(this.program)
    for (const name of ['slot', 'recolor', 'ink', 'paper', 'lift']) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.vertices.byteLength, gl.DYNAMIC_DRAW)
    for (const [index, size, offset] of [[0, 3, 0], [1, 2, 3], [2, 1, 5]]) {
      gl.enableVertexAttribArray(index)
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, FLOATS_PER_VERTEX * 4, offset * 4)
    }
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.CULL_FACE)
  }

  // Warm the current and adjacent pages, keeping only this small working set.
  retain(images: Set<HTMLImageElement>) {
    for (const [image, texture] of this.textures) {
      if (!images.has(image)) {
        this.gl.deleteTexture(texture)
        this.textures.delete(image)
      }
    }
  }

  upload(image: HTMLImageElement) {
    const cached = this.textures.get(image)
    if (cached) return cached
    const gl = this.gl
    const width = image.naturalWidth
    const height = image.naturalHeight
    const scale = Math.min(1, this.maxSize / Math.max(width, height), Math.sqrt(MAX_TEXTURE_PIXELS / (width * height)))
    let source: HTMLImageElement | HTMLCanvasElement = image
    if (scale < 1) {
      const resized = document.createElement('canvas')
      resized.width = Math.max(1, Math.round(width * scale))
      resized.height = Math.max(1, Math.round(height * scale))
      const context = resized.getContext('2d')
      if (!context) throw new Error('Page resize unavailable')
      context.drawImage(image, 0, 0, resized.width, resized.height)
      source = resized
    }
    const texture = gl.createTexture()
    if (!texture) throw new Error('Page texture unavailable')
    try {
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
      gl.generateMipmap(gl.TEXTURE_2D)
      if (gl.getError() !== gl.NO_ERROR) throw new Error('Page texture upload failed')
      this.textures.set(image, texture)
      return texture
    } catch (error) {
      gl.deleteTexture(texture)
      throw error
    }
  }

  prepare(
    plan: Exclude<PageTurnPlan, { kind: 'none' }>,
    viewport: ReaderViewport,
    pages: CurlPage[],
    background: PageBackgroundTheme,
    ink: InkColorTheme,
  ) {
    const { gl, uniforms, vertices } = this
    const { width, height } = viewport
    const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_FRAME_PIXELS / (width * height)), this.maxSize / Math.max(width, height))
    const pixelWidth = Math.round(width * ratio)
    const pixelHeight = Math.round(height * ratio)
    if (gl.canvas.width !== pixelWidth || gl.canvas.height !== pixelHeight) {
      gl.canvas.width = pixelWidth
      gl.canvas.height = pixelHeight
    }
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.uniform3f(uniforms.paper, ...getPageBackgroundPalette(background).paper_rgb)
    gl.uniform3f(uniforms.ink, ...getInkPalette(ink).rgb)
    const leaf = plan.leaf_rect
    const centered = plan.animation.origin === 'center'
    const sign = plan.animation.angle < 0 ? 1 : -1
    const pivot = centered ? width / 2 : leaf.left + (sign < 0 ? leaf.width : 0)
    const focal = 3.8 * Math.max(width, height)
    gl.frontFace(sign > 0 ? gl.CCW : gl.CW)
    const faces = pages.map(({ image, slot, mono, back }) => ({
      back,
      texture: this.upload(image),
      recolor: mono && shouldApplyReaderColor(background, ink),
      rect: centered ? [
        (slot.left - leaf.left) / leaf.width, (slot.top - leaf.top) / leaf.height,
        slot.width / leaf.width, slot.height / leaf.height,
      ] : [0, 0, 1, 1],
    }))

    return (progress: number) => {
      let offset = 0
      for (let i = 0; i <= SEGMENTS; i++) {
        const u = i / SEGMENTS
        const point = curlPoint(u, progress, centered)
        for (let v = 0; v <= 1; v++) {
          vertices[offset++] = 2 * (pivot + sign * point.x * leaf.width) / width - 1
          vertices[offset++] = 1 - 2 * (leaf.top + v * leaf.height) / height
          vertices[offset++] = point.z * leaf.width / focal
          vertices[offset++] = sign > 0 ? u : 1 - u
          vertices[offset++] = v
          vertices[offset++] = point.angle
        }
      }
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices)
      gl.uniform1f(uniforms.lift, Math.sin(Math.PI * progress))
      for (const face of faces) {
        gl.cullFace(face.back ? gl.FRONT : gl.BACK)
        gl.bindTexture(gl.TEXTURE_2D, face.texture)
        gl.uniform4fv(uniforms.slot, face.rect)
        gl.uniform1i(uniforms.recolor, Number(face.recolor))
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, VERTICES)
      }
    }
  }

  dispose() {
    this.retain(new Set())
    this.gl.deleteBuffer(this.buffer)
    this.gl.deleteProgram(this.program)
  }
}
