import { Suspense, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { ShellFrame } from "@/components/shell-nav";
import { requireInternal } from "@/lib/auth";
import { label } from "@/lib/format";
import { signOut } from "@/app/login/actions";
import Loading from "./loading";

// Every page here is per-user and live, so the whole shell renders at request time inside Suspense.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<ShellLoading />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

/** The empty frame shown for the moment before the signed-in person is known. */
function ShellLoading() {
  return (
    <div className="shell">
      <aside className="side" />
      <div>
        <div className="top" />
        <div className="main">
          <Loading />
        </div>
      </div>
    </div>
  );
}

async function Shell({ children }: { children: ReactNode }) {
  const profile = await requireInternal();
  return (
    <ShellFrame
      who={
        <div className="who">
          <div className="name">
            <div>{profile.full_name ?? profile.email}</div>
            <div>{label(profile.role)}</div>
          </div>
          <form action={signOut}>
            <button aria-label="Sign out" title="Sign out">
              <Icon name="signout" />
            </button>
          </form>
        </div>
      }
    >
      {children}
    </ShellFrame>
  );
}
