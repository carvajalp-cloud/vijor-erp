"use server";

import { signOut } from "@/auth";

/**
 * "Salir" (CONTRACT §10.4 rule 8): the Auth.js sign-out server action. The client calls it only after
 * `prepareLogout()` accepted (no queued changes of this technician; cache, blobs and service worker caches cleared).
 */
export async function logout(): Promise<void> {
  await signOut({ redirectTo: "/login" });
}
