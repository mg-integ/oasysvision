import { Flash } from "@/components/flash";
import { Modal } from "@/components/modal";
import { SubmitButton } from "@/components/submit-button";
import { Badge, PageHead, Table } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { label } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { addUser, sendLink, setRole } from "./actions";

export const metadata = { title: "Users" };

export default async function UsersPage({ searchParams }: PageProps<"/users">) {
  const profile = await requireInternal();
  const admin = isAdmin(profile);
  const supabase = await createClient();
  const [{ data: people }, { data: stores }, { data: access }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email, role, invited_at").order("email"),
    supabase.from("stores").select("id, name").order("name"),
    supabase.from("user_store_access").select("user_id, store_id"),
  ]);
  return (
    <>
      <PageHead title="Users" sub={admin ? "People who can sign in." : "Only the owner or partner can add or change users."}>
        {admin && (
          <Modal trigger="Add user" title="Add a user">
            <form action={addUser} className="form">
              <label>
                Name
                <input name="full_name" maxLength={100} autoComplete="off" required />
              </label>
              <label>
                Email
                <input name="email" type="email" autoComplete="off" required />
              </label>
              <label>
                Role
                <select name="role" defaultValue="staff">
                  <option value="owner">Owner: everything</option>
                  <option value="partner">Partner: everything</option>
                  <option value="staff">Staff: day-to-day work, no users or settings</option>
                </select>
              </label>
              <p className="note">They get an email with a link to set their own password.</p>
              <div>
                <SubmitButton>Add user</SubmitButton>
              </div>
            </form>
          </Modal>
        )}
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="card">
        <Table>
          <thead>
            <tr>
              <th>Person</th>
              <th>Status</th>
              <th>Role</th>
              {admin && <th />}
            </tr>
          </thead>
          <tbody>
            {people?.map((p) => (
              <tr key={p.id}>
                <td>
                  {p.full_name ?? p.email}
                  {p.id === profile.id && " (you)"}
                  {p.full_name && p.full_name !== p.email && <div className="note">{p.email}</div>}
                </td>
                <td>
                  {p.role === "pending" ? (
                    <Badge value="pending" text="No access" />
                  ) : p.invited_at ? (
                    <Badge value="warn" text="Hasn't set a password" />
                  ) : (
                    <Badge value="ok" text="Active" />
                  )}
                </td>
                <td>
                  {admin ? (
                    // The key redraws the boxes when the saved role changes.
                    <form key={p.role} action={setRole} className="row" style={{ flexWrap: "nowrap" }}>
                      <input type="hidden" name="id" value={p.id} />
                      <select name="role" aria-label={`Role of ${p.full_name ?? p.email}`} defaultValue={p.role}>
                        {["owner", "partner", "staff", ...(p.role === "store_viewer" ? ["store_viewer"] : []), "pending"].map((r) => (
                          <option key={r} value={r}>
                            {r === "pending" ? "No access" : label(r)}
                          </option>
                        ))}
                      </select>
                      {p.role === "store_viewer" && (
                        <select name="store_id" aria-label="Store" defaultValue={access?.find((a) => a.user_id === p.id)?.store_id ?? ""}>
                          <option value="">(store)</option>
                          {stores?.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      )}
                      <SubmitButton className="secondary">Save</SubmitButton>
                    </form>
                  ) : (
                    label(p.role)
                  )}
                </td>
                {admin && (
                  <td className="num">
                    {p.role !== "pending" && (
                      <form action={sendLink}>
                        <input type="hidden" name="id" value={p.id} />
                        <SubmitButton className="secondary small">{p.invited_at ? "Send link again" : "Send password link"}</SubmitButton>
                      </form>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </>
  );
}
