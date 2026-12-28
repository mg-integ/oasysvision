import { payBills } from "@/app/(app)/bill-actions";
import type { BillDue } from "@/lib/bills";
import { money } from "@/lib/money";
import { Modal } from "./modal";
import { SubmitButton } from "./submit-button";
import { todayISO } from "./ui";

/** Marks one bill payment as paid, with its date and reference. */
export function PayBill({ due, back }: { due: BillDue; back: string }) {
  return (
    <Modal trigger="Mark paid" title={`Mark ${money(due.amount)} to ${due.brand} paid`} icon="check" secondary>
      <form action={payBills} className="form">
        <input type="hidden" name="due" value={due.id} />
        <input type="hidden" name="back" value={back} />
        <p className="note">
          {due.invoice_number ? `Invoice ${due.invoice_number}, on` : "On"} {due.store}&apos;s account. This records that the brand was paid. What you owe the store
          doesn&apos;t change.
        </p>
        <div className="row">
          <label>
            Paid on
            <input type="date" name="paid_on" defaultValue={todayISO()} required />
          </label>
          <label>
            Reference
            <input name="reference" />
          </label>
        </div>
        <div>
          <SubmitButton>Mark paid</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}

/** "3 days late", "Due today" or "In 12 days" next to a due date. */
export function dueText(daysLeft: number): string {
  if (daysLeft === 0) return "Due today";
  const n = Math.abs(daysLeft);
  const days = `${n} day${n === 1 ? "" : "s"}`;
  return daysLeft < 0 ? `${days} late` : `In ${days}`;
}
