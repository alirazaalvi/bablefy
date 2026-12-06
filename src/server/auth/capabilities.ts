/** Public facts about the installed identity integration; never include configuration values. */
export function identityCapabilities(emailDelivery: boolean) {
  return { password: true, sso: false, oauth: false, emailDelivery };
}
