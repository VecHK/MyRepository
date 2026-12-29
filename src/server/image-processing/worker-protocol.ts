import type {
  BookTextureRenderInput,
  BookTextureRenderOutput,
  ThumbnailRenderInput,
  ThumbnailRenderResult,
} from './types'

export type ImageWorkerJob =
  | { kind: 'thumbnail'; input: ThumbnailRenderInput }
  | { kind: 'book_texture'; input: BookTextureRenderInput }

export type ImageWorkerJobResult =
  | { kind: 'thumbnail'; result: ThumbnailRenderResult }
  | { kind: 'book_texture'; result: BookTextureRenderOutput }

export type ImageWorkerToParentMessage =
  | { type: 'ready'; pid: number; uvThreadPoolSize: string | null }
  | { type: 'configured'; concurrency: number }
  | { type: 'sharp-activity'; active: number }
  | { type: 'job-result'; jobId: number; ok: true; result: ImageWorkerJobResult }
  | { type: 'job-result'; jobId: number; ok: false; message: string }

export type ImageWorkerToParentReply =
  | { type: 'configured'; concurrency: number }

export type ImageWorkerFromParentMessage =
  | { type: 'configure'; concurrency: number }
  | { type: 'job'; jobId: number; job: ImageWorkerJob }
  | { type: 'shutdown' }
