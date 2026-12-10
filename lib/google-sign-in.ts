export const googleSignInErrors = {
  expired: "This Google sign-in expired or was already used. Start a new connection and complete consent in the newest window.",
  account: "Google returned a different account. Retry with the Google email address you entered in Open Compose.",
  credentials: "Google rejected the OAuth client credentials. In Settings, import a fresh client JSON file from Google Cloud.",
  browser: "Google requires a regular web browser. Open the sign-in link in your default browser and try again.",
  tester: "Google blocked this account. If the OAuth app is in Testing, add this Google account under Audience → Test users in Google Cloud.",
  permissions: "Google did not grant the requested permissions. Check the consent screen, test users, and APIs for your selected products.",
  failed: "Google could not complete sign-in. Check your connection and start a fresh Google sign-in from Open Compose.",
} as const;

export type GoogleSignInErrorCode = keyof typeof googleSignInErrors;

export type GoogleSignInResult = "pending" | "connected" | "cancelled" | GoogleSignInErrorCode;
