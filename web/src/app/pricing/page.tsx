import { LegalPage } from "@/components/legal/legal-page";
import { readPricing } from "@/lib/policies";
import { legalMetadata } from "../legal-metadata";

export const metadata = legalMetadata("Pricing", "What Wiser costs: the free plan and Wiser Pro.");

const pricing = readPricing();
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

export default function Page() {
  const freeDay = pricing.limitsOn
    ? [`${plural(pricing.freeQuestions, "question")} a day (a walkthrough counts as one)`, `${plural(pricing.freeDiagrams, "diagram")} and ${plural(pricing.free3d, "3D model")} a day`]
    : ["No daily limits while Wiser is in beta"];
  const plans = [
    {
      name: "Free",
      price: "₹0",
      per: "always",
      points: [...freeDay, "Unlimited dictation", "Your history, scraps and notes kept on your Mac"],
      note: null,
    },
    {
      name: "Wiser Pro",
      price: pricing.proPrice,
      per: `for ${pricing.proDays} days`,
      points: ["Unlimited questions and walkthroughs", "Unlimited diagrams and 3D models", "Everything in Free"],
      note: pricing.onSale
        ? `One payment through Razorpay (UPI, cards and more). It does not renew: pay again when you want more days.`
        : "Not on sale yet. Wiser is free while it is in beta.",
    },
  ];
  return (
    <LegalPage title="Pricing">
      <p>Prices are in Indian rupees.</p>
      <div className="legal-plans">
        {plans.map((plan) => (
          <section key={plan.name} aria-label={plan.name}>
            <h2>{plan.name}</h2>
            <p className="legal-price">
              {plan.price} <span>{plan.per}</span>
            </p>
            <ul>
              {plan.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
            {plan.note ? <p className="legal-note">{plan.note}</p> : null}
          </section>
        ))}
      </div>
      <p>
        Pro starts as soon as the payment is confirmed. Cancellations and refunds: see the <a href="/refunds">Refund policy</a>.
      </p>
    </LegalPage>
  );
}
