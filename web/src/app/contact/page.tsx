import { LegalPage } from "@/components/legal/legal-page";
import { BUSINESS, isBusinessReady } from "@/lib/business";
import { legalMetadata } from "../legal-metadata";

export const metadata = legalMetadata("Contact", "How to reach the people behind Wiser.");

export default function Page() {
  const rows = [
    { label: "Run by", value: BUSINESS.legalName },
    { label: "Email", value: BUSINESS.email, href: BUSINESS.email ? `mailto:${BUSINESS.email}` : undefined },
    { label: "Phone", value: BUSINESS.phone, href: BUSINESS.phone ? `tel:${BUSINESS.phone.replace(/\s+/g, "")}` : undefined },
    { label: "Address", value: BUSINESS.address },
  ].filter((row) => row.value);
  return (
    <LegalPage title="Contact">
      <p>For help with Wiser, Wiser Pro, a payment or a refund, write to us. We usually reply within two working days.</p>
      {isBusinessReady() ? (
        <dl>
          {rows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.href ? <a href={row.href}>{row.value}</a> : row.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="legal-note">Contact details are being added.</p>
      )}
      <p>For a refund, include the payment ID from Razorpay&apos;s receipt (it starts with <code>pay_</code>).</p>
    </LegalPage>
  );
}
