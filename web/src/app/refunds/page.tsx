import { LegalPage, PolicyBody } from "@/components/legal/legal-page";
import { readPolicy } from "@/lib/policies";
import { legalMetadata } from "../legal-metadata";

const policy = readPolicy("REFUNDS.md");

export const metadata = legalMetadata(policy.title, "Cancellations, refunds and delivery for Wiser Pro.");

export default function Page() {
  return (
    <LegalPage title={policy.title}>
      <PolicyBody html={policy.html} />
    </LegalPage>
  );
}
