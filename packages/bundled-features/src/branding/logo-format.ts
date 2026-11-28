import { LOGO_ACCEPTED_MIME, type LogoMimeType } from "./constants.ts";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47] as const;
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;
const RIFF = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP = [0x57, 0x45, 0x42, 0x50] as const;

function startsWithAt(bytes: Uint8Array, offset: number, signature: readonly number[]): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

export function isLogoMimeType(value: string): value is LogoMimeType {
  return LOGO_ACCEPTED_MIME.some((mime) => mime === value);
}

// The type is decided from the bytes, never from a stored or declared content type.
export function sniffLogoMimeType(bytes: Uint8Array): LogoMimeType | null {
  if (startsWithAt(bytes, 0, PNG_SIGNATURE)) return "image/png";
  if (startsWithAt(bytes, 0, JPEG_SIGNATURE)) return "image/jpeg";
  if (startsWithAt(bytes, 0, RIFF) && startsWithAt(bytes, 8, WEBP)) return "image/webp";
  return null;
}
