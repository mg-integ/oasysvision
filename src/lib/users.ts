import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { mailError, userLinkEmail } from "./email";
import { mailReady, sendMail } from "./mailer";
import { siteUrl } from "./pay";
import { createAdminClient, hasAdminKey } from "./supabase/admin";

export const usersReady = () => hasAdminKey() && mailReady();

/** Only the hash is stored, so the database never holds a working link. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Emails someone their link to set a password. The caller has checked that the owner or partner asked for it.
 * Returns what went wrong, or null.
 */
export async function sendUserLink(userId: string, addedBy: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("full_name, invited_at").eq("id", userId).single();
  // The address they sign in with, not the copy on the profile.
  const { data: login } = await admin.auth.admin.getUserById(userId);
  const email = login.user?.email;
  if (!profile || !email) return "That login wasn't found.";
  const isNew = !!profile.invited_at;
  const days = isNew ? 7 : 1;
  const token = randomBytes(32).toString("base64url");
  const { error } = await admin.rpc("ov_make_user_link", { p_user_id: userId, p_token_hash: hashToken(token), p_days: days });
  if (error) return error.message;
  try {
    await sendMail({
      fromName: "Oasys Vision",
      to: [email],
      ...userLinkEmail({ name: profile.full_name || email, addedBy, url: `${siteUrl()}/welcome/${token}`, isNew, days }),
      attachments: [],
    });
    return null;
  } catch (e) {
    console.error(`Emailing a password link to user ${userId}:`, e);
    return mailError(e);
  }
}
