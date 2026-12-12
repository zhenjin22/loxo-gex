// Server-action results: either the payload or { error }.
export type Result<T = object> = (T & { error?: undefined }) | { error: string };

export function isErr<T>(r: Result<T>): r is { error: string } {
  return typeof r.error === "string";
}
