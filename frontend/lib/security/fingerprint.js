/**
 * Generates a robust browser fingerprint without external libraries.
 * Uses Canvas rendering, Audio context (if available), and device metadata.
 */
export async function getRobustFingerprint() {
  try {
    const components = {
      userAgent: navigator.userAgent,
      language: navigator.language,
      languages: navigator.languages?.join(","),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      screen: `${window.screen.width}x${window.screen.height}x${window.screen.colorDepth}`,
      pixelRatio: window.devicePixelRatio,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: navigator.deviceMemory || "unknown",
      canvas: getCanvasFingerprint(),
    };

    const fingerprintString = JSON.stringify(components);
    return await hashString(fingerprintString);
  } catch (_e) {
    // Fallback to basic fingerprint if anything fails
    return navigator.userAgent + screen.width + screen.height;
  }
}

/**
 * Canvas fingerprinting: Different GPUs/Drivers render text/shapes slightly differently.
 */
function getCanvasFingerprint() {
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return "no-canvas";

    canvas.width = 200;
    canvas.height = 50;

    // Drawing unique pattern
    ctx.textBaseline = "top";
    ctx.font = "14px 'Arial'";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#f60";
    ctx.fillRect(125, 1, 62, 20);
    ctx.fillStyle = "#069";
    ctx.fillText("SmartBan Platform 1.0", 2, 15);
    ctx.fillStyle = "rgba(102, 204, 0, 0.7)";
    ctx.fillText("SmartBan Platform 1.0", 4, 17);

    return canvas.toDataURL();
  } catch (_e) {
    return "canvas-error";
  }
}

/**
 * SHA-256 Hashing using browser's native SubtleCrypto
 */
async function hashString(str) {
  const msgUint8 = new TextEncoder().encode(str);
  const hashBuffer = await crypto.subtle.digest("SHA-256", msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashHex = hashArray
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return hashHex;
}
