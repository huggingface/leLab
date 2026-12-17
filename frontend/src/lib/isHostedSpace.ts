export const isHostedSpaceHostname = (hostname: string): boolean => hostname.endsWith(".hf.space");

export const isHostedSpace = (): boolean =>
  typeof window !== "undefined" && isHostedSpaceHostname(window.location.hostname);
