import { Suspense } from "react";
import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { signIn } from "./actions";

export const metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <div className="login">
      <div className="brand">
        {/* Dark background: the "for-dark" logo, per the brand guide. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="logo" src="/brand/oasys-vision-two-color-for-dark.svg" alt="Oasys Vision" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="mark" src="/brand/oa-icon-blue.svg" alt="" />
      </div>
      <div className="pane">
        <div>
          <h1>Sign in</h1>
          <Suspense>
            <Flash searchParams={searchParams} />
          </Suspense>
          <form action={signIn} className="form">
            <label>
              Email
              <input name="email" type="email" autoComplete="email" required />
            </label>
            <label>
              Password
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
            <SubmitButton>Sign in</SubmitButton>
          </form>
        </div>
      </div>
    </div>
  );
}
