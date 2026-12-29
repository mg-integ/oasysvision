import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashToken } from "@/lib/users";
import { setPassword } from "./actions";

// The link itself is the key to this page, so it stays out of search engines and other sites' logs.
export const metadata: Metadata = { title: "Set your password", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function WelcomePage(props: PageProps<"/welcome/[token]">) {
  return (
    <div className="login">
      <div className="brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="logo" src="/brand/oasys-vision-two-color-for-dark.svg" alt="Oasys Vision" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="mark" src="/brand/oa-icon-blue.svg" alt="" />
      </div>
      <div className="pane">
        <div>
          <Suspense>
            <Body {...props} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

// Opening the page doesn't use the link up, because mail scanners open links too. Saving the password does.
async function Body({ params, searchParams }: PageProps<"/welcome/[token]">) {
  await connection();
  const { token } = await params;
  const { data, error } = await createAdminClient()
    .rpc("ov_user_link", { p_token_hash: hashToken(token) })
    .maybeSingle<{ email: string; is_new: boolean }>();
  if (error) throw new Error(error.message);
  if (!data) {
    return (
      <>
        <h1 style={{ marginBottom: 10 }}>This link no longer works</h1>
        <p>It was already used, replaced by a newer one, or it expired. Ask the owner to send you a new link.</p>
        <p style={{ marginTop: 20 }}>
          <Link href="/login">Go to sign in</Link>
        </p>
      </>
    );
  }
  return (
    <>
      <h1>{data.is_new ? "Set your password" : "Choose a new password"}</h1>
      <Flash searchParams={searchParams} />
      <form action={setPassword} className="form">
        <input type="hidden" name="token" value={token} />
        <label>
          Email
          <input name="email" type="email" autoComplete="username" value={data.email} readOnly />
        </label>
        <label>
          Password (at least 10 characters)
          <input name="password" type="password" autoComplete="new-password" minLength={10} required />
        </label>
        <label>
          Password again
          <input name="again" type="password" autoComplete="new-password" minLength={10} required />
        </label>
        <SubmitButton>Save and sign in</SubmitButton>
      </form>
    </>
  );
}
