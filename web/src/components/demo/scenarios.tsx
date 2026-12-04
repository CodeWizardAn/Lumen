import type { CardData } from "@/components/demo/answer-card";
import { CodeScreen, EmailScreen, MathsScreen, type ScreenProps } from "@/components/demo/screens";

export interface Scenario {
  id: string;
  tab: string;
  ask: string;
  say: string;
  cursor: [number, number];
  card: CardData;
  cardPos: { left: string; top: string };
  Screen: (props: ScreenProps) => React.ReactNode;
}

const DRAFT = "Hi Neha,\n\nThursday at 4 PM works for me. I'll update the invite shortly.\n\nBest regards";

export const SCENARIOS: Scenario[] = [
  {
    id: "maths",
    tab: "Homework",
    ask: "ye question solve karo",
    say: "Angle C is 57 degrees. The three angles of a triangle always add up to 180.",
    cursor: [600, 205],
    card: { kind: "steps", title: "Solution", steps: ["Angles in a triangle add up to 180°", "180° − 52° − 71°", "∠C = 57°"] },
    cardPos: { left: "3%", top: "50%" },
    Screen: MathsScreen,
  },
  {
    id: "code",
    tab: "Code error",
    ask: "ye error kya hai?",
    say: "users is undefined on the first render, so map crashes. Give it an empty list to start with.",
    cursor: [236, 178],
    card: {
      kind: "diff",
      title: "Fix",
      removed: "const rows = users.map((u) => (",
      added: "const rows = (users ?? []).map((u) => (",
      note: "users is undefined until the data loads, so it needs a default.",
    },
    cardPos: { left: "52%", top: "36%" },
    Screen: CodeScreen,
  },
  {
    id: "email",
    tab: "Email",
    ask: "reply formal mein likh do",
    say: "Drafted a polite reply. Tap Insert and I'll type it in for you.",
    cursor: [575, 232],
    card: { kind: "draft", title: "Draft reply", text: DRAFT },
    cardPos: { left: "56%", top: "53%" },
    Screen: EmailScreen,
  },
];

export const EMAIL_DRAFT = DRAFT;
