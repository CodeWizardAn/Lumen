# Wiser: what leaves your computer

Wiser looks at your screen only when you ask. This page says what is sent, where, and for how long. It is written from how the app and server actually work (updated 30 November 2026).

## When you ask a question

| What | Sent when | Goes to |
|---|---|---|
| A screenshot of the display under your cursor, and a sharp crop around it (or around what you circled) | You hold ⌃⌥ or press Enter in the typed pill | Wiser's server, then the AI model (Google Gemini) |
| Your question: audio if you spoke, text if you typed | Each question. Spoken ones stream while you hold the keys | Speech to text (Deepgram, streamed live; if that fails, the recording goes to Deepgram, Groq Whisper or ElevenLabs), then the model |
| Text from the window you asked from: the open file (up to 200 KB), recent terminal output (up to 6,000 characters), or the window's own text | Each question, only for the app you asked from, and a second window beside it in split screen | Wiser's server, then the model |
| A short profile: your name, what you use Wiser for, and brief notes of what you asked before | With each question, so the buddy remembers you | Wiser's server, then the model |
| The answer, as text, to be spoken | Each spoken answer | Deepgram (the Nikhil, Anjali, Orion and Iris voices, and Hindi and Hinglish answers) or ElevenLabs (the Chris and Serafina voices, and a backup) |
| Audio of what you dictate (hold right ⌥), unless you choose Settings → Dictation → "Where dictation is heard" → This Mac, which keeps it on your Mac and sends nothing | While you dictate, streamed to Deepgram as you speak; if you pick Hindi, Hinglish or another language in Settings → "Languages I speak", instead as one recording when you stop (silence is not sent) | Deepgram (or Groq Whisper for those languages); then the Groq text model tidies the words once, before they are typed |
| Where you are dictating, with each cloud dictation: the app's name, the window's title (up to 200 characters), and up to 40 names and terms taken from that window: its title, the open file, and the text it shows (for example the name of the person you are replying to). The text itself is not sent, only those names and terms, and never from password fields or password managers. Not sent when dictation is heard on This Mac | With each cloud dictation, so the tidy model can tell "cloud" from "Claude" by what you are working on | The Groq text model, as part of the tidy request. Wiser's server does not store it |
| The languages you picked in Settings → General → "Languages I speak", as short codes (for example `ta,en`). Nothing is sent while it is still English and Hinglish | With each spoken question and each dictation, so speech to text listens for them | Deepgram or Groq Whisper (not stored by Wiser's server). Spoken questions also keep the one you spoke for that answer, so it can reply in it |
| The names and terms you add under Settings → Dictation → "Words Wiser should spell right" (up to 40, each up to 40 characters). Nothing is sent while the box is empty | With each dictation and each spoken question, so "Supabase" is not heard as "super base" | Deepgram (as key terms) or Groq Whisper (as a hint in its prompt), and the Groq text model when a dictation is tidied. Wiser's server does not store them |
| The words of a dictation that contains a spoken correction or filler ("Thursday, wait no, Friday"), as text only. If you switch Settings → Dictation → "Other languages when you dictate" to "In English", also the words of any dictation in a language other than English (Whisper says which language it heard) | When you let go of the key (in hands-free, after each phrase in another language) | A fast text model on Groq, to apply the correction or write it as English; never the Gemini fallback. Other dictations are pasted as heard and send no text |

| Short excerpts of your recent dictations (the last two weeks, up to 30, each cut to about 220 characters, secrets masked), only if you switch on Settings → Data & Privacy → "Let Wiser look back at what I dictated". It is off until you do, and needs "Keep history on this Mac" | With each question, so you can ask "what did I dictate about the budget?" | Wiser's server, then the AI model (Google Gemini, on the free tier today: see below), like the screenshot |

Nothing is sent when you are not asking. Dictation never takes a screenshot.

## When Wiser looks a fact up

For a question about the world (science, history, a person, a date), Wiser's server may look the topic up on Wikipedia before answering, and shows the article as the answer's source. Only the topic goes to Wikipedia, from Wiser's server, not from your Mac: Wikipedia does not see you, your screen or your question.

## What Wiser's server keeps

- **Your screen, for about two minutes.** The screenshots, the crop and the window text are deleted automatically about two minutes after your last upload.
- **The conversation, while it is going on.** What you asked and what Wiser said, as text, and the last card or picture it showed you (so you can say "now show it in 3D"), stay until the conversation has been quiet for ten minutes, and never more than the last hour of it.
- **The list of your saved scraps:** each scrap's title, Wiser's note on it and the site name of its link (never pictures, recordings or full addresses), so Wiser can find one when you ask for it back. It is replaced each time you save or delete one.
- **Summaries of your past conversations,** up to 80, so you can ask "what did we figure out about Two Sum?" however long ago. This is on until you switch off Settings → Data & Privacy → "Let Wiser remember past conversations"; switching it off removes them from the server.
- **Your account, if you sign in:** your Google account's name, email and Firebase user ID, tied to your install. Signing out removes them.
- **Wiser Pro, if you pay:** when your Pro ends and the payment IDs that counted towards it (no card or bank details: see below).
- **Counts, never contents:** how many questions and pictures your install used today (for the free plan), and how many AI tokens Wiser used per day in total (not per person), to set prices from real costs.

Your install has a random ID, which is what ties these together. The server's logs record that a request happened and how long it took, not what was in it.

## Signing in and paying

Signing in is optional, and Wiser works the same without it. It uses Google sign-in through Firebase Authentication: the sign-in page is in your browser, Google tells Wiser your name and email, and Wiser's server checks Google's signature before linking your install to it. Google handles the sign-in under its own terms.

Payments for Wiser Pro are made in your browser through Razorpay. Your card, UPI or bank details go to Razorpay, never to Wiser; Wiser only receives the payment's ID and amount, and whether it succeeded.

## What the AI providers do with it

Wiser does not control their retention. At the moment the server uses Google's Gemini API **on the free tier**, and Google's terms for that tier say submitted content may be used to improve Google's products and may be read by human reviewers. Deepgram, Groq and ElevenLabs handle what they receive under their own terms. If this matters for what is on your screen, don't ask Wiser about it.

## What stays on your computer

Your profile and memory notes, the cards on your shelf ("Today's cards"), your choices (buddy, voice, answer mode) and a log of recent activity, which records sizes, timings and file names, and not what you wrote.

Scraps you save ("save this") are kept here too: Wiser's note on it, your own words exactly as you said them, the recording of your voice saying them (with the dictation recordings below, the only audio Wiser ever keeps), a picture of what you circled (or of the whole screen, if you didn't circle anything), and, when you saved from a browser, the page's address. The address is read from the browser only at that moment (macOS asks once per browser) and never from private or incognito windows. Sign-in codes and tokens in it are removed. When you ask Wiser a question, it sends your recent scraps' titles and notes with only the site name of each link ("from amazon.in"), so it can find one when you ask for it back. Pictures, recordings and full addresses are never uploaded. Once a day, after 9, a quiet notification brings one saved scrap back; it is picked and shown on this Mac, nothing is sent for it, and Settings turns it off. Once a week, after 9, a second quiet notification looks back on what you kept in the last seven days (if it was at least three things) and opens as a card listing their titles; it is built on this Mac the same way, and Settings turns it off too. You can delete scraps one by one in the Hub, and Export copies all of them (Markdown, JSON, pictures and recordings) into a folder you choose. If you choose a folder in Settings → Data & Privacy → "Save scraps to a folder", Wiser also keeps a Markdown note of each scrap there, with its picture and recording, inside a "Wiser" folder, in step as you save and delete. It writes only inside that folder, never overwrites or deletes a note you edited or a file it didn't write, and never uploads any of it. If that folder is inside iCloud Drive, Dropbox or similar, that service syncs the files (recordings included) under its own terms.

Your history (the Hub's Activity page) keeps the words of what you asked, what Wiser said and what you dictated, with passwords and secret keys masked, for as long as you choose in Settings → Data & Privacy → "Keep it for": forever unless you pick 1 year or 3 months. **It keeps no audio of your dictations unless you switch on** Settings → Data & Privacy → "Keep a recording of each dictation", which is off until you do. When it is on, the audio of each dictation is also kept on this Mac so you can play it back in the Hub. It is never uploaded. A recording cannot have passwords masked the way text can, so leave the switch off if you dictate secrets. A recording is deleted with its entry: when you delete the entry, clear history, or it is older than you keep history for. Switching it off stops new recordings; ones already kept stay until their entries go.

To remove all of it, quit Wiser and delete its data folder (`~/Library/Application Support/Wiser` on a Mac, `%APPDATA%\Wiser` on Windows). The app has no analytics and no crash reporting.

## Checking for a new version

Wiser has no automatic updater. About half a minute after it starts, and then twice a day, it asks GitHub (the public page where the installers are kept) which version is newest, and if it is newer than yours it says so in the menu bar and in the Hub, with a link to download it. Nothing is installed by itself. The request carries nothing about you or your questions: GitHub sees what any web request shows, which is your IP address, and the request is named "Wiser update check" (no version, no details of your machine). Settings → General → "Tell me when a new version is out" turns it off, and then Wiser asks GitHub nothing.

## Wiser's website

The website counts page visits with Vercel Web Analytics, which sets no cookies and does not identify you. The download button asks GitHub for the newest release from your browser.

## What Wiser will not read or send

- Files named `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.keystore`, `id_rsa`, `id_ed25519`, `id_ecdsa`, `credentials`, `.npmrc`, `.netrc` or `secrets.*`.
- Password fields, and the windows of password managers (1Password, Bitwarden, Keychain Access, Passwords, Dashlane, LastPass, KeePassXC).
- Keys and tokens that appear inside other text. Before file, terminal or window text leaves your computer, anything that looks like a private key, an API key or token, a password in a URL, or a secret-named value is replaced with `[REDACTED: …]`. This catches common formats, not every secret.

The screenshot itself cannot be filtered: if a secret is visible on your screen when you ask, it is in the picture.

## Questions

Contact: see the Contact page on Wiser's website.
