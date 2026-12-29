import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

/** Sends the user back to `path` with a message shown at the top of the page. */
export function back(path: string, message: string, kind: "error" | "ok" = "error"): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(message)}`);
}

export function done(path: string, message: string): never {
  revalidatePath("/", "layout");
  back(path, message, "ok");
}

/** A path inside the app, never another site. */
export function local(path: string | null): string {
  return path && /^\/(?![/\\])/.test(path) ? path : "/";
}

export function str(form: FormData, name: string): string | null {
  const v = form.get(name);
  if (v === null) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

/** Turns a database error into a short sentence for the user. */
export function dbMessage(error: { message: string } | null): string {
  if (!error) return "";
  const m = error.message;
  if (m.includes("violates row-level security")) return "You don't have permission to do that.";
  if (m.includes("conflicting key value violates exclusion constraint"))
    return "Those dates overlap terms already on file. End the current terms first.";
  if (m.includes("duplicate key")) return "That already exists.";
  return m;
}
