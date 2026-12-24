export function currentAttendancePosition() {
  if (!window.isSecureContext || !navigator.geolocation)
    return Promise.reject(new Error("Location requires the secure HTTPS workspace on a supported device."));
  return new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(
    ({coords,timestamp})=>resolve({latitude:coords.latitude,longitude:coords.longitude,accuracy:coords.accuracy,capturedAt:timestamp}),
    error=>reject(new Error(error.code===1 ? "Allow location access for Plateora, then try again."
      : "Could not get your location. Turn on precise location and try again.")),
    {enableHighAccuracy:true,maximumAge:0,timeout:12000},
  ));
}

export async function attendanceClockBody(body, locationRequired) {
  if (!locationRequired || !["in","out"].includes(body.action)) return body;
  return {...body,location:await currentAttendancePosition()};
}
