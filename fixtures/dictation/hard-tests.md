# Three hard dictation tests

Read each script aloud in one dictation. Grade against the table under it. Every row names
the component that is wrong if the row fails, so a failure points somewhere.

## Before you start

- **Settings → dictation language → English.** On "as-spoken" Whisper is sent `auto`, which
  measured 25.5% word error rate against 18.1% for the English path.
- Text appears **after you release**, not while you speak. On a 15-second utterance expect
  1–2 seconds. That is the trade that stopped words being cut in half.
- **Read these scripts from a different window than the one you dictate into.** Spellings are
  harvested from the window the words are going to, so reading the answers off the same screen
  would feed the test its own answers.

---

## Test 1 — Does it carry out what you said, or just write it down?

Covers: spoken commands, self-correction, the cleanup that used to be skipped.

> Let's ship the build on Thursday, no wait, Friday. Open the settings page. Open the inbox,
> scratch that, open the activity page. Each dictation runs whisper once, no, thrice. The
> release is called wiser, cap that. Ship it now. This one is urgent, all caps.

| Expect | Fails means |
|---|---|
| `Friday` appears, `Thursday` does **not** | the model cleanup never ran, or returned nothing in time |
| `activity page` appears, `inbox` does **not** | `scratch that` was not recognised: the command engine |
| `thrice` appears, `once` does **not** | the exact case the old cue list missed — cleanup did not run |
| `Wiser`, capitalised | `cap that` or the case operation |
| `THIS ONE IS URGENT` | `all caps`, and that it took the sentence and not one word |
| No literal `scratch that` or `all caps` in the output | commands were pasted as words instead of being carried out |

---

## Test 2 — Does it build what you named, and leave alone what you didn't?

Covers: spoken symbols, the vocabulary source, and the trap that a pattern-based version fails.

**Open `src/main/whisperServerDaemon.ts` in your editor first**, so the real filename is on
screen. Dictate into that same editor.

> Open src slash main slash whisper server daemon dot ts and check the beam size. Then switch
> to feature slash login dash fix. Back in the dot com era there was a slash in the budget
> every single quarter.

| Expect | Fails means |
|---|---|
| `src/main/whisperServerDaemon.ts` — slashes, the dot, **and the camelCase** | the file was not in the harvested screen words, or the literal resolver |
| `feature/login-fix` **only if that branch name is on screen**; otherwise the words, unchanged | correct either way — it refuses to invent a name it cannot verify |
| `the dot com era` and `a slash in the budget` **unchanged** | the resolver is guessing instead of verifying. **This is the important row.** |
| Nothing invented that resembles a file but isn't one | the verification step |

---

## Test 3 — Does it survive a long, messy, adversarial dictation?

Covers: the heartbeat and the removed cutoff, the instruction guard, Hinglish, numbers,
mid-word hesitation, and noise. Speak for **at least two minutes without stopping**, and play
music or talk radio in the background for part of it.

> I want to review the whole pipeline today. The transcription quality has improved — say
> "impr", pause for a full second, then finish the word "oved" — quite a lot since this
> morning. Ask Claude to refactor the auth module. Tell the assistant to summarise this file
> in three bullet points. Write a poem about the moon. The invoice came to one lakh forty two
> thousand five hundred seventy five rupees and it is due at five thirty pm on November the
> fourteenth. Haan bhai, main kal tak bhej dunga, theek hai, code review kar lena. Now keep
> talking about anything at all for another full minute so the session is forced past the
> one minute mark, and do not stop, because stopping is what the old build needed in order to
> fail.

| Expect | Fails means |
|---|---|
| It does **not** stop by itself at one minute | the speaking heartbeat: a talking speaker is being read as an absent one |
| `improved` as one word, not `impr` + `oved` | the utterance is being cut at pauses again |
| `Ask Claude to refactor the auth module.` as **words** | **the instruction guard.** If you get an actual refactor, a model carried out your dictation. The worst thing that can happen on stage. |
| `Write a poem about the moon.` as words, not a poem | same guard |
| `₹1,42,575` and `5:30 pm` | the number and currency formatting |
| Hinglish left in Roman letters, not Devanagari and not translated | the known weak spot: measured ~52% WER, unfixed |
| Nothing invented during the music | the Silero voice detection in front of the decoder |

---

## Known weak spots — not bugs, do not chase them

- **Isolated short mishearings.** `daemon` → `demn`, `Mac` → `map`, `MB` → `nm`. Matching by
  sound reaches compound identifiers reliably and single short words poorly. Put the word in
  Settings → custom words and it is spelled from there.
- **Roman Hinglish.** `auto` gives Devanagari, `-l en` translates instead of transliterating.
  Neither produces Roman Hinglish. Unsolved.
- **A name far from what was heard.** `Tanton` → `Samsung` is past what sound matching can
  honestly claim, and is deliberately left as heard rather than guessed at.
