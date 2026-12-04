# Dictation fixtures

Recordings in the user's own voice and real conditions, with what was actually said written
down beside them. This is the measuring stick: without it, a change to the decoder can only be
argued from an impression, and impressions are what made the dictation feel unsettled for weeks.

`jfk.wav`, which the old check script used, is a clean studio recording that Whisper was trained
on. It scores 0% word error rate under every setting and so distinguishes nothing.

## Recording the set

    node scripts/dictation-record.mjs

It reads `prompts.json`, shows one line at a time, records while you read it, and writes
`manifest.json` as it goes. Enter starts and stops a clip; `s` skips, `r` redoes, `q` saves and
quits part-way. Speak the way you normally dictate: same distance from the microphone, same
pace, no reading voice. A fixture set read carefully measures a kind of speech nobody uses.

The three `silence` clips have nothing said in them on purpose. They are how hallucination on
noise gets measured, which is the complaint about songs and invented sentences appearing in the
text, so they count as much as the spoken ones.

`prompts.json` is a starting set, not a fixed one. Lines you dictate often, names and terms that
get misheard, and the rooms you actually work in all belong in it. More fixtures make the number
mean more; thirty is enough to tell two decoders apart, a hundred is enough to trust a small gap.

## Measuring

    node scripts/dictation-wer.mjs                 # every config
    node scripts/dictation-wer.mjs --tag noisy     # one condition
    node scripts/dictation-wer.mjs --verbose       # what was heard, line by line

Three numbers come back per configuration:

- **WER** — word error rate, case and punctuation ignored. Did it hear the right words.
- **punctuation F1** — the right mark in the right place. Counting marks alone would flatter a
  model that sprays commas, so position is what is compared. Only meaningful while WER is low.
- **hallucinated on N non-speech** — words invented over the silence clips. This should be zero.

Per-clip times include loading the model from disk each run, so they are not what the app waits.
They compare configurations against each other, nothing more.

The recordings are the user's own voice and stay on this machine; `audio/` and `manifest.json`
are not committed.
