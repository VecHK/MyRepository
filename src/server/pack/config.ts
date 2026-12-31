export type BlobPackConfig = {
  /** Purposes whose new, non-duplicate blobs may be written into Pack files. */
  purposes: readonly string[]
}

export const EMPTY_BLOB_PACK_CONFIG: BlobPackConfig = Object.freeze({ purposes: Object.freeze([]) })
