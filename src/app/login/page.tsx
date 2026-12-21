import { Suspense } from "react";
import { Flash } from "@/components/flash";
import { signIn } from "./actions";

export const metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <div className="login">
      <div>
        {/* Dark background: the "for-dark" logo, per the brand guide. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="logo" src="/brand/oasys-vision-two-color-for-dark.svg" alt="Oasys Vision" />
        <div className="card">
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
            <button>Sign in</button>
          </form>
        </div>
      </div>
    </div>
  );
}
