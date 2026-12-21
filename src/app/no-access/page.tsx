import { signOut } from "@/app/login/actions";

export default function NoAccess() {
  return (
    <div className="login">
      <div className="card">
        <h1>No access yet</h1>
        <p>Your login works, but the owner or partner hasn&apos;t given it a role yet. Store logins open in a later stage.</p>
        <form action={signOut} style={{ marginTop: 12 }}>
          <button className="secondary">Sign out</button>
        </form>
      </div>
    </div>
  );
}
