"""Does Wiser tell a follow-up from a new subject? (server/src/topicJudge.ts)

Each pair is asked as two typed questions on a fresh device, one after the other, the way the app asks them, and the
server's `continues` for the second says whether it was kept in the first one's conversation. A follow-up has to
continue; another subject has to start a new conversation, however soon it is asked.

Costs two answers and one topic check per pair on the server's free models. Run after deploying:

    python3 eval/topic_check.py                 # all pairs
    python3 eval/topic_check.py --only bernoulli
    python3 eval/topic_check.py --server http://localhost:8787
"""

import argparse
import json
import os
import time
import urllib.request
import uuid

SERVER = os.environ.get("WISER_EVAL_SERVER", "https://wiser-server.wiser-server.workers.dev")  # as eval/run.py

# (id, first question, second question, whether the second carries on the first)
PAIRS = [
    ("bernoulli", "How do I insert a table in Google Docs?", "What is Bernoulli's equation?", False),
    ("table-follow", "How do I insert a table in Google Docs?", "And how do I make it 3 by 3?", True),
    ("step-2", "Explain how binary search works, step by step.", "Explain step 2 again, slower.", True),
    ("pronoun", "What is a closure in JavaScript?", "Can you give me an example of it?", True),
    ("other-language", "How do I reverse a list in JavaScript?", "And in Python?", True),
    ("quick-switch", "How do I reverse a list in JavaScript?", "What's the capital of Australia?", False),
    ("hinglish-follow", "Photosynthesis kya hota hai?", "Isme chlorophyll ka kya role hai?", True),
    ("hinglish-new", "Photosynthesis kya hota hai?", "Mera WiFi bar bar disconnect kyun ho raha hai?", False),
    ("shorter", "Write a short email asking my manager for Friday off.", "Make it more formal.", True),
    ("screen-then-concept", "How do I turn on Do Not Disturb for an hour?", "Who invented the telephone?", False),
]


def ask(server, device, text):
    request = urllib.request.Request(
        f"{server}/v1/devices/{device}/ask",
        data=json.dumps({"text": text}).encode(),
        method="POST",
        headers={"content-type": "application/json", "user-agent": "wiser-eval"},
    )
    with urllib.request.urlopen(request, timeout=90) as response:
        return json.loads(response.read())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--server", default=SERVER)
    parser.add_argument("--only", default=None, help="run the pairs whose id contains this")
    args = parser.parse_args()
    pairs = [pair for pair in PAIRS if not args.only or args.only in pair[0]]
    right = 0
    for pair_id, first, second, carries_on in pairs:
        device = str(uuid.uuid4())
        try:
            ask(args.server, device, first)
            started = time.time()
            reply = ask(args.server, device, second)
        except Exception as error:  # a network or server failure is reported, not counted either way
            print(f"  ?  {pair_id}: could not ask ({error})")
            continue
        continues = reply.get("continues") is True
        ok = continues == carries_on
        right += ok
        said = "kept in the conversation" if continues else "started a new one"
        expected = "follow-up" if carries_on else "new subject"
        print(f"  {'✓' if ok else '✗'}  {pair_id}: {said} ({expected}), answered in {time.time() - started:.1f} s")
    print(f"\n{right} of {len(pairs)} right")


if __name__ == "__main__":
    main()
