import { LegalPage, PolicyBody } from "@/components/legal/legal-page";
import { readPolicy } from "@/lib/policies";
import { legalMetadata } from "../legal-metadata";

const policy = readPolicy("PRIVACY.md");

export const metadata = legalMetadata(policy.title, "What Wiser sends, where, and for how long.");

export default function Page() {
  return (
    <LegalPage title={policy.title}>
      <PolicyBody html={policy.html} />
    </LegalPage>
  );
}
