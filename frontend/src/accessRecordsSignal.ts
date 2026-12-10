export function isAccessRecordsChanged(event: MessageEvent): boolean {
  return event.source === window && event.origin === location.origin &&
    event.data === "FOCURVE_ACCESS_RECORDS_CHANGED";
}
