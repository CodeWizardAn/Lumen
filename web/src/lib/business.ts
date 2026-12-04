/**
 * Who runs Wiser, for the Contact page and the policies (Razorpay asks for these before it takes live payments).
 * Fill these in before the policy pages go public: until every one is set, the pages are kept out of search engines
 * and out of the footer, and the Contact page says the details are coming.
 */
export const BUSINESS: { legalName: string; email: string; address: string; city: string; phone: string } = {
  /** The legal name payments are made to: your own name as a sole proprietor, or the company's registered name. */
  legalName: "",
  /** Where people write for support and refunds. */
  email: "",
  /** The registered or postal address, in one line. */
  address: "",
  /** The city whose courts the Terms name. */
  city: "",
  /** Optional: a phone number for support. */
  phone: "",
};

/** Whether the details the policies depend on are all filled in (phone is optional). */
export const isBusinessReady = (): boolean => Boolean(BUSINESS.legalName && BUSINESS.email && BUSINESS.address && BUSINESS.city);

/** The policy pages, in the order the footer lists them. */
export const POLICY_PAGES = [
  { label: "Pricing", href: "/pricing" },
  { label: "Terms", href: "/terms" },
  { label: "Privacy policy", href: "/privacy" },
  { label: "Refunds", href: "/refunds" },
  { label: "Contact", href: "/contact" },
] as const;
