import assert from "node:assert/strict";
import test from "node:test";
import {
  arrayBufferToBase64Url,
  isIosSafariNeedingPwaInstall,
  urlBase64ToUint8Array,
} from "./webPushHelpers.ts";

test("urlBase64ToUint8Array dan arrayBufferToBase64Url menjaga kesetaraan key VAPID", () => {
  const vapidPublicKey =
    "BAUXO5s5pjvBFAwwgDEETpS6tda5pgRWQwANQtflZ5Fwq99LAbUBfZakqRNU71HNtNPp7-vthQgSyqNLC4qZ4KM";
  const bytes = urlBase64ToUint8Array(vapidPublicKey);
  assert.equal(bytes.length, 65);
  assert.equal(bytes[0], 0x04);

  const roundTripped = arrayBufferToBase64Url(bytes.buffer);
  assert.equal(roundTripped, vapidPublicKey);
  assert.equal(arrayBufferToBase64Url(null), null);
});

test("isIosSafariNeedingPwaInstall mengembalikan false pada environment non-DOM", () => {
  assert.equal(isIosSafariNeedingPwaInstall(), false);
});
