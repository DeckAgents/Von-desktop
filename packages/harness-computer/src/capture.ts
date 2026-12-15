/** One raster capture returned by either viewport, as base64 without a data-URL prefix. */
export interface Capture {
  readonly data: string
  readonly mimeType: string
  readonly width: number
  readonly height: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

export interface ScreenshotOptions {
  /** JPEG quality on ffmpeg's 2-31 scale, where smaller is better. */
  readonly quality?: number
  readonly maxWidth?: number
  readonly maxHeight?: number
}
