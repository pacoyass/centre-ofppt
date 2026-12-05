import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

/**
 * Resolves a media URL, prepending the backend base URL if it's a relative path.
 * Handles absolute URLs, data URIs, and blobs by returning them as-is.
 */
export function getMediaUrl(url) {
  if (!url) return "";
  if (
    url.startsWith("http") ||
    url.startsWith("data:") ||
    url.startsWith("blob:")
  ) {
    return url;
  }

  // Derive the base URL from the API URL (e.g., http://localhost:5000/api -> http://localhost:5000)
  const baseUrl =
    process.env.NEXT_PUBLIC_API_URL?.replace("/api", "") ||
    "http://localhost:5000";
  const normalizedUrl = url.startsWith("/") ? url : `/${url}`;

  return `${baseUrl}${normalizedUrl}`;
}
