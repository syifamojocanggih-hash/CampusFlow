import {
  PRIVACY_POLICY_VERSION,
  type PrivacyConsentPreferences,
} from "../../../shared/contracts/index.ts";

export { PRIVACY_POLICY_VERSION, type PrivacyConsentPreferences };

export function createDefaultConsent(
  overrides?: Partial<PrivacyConsentPreferences>
): PrivacyConsentPreferences {
  return {
    policyVersion: PRIVACY_POLICY_VERSION,
    coreAccepted: true,
    osScreenTimeAndSleepEnabled: true,
    motionSensorEnabled: true,
    pushNotificationsEnabled: false,
    mode: "custom",
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function createBasicOnlyConsent(): PrivacyConsentPreferences {
  return {
    policyVersion: PRIVACY_POLICY_VERSION,
    coreAccepted: true,
    osScreenTimeAndSleepEnabled: false,
    motionSensorEnabled: false,
    pushNotificationsEnabled: false,
    mode: "basic_only",
    updatedAt: new Date().toISOString(),
  };
}

export function hasAcceptedCurrentPolicy(
  consent: PrivacyConsentPreferences | null | undefined
): boolean {
  return Boolean(
    consent &&
      consent.coreAccepted === true &&
      consent.policyVersion === PRIVACY_POLICY_VERSION
  );
}

export function shouldAllowOsScreenTimeTracking(
  consent: PrivacyConsentPreferences | null | undefined
): boolean {
  if (!hasAcceptedCurrentPolicy(consent)) return false;
  return Boolean(consent?.osScreenTimeAndSleepEnabled);
}
