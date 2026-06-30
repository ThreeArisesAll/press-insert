export type OS = "mac" | "win";

export function detectOS(): OS {
  if (typeof navigator === "undefined") return "mac";
  const uaDataPlatform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? "";
  const hints = `${navigator.userAgent || ""} ${navigator.platform || ""} ${uaDataPlatform}`;
  if (/Mac|iPhone|iPad|iPod/.test(hints)) return "mac";
  if (/Windows|Win32|Win64/.test(hints)) return "win";
  return "mac";
}
