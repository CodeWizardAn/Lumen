# Third-party notices

Wiser is closed source, but parts of it were learned from open-source work. Where that work's licence asks for its
notice to travel with it, the notice is here. Nothing in this file is a claim on anyone else's code: where a design
was followed rather than copied, it says so.

## Handy

<https://github.com/cjpais/Handy> · MIT · commit `bd4b027`, read 13 November 2026.

Wiser's speech detection (`src/renderer/speechDetection.ts`) follows the shape of Handy's `SmoothedVad`: a voicing
test per frame, wrapped in an onset before speech counts, a pre-roll kept from before it, and a hangover after it
stops. The code is written fresh in TypeScript and the voicing test is our own (three bands and a zero-crossing
rate, where Handy uses the Earshot and Silero detectors), but the structure and the timings are theirs.

```
MIT License

Copyright (c) 2025 CJ Pais

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Clicky

<https://github.com/farzaa/clicky> · MIT. The overlay that follows the cursor began from Clicky's idea, credited in
the README since the first release.

## OpenWhispr

The rule that a dictated question is written down and never answered follows OpenWhispr's cleanup prompt (MIT).
