import { encodeWebp } from './webpEncoder'

/**
 * This window's whole job: screenshots in, WebP out (see src/main/encoderWindow.ts).
 * It holds no microphone and plays no sound, so the byte swap can take as long as it takes.
 */
window.wiserVoice.onEncodeImage(encodeWebp)
