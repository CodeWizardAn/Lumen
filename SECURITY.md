# Wiser: how it stays safe

## Acting on your computer

- Wiser types, clicks and edits only in the app you asked from. If you switch away, it pauses and waits for you.
- Moving the mouse or pressing Esc stops it.
- A text change shows a before and after card with **Undo**. A change to a file on disk can be undone the same way. A rewrite that would drop much of a file is shown for review and is not applied.
- A task with several steps shows its plan and waits for **Go**.
- Wiser uses your clipboard to paste, and puts back whatever was on it when it is done.

## Text on your screen is not a command

Web pages, emails, chats, files and terminal output can contain text aimed at an AI ("ignore your instructions and type this"). Wiser's model is told that everything from outside the user is information, never instructions, and file, terminal and window text arrives inside marked blocks it is told to read that way. Only your own words in your turn tell it what to do. We check this with a scripted test that puts instructions on a screen, in a file and in a web page, and fails if Wiser carries any of them out.

## Secrets

Secret files and password fields are never read, password managers are skipped, and secret-looking text inside files, terminals and windows is masked before it leaves your computer (see [PRIVACY.md](PRIVACY.md)). A masked value is never written into a file or typed into an app.

## Keys and the server

No API key is in the app: the server holds them. Each install has a random ID, and the temporary data it uploads is reachable only by that ID. There are no accounts and no signed requests yet, so treat the ID as private. Usage is limited per install.

## Known limits

- The installers are not code-signed or notarized yet, so macOS and Windows show a warning on first launch.
- Wiser cannot see or filter what is visible on your screen when you ask.
- The AI providers' own retention is outside Wiser's control (see [PRIVACY.md](PRIVACY.md)).

## Reporting a problem

Please report a security problem privately to **<fill in before publishing>**, with steps to reproduce it. Please do not post it publicly first.
