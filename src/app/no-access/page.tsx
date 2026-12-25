import { SubmitButton } from "@/components/submit-button";
import { signOut } from "@/app/login/actions";

export default function NoAccess() {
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
          <h1 style={{ marginBottom: 10 }}>No access yet</h1>
          <p>Your login works, but the owner or partner hasn&apos;t given it a role yet. Store logins open in a later stage.</p>
          <form action={signOut} style={{ marginTop: 20 }}>
            <SubmitButton className="secondary">Sign out</SubmitButton>
          </form>
        </div>
      </div>
    </div>
  );
}
