export type BuddyId = "cat" | "bunny" | "panda" | "pig" | "capybara";

export interface Buddy {
  id: BuddyId;
  name: string;
  line: string;
  sticker: string;
  color: string;
  wash: string;
}

export const BUDDIES: Buddy[] = [
  { id: "cat", name: "Peach", line: "Curious about everything on your screen.", sticker: "/buddies/cat.webp", color: "#ec8a3c", wash: "#fbeee3" },
  { id: "bunny", name: "Hop", line: "Quick ears. Types as fast as you talk.", sticker: "/buddies/bunny.webp", color: "#5b7cf0", wash: "#e9eefd" },
  { id: "panda", name: "Bao", line: "Reads stack traces for fun.", sticker: "/buddies/panda.webp", color: "#2c2c2e", wash: "#eceef1" },
  { id: "pig", name: "Momo", line: "Turns any mess into a tidy list.", sticker: "/buddies/pig.webp", color: "#e8587e", wash: "#fbe9ef" },
  { id: "capybara", name: "Kapi", line: "Never in a hurry. Somehow always on time.", sticker: "/buddies/capybara.webp", color: "#a8683f", wash: "#f4ece6" },
];

export const RELEASES_URL = "https://github.com/yashjaiswal2818/wiser-releases/releases/latest";

/** The demo video, a Google Drive file shared as "anyone with the link". Empty hides the Watch section. */
export const DEMO_DRIVE_FILE_ID = "1aI7FwXI5lGlw8wCWfi9okZSVcRmCFK8E";
export const DEMO_VIDEO_URL = `https://drive.google.com/file/d/${DEMO_DRIVE_FILE_ID}/view`;
