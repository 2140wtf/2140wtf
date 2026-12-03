import { AUDIO_EXTS, IMAGE_EXTS, VIDEO_EXTS } from '@/lib/mediaUrls';

/** Audio file extensions used to detect audio URLs. */
const AUDIO_EXTENSIONS = new RegExp(`\\.(${AUDIO_EXTS})(\\?.*)?$`, 'i');

/** Image file extensions used to detect image URLs. */
const IMAGE_EXTENSIONS = new RegExp(`\\.(${IMAGE_EXTS})(\\?.*)?$`, 'i');

/** Video file extensions used to detect video URLs. */
const VIDEO_EXTENSIONS = new RegExp(`\\.(${VIDEO_EXTS})(\\?.*)?$`, 'i');

/** Check whether a URL points to an audio file by extension. */
export function isAudioUrl(url: string): boolean {
  if (!url.startsWith('http://') && !url.startsWith('https://')) return false;
  return AUDIO_EXTENSIONS.test(url);
}

/** Check whether a URL points to an image file by extension. */
export function isImageUrl(url: string): boolean {
  if (!url.startsWith('http://') && !url.startsWith('https://')) return false;
  return IMAGE_EXTENSIONS.test(url);
}

/** Check whether a URL points to a video file by extension. */
export function isVideoUrl(url: string): boolean {
  if (!url.startsWith('http://') && !url.startsWith('https://')) return false;
  return VIDEO_EXTENSIONS.test(url);
}
