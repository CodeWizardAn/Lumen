import { LegalPage, PolicyBody } from "@/components/legal/legal-page";
import { readPolicy } from "@/lib/policies";
import { legalMetadata } from "../legal-metadata";

const policy = readPolicy("TERMS.md");

export const metadata = legalMetadata(policy.title, "The terms for using Wiser.");

export default function Page() {
  return (
    <LegalPage title={policy.title}>
      <PolicyBody html={policy.html} />
    </LegalPage>
  );
}
