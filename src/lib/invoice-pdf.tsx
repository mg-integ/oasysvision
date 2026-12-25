import "server-only";
import path from "node:path";
import { Document, Image, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";
import { invoiceSums, isNonZero, stateLine, type BillTo, type Company, type InvoiceDoc, type InvoiceDocLine } from "@/components/invoice-document";
import { date } from "./format";
import { money } from "./money";

// The customer's copy as a PDF, for the email. Same content as components/invoice-document.tsx: no cost, profit,
// store names or payouts.

const LOGO = path.join(process.cwd(), "public/brand/oasys-vision-two-color-600px.png");
const line = "#dfe2ea";
const s = StyleSheet.create({
  page: { padding: 40, paddingBottom: 54, fontSize: 9, fontFamily: "Helvetica", color: "#1b2030", lineHeight: 1.4 },
  between: { flexDirection: "row", justifyContent: "space-between" },
  bold: { fontFamily: "Helvetica-Bold" },
  muted: { color: "#666d80", fontSize: 8 },
  meta: { flexDirection: "row", gap: 14, marginTop: 24, marginBottom: 20 },
  row: { flexDirection: "row", gap: 8, paddingVertical: 5, borderBottomWidth: 0.5, borderBottomColor: line },
  no: { width: 20 },
  item: { flex: 1 },
  upc: { width: 82 },
  qty: { width: 28, textAlign: "right" },
  amt: { width: 62, textAlign: "right" },
  sums: { width: 220, alignSelf: "flex-end", marginTop: 12, gap: 4 },
  due: { borderTopWidth: 1, borderTopColor: "#1b2030", paddingTop: 6, marginTop: 2, fontSize: 11, fontFamily: "Helvetica-Bold" },
  block: { marginTop: 18 },
  foot: { position: "absolute", bottom: 26, left: 40, right: 40, color: "#666d80", fontSize: 8 },
});

function InvoicePdf({ inv, lines, company, billTo, notes, payUrl }: Props) {
  const { sums, due } = invoiceSums(inv, lines);
  const owed = isNonZero(inv.balance);
  return (
    <Document title={`Invoice ${inv.invoice_number}`} author={company?.company_name ?? "Oasys Vision"}>
      <Page size="LETTER" style={s.page}>
        <View style={s.between}>
          <View>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- a PDF image has no alt */}
            <Image src={LOGO} style={{ width: 150, marginBottom: 8 }} />
            <Text style={s.muted}>
              {[company?.address, company?.phone, company?.email, company?.website].filter(Boolean).join("\n")}
            </Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text style={s.muted}>Invoice</Text>
            <Text style={[s.bold, { fontSize: 15 }]}>{inv.invoice_number}</Text>
          </View>
        </View>

        <View style={s.meta}>
          <View style={{ flex: 1.3 }}>
            <Text style={s.muted}>Bill to</Text>
            <Text style={s.bold}>{billTo.company_name}</Text>
            <Text>{billTo.billing_address ?? ""}</Text>
          </View>
          <View style={{ flex: 1.3 }}>
            <Text style={s.muted}>Ship to</Text>
            <Text>{[billTo.ship_to_address, stateLine(billTo.ship_to_address, billTo.ship_to_state)].filter(Boolean).join("\n")}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.muted}>Your PO number</Text>
            <Text style={s.bold}>{inv.customer_po_number}</Text>
          </View>
          <View style={{ flex: 0.9 }}>
            <Text style={s.muted}>Invoice date</Text>
            <Text>{date(inv.invoice_date)}</Text>
            <Text style={[s.muted, { marginTop: 6 }]}>Payment due</Text>
            <Text style={s.bold}>{date(inv.due_date)}</Text>
          </View>
        </View>

        <View style={[s.row, s.muted]} fixed>
          <Text style={s.no}>#</Text>
          <Text style={s.item}>Item</Text>
          <Text style={s.upc}>UPC</Text>
          <Text style={s.qty}>Qty</Text>
          <Text style={s.amt}>Unit price</Text>
          <Text style={s.amt}>Amount</Text>
        </View>
        {lines.map((l) => (
          <View key={l.id} style={s.row} wrap={false}>
            <Text style={s.no}>{l.line_no}</Text>
            <Text style={s.item}>{l.description}</Text>
            <Text style={s.upc}>{l.upc ?? ""}</Text>
            <Text style={s.qty}>{l.quantity}</Text>
            <Text style={s.amt}>{money(l.unit_price)}</Text>
            <Text style={s.amt}>{money(l.line_subtotal)}</Text>
          </View>
        ))}

        <View style={s.sums} wrap={false}>
          {sums.map(([k, v]) => (
            <View key={k} style={s.between}>
              <Text style={{ color: "#666d80" }}>{k}</Text>
              <Text>{v}</Text>
            </View>
          ))}
          <View style={[s.between, s.due]}>
            <Text>{due}</Text>
            <Text>{money(inv.balance)}</Text>
          </View>
        </View>

        {notes && <Text style={s.block}>{notes}</Text>}
        {owed && payUrl && (
          <View style={s.block} wrap={false}>
            <Text style={s.muted}>Pay online</Text>
            <Text>{payUrl}</Text>
          </View>
        )}
        {owed && company?.payment_instructions && (
          <View style={s.block} wrap={false}>
            <Text style={s.muted}>Payment instructions</Text>
            <Text>{company.payment_instructions}</Text>
          </View>
        )}
        <Text
          style={s.foot}
          fixed
          render={({ pageNumber, totalPages }) => (totalPages > 1 ? `${inv.invoice_number} · page ${pageNumber} of ${totalPages}` : "")}
        />
      </Page>
    </Document>
  );
}

type Props = {
  inv: InvoiceDoc;
  lines: InvoiceDocLine[];
  company: Company | null;
  billTo: BillTo;
  notes?: string | null;
  payUrl?: string | null;
};

export const renderInvoicePdf = (props: Props) => renderToBuffer(<InvoicePdf {...props} />);
