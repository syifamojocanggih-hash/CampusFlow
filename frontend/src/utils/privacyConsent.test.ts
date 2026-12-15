import assert from "node:assert/strict";
import test from "node:test";
import {
  PRIVACY_POLICY_VERSION,
  createBasicOnlyConsent,
  createDefaultConsent,
  hasAcceptedCurrentPolicy,
  shouldAllowOsScreenTimeTracking,
} from "./privacyConsentRules.ts";

test("hasAcceptedCurrentPolicy validates coreAccepted and matching policyVersion", () => {
  assert.equal(hasAcceptedCurrentPolicy(null), false);
  assert.equal(
    hasAcceptedCurrentPolicy(createDefaultConsent({ coreAccepted: false })),
    false
  );
  assert.equal(
    hasAcceptedCurrentPolicy(createDefaultConsent({ policyVersion: "old-version" })),
    false
  );
  assert.equal(hasAcceptedCurrentPolicy(createBasicOnlyConsent()), true);
  assert.equal(
    hasAcceptedCurrentPolicy(createDefaultConsent({ policyVersion: PRIVACY_POLICY_VERSION })),
    true
  );
});

test("shouldAllowOsScreenTimeTracking disables OS tracking in basic_only mode or before consent", () => {
  assert.equal(shouldAllowOsScreenTimeTracking(null), false);
  assert.equal(shouldAllowOsScreenTimeTracking(createBasicOnlyConsent()), false);
  assert.equal(
    shouldAllowOsScreenTimeTracking(
      createDefaultConsent({ osScreenTimeAndSleepEnabled: false })
    ),
    false
  );
  assert.equal(
    shouldAllowOsScreenTimeTracking(
      createDefaultConsent({ osScreenTimeAndSleepEnabled: true })
    ),
    true
  );
});
