/**
 * The one human-readable message for a failed request.
 *
 * The console, the dashboard panels, and the admin feedback component all render
 * the same kind of failure, so they must not each classify it. The shape is kept
 * stable because the admin panels already render this text.
 */

const NETWORK_ERROR_PATTERN =
  /failed to fetch|networkerror|load failed|network request failed|fetch failed|the operation was aborted/i;

/** Maps any thrown value to the message its surface renders. */
export function errorMessage(error: unknown): string {
  if (
    error instanceof TypeError ||
    (error instanceof Error && NETWORK_ERROR_PATTERN.test(error.message))
  ) {
    return "Gagal menghubungi API Stealth. Periksa koneksi Anda lalu coba lagi.";
  }
  if (error instanceof Error) {
    if (error.message.startsWith("401"))
      return "Sesi Anda sudah berakhir. Masuk lagi untuk melanjutkan.";
    if (error.message.startsWith("403")) return "Anda tidak punya izin untuk melihat resource ini.";
    if (error.message.startsWith("404")) return "Resource ini tidak ditemukan.";
    if (error.message.startsWith("409"))
      return `Perubahan ini bertentangan dengan status resource saat ini. ${error.message}`;
    if (error.message.startsWith("400") || error.message.startsWith("422"))
      return `API menolak permintaan ini. ${error.message}`;
    if (error.message.startsWith("429"))
      return "API sedang membatasi permintaan. Coba lagi sebentar lagi.";
    if (error.message.includes("500"))
      return "API Stealth mengalami kesalahan server yang tidak terduga. Coba lagi sebentar lagi.";
    return error.message;
  }
  return "Terjadi kesalahan yang tidak terduga.";
}
