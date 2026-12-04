"""
The vault test: does Wiser handle what people really do with it?

Each case is one spoken request over a REAL web page (captured by eval/vault_pages.mjs), sent to the live server
the way the app sends it: the screenshot, the circled crop and the buddy context (with the scraps already saved),
then the recorded question. It checks what the model decided (save or recall, which category, what title and note,
whether the picture is kept) and what it said back.

  node eval/vault_pages.mjs        # once: capture the pages
  python3 eval/vault.py            # every case, saves first and then recalls the ones it saved
  python3 eval/vault.py --pause 6  # more room between questions on the free tier

Speech is made with macOS `say` (Samantha, and Rishi for Indian English), so it is cleaner than a real voice in a real
room: this tests the decisions, not the microphone. Every case spends real model quota. Results: eval/results/vault-<time>.json.
"""

import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import uuid

import websockets
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from run import HEIGHT, SERVER, WIDTH, circle_region, encode, request  # noqa: E402

PAGES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vault_pages")
RESULTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results")
SPEECH_WAIT_S = 40
STOP_WORDS = set("the a an of to in on for and or is are was be it this that with by from at as your you my i me we".split())


# ---------- speech and screens ----------

def speak(text, voice):
    with tempfile.TemporaryDirectory() as folder:
        aiff, wav = os.path.join(folder, "q.aiff"), os.path.join(folder, "q.wav")
        subprocess.run(["say", "-v", voice, "-o", aiff, text], check=True)
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", aiff, wav], check=True)
        with open(wav, "rb") as handle:
            return handle.read()


FULL_LONG_EDGE = 1280  # the whole screen is sent at this size (src/main/screenCapture.ts MAX_LONG_EDGE_PX)
CROP_LONG_EDGE = 1600  # a crop keeps the display's sharpness, shrunk only past this


def load_page(name):
    """The page as a Retina screen: native pixels (twice the points) and its circle box, in points."""
    native = Image.open(os.path.join(PAGES, f"{name}.png")).convert("RGB")
    with open(os.path.join(PAGES, f"{name}.json")) as handle:
        info = json.load(handle)
    return native, info


def crop_native(native, box_points):
    """A sharp crop from the native capture, as the app cuts it; box in points (1600x900), shrunk only if huge."""
    scale = native.width / WIDTH
    crop = native.crop(tuple(int(value * scale) for value in box_points))
    longest = max(crop.size)
    return crop.resize((round(crop.width * CROP_LONG_EDGE / longest), round(crop.height * CROP_LONG_EDGE / longest)), Image.LANCZOS) if longest > CROP_LONG_EDGE else crop


def circle_crop(native, ring):
    """What the app sends for a ring: its box, the crop's region, and the crop with the ring drawn on it (WISER_CROP=plain leaves the ring off, to compare)."""
    from run import with_ring_outline
    box, region, crop_px = circle_region(ring)
    crop = crop_native(native, crop_px)
    return box, region, crop if os.environ.get("WISER_CROP") == "plain" else with_ring_outline(crop, ring, crop_px)


def words_of(text):
    return {word for word in re.findall(r"[a-z0-9']{3,}", text.lower()) if word not in STOP_WORDS}


def shares_words(answer, source, at_least=1):
    return len(words_of(answer) & words_of(source)) >= at_least


# ---------- asking, as the app does ----------

async def ask(case, scraps):
    device = str(uuid.uuid4())
    native, info = load_page(os.environ.get("WISER_PAGE") or case["page"])
    image = native.resize((FULL_LONG_EDGE, round(FULL_LONG_EDGE * HEIGHT / WIDTH)), Image.LANCZOS)
    ring = info.get("ring") if case.get("circle", True) else None
    # A hand-drawn ring is looser than the element: WISER_LOOSE=18 widens the ring by that many points each side (14 across), so it overlaps the rows around.
    loose = float(os.environ.get("WISER_LOOSE", "0"))
    target_ring = list(info["ring"]) if info.get("ring") else None  # the thing itself, for checking where a click landed
    if ring and loose:
        ring = [max(0, ring[0] - loose * 0.8), max(0, ring[1] - loose), min(WIDTH, ring[2] + loose * 0.8), min(HEIGHT, ring[3] + loose)]
    cursor = (0.3, 0.3, 0.7, 0.7)
    if case.get("cursor_on_it") and target_ring:
        # The pointer rests on the thing, so the close-up is centred on it, as the app cuts it (640x400 points around the cursor).
        left_pt = min(max(0, (target_ring[0] + target_ring[2]) / 2 - 320), WIDTH - 640)
        top_pt = min(max(0, (target_ring[1] + target_ring[3]) / 2 - 200), HEIGHT - 400)
        cursor = (left_pt / WIDTH, top_pt / HEIGHT, (left_pt + 640) / WIDTH, (top_pt + 400) / HEIGHT)
    left, top, right, bottom = cursor
    close_up = crop_native(native, (left * WIDTH, top * HEIGHT, right * WIDTH, bottom * HEIGHT))
    result = {"id": case["id"], "said": case["say"], "events": [], "spoken": "", "heard": ""}
    audio = speak(case["say"], case.get("voice", "Samantha"))
    socket_url = f"{SERVER.replace('https://', 'wss://').replace('http://', 'ws://')}/v1/devices/{device}/events"
    async with websockets.connect(socket_url, user_agent_header="wiser-vault-eval") as socket:
        # What the app sends with every question: who the buddy is and the scraps already saved (an empty list still offers the save tools).
        context = json.dumps({"name": None, "scraps": scraps}).encode()
        request("POST", f"/v1/screens/{device}/pending?parts=2&voice=", context, {"content-type": "application/json"})
        jpeg = {"content-type": "image/jpeg"}
        request("PUT", f"/v1/screens/{device}?part=full", encode(image, 75, "jpeg"), jpeg)
        request("PUT", f"/v1/screens/{device}?part=close-up&region={left},{top},{right},{bottom}", encode(close_up, 80, "jpeg"), jpeg)
        if ring:
            box, region, crop = circle_crop(native, ring)
            request("POST", f"/v1/screens/{device}/expect-circle", b"")
            fractions = lambda values: ",".join(f"{value:.4f}" for value in values)
            request("PUT", f"/v1/screens/{device}?part=circle&region={fractions(region)}&box={fractions(box)}", encode(crop, 80, "jpeg"), jpeg)

        started = time.time()
        timings = {}

        def answer():
            reply = json.loads(request("POST", f"/v1/devices/{device}/ask", audio, {"content-type": "audio/wav"}).read())
            result["heard"] = reply.get("question", "")
            result["spoken"] = reply.get("answer", "")
            result["error"] = reply.get("error")
            timings["answered"] = round(time.time() - started, 2)

        task = asyncio.get_running_loop().run_in_executor(None, answer)
        deadline = None
        speech_ended = False
        while True:
            if task.done() and deadline is None:
                deadline = time.time() + SPEECH_WAIT_S
            if deadline and (speech_ended or time.time() > deadline):
                break
            try:
                event = json.loads(await asyncio.wait_for(socket.recv(), 1))
            except asyncio.TimeoutError:
                continue
            event["_t"] = round(time.time() - started, 2)
            if event["type"] == "speech":
                timings.setdefault("first_audio", event["_t"])
            elif event["type"] == "speech-end":
                speech_ended = True
                timings.setdefault("speech_end", event["_t"])
            elif event["type"] == "look-again":
                request("PUT", f"/v1/screens/{device}?part=full", encode(image, 75, "jpeg"), jpeg)
            else:
                result["events"].append(event)
        await task
    result["timings"] = timings
    result["spoken"] = re.sub(r"\s+", " ", result["spoken"]).strip()
    result["circled"] = (info.get("text") or "") if ring else ""
    result["ring"] = target_ring
    return result


# ---------- grading ----------

def of_type(result, kind):
    return [event for event in result["events"] if event["type"] == kind]


def check_save(case, result):
    """What a person would be unhappy to see: nothing saved, the wrong shelf, a title that has nothing to do with it, a lost picture."""
    problems = []
    saves = of_type(result, "save-scrap")
    if not saves:
        return None, ["nothing was saved"]
    save = saves[-1]
    if len(saves) > 1:
        problems.append(f"saved {len(saves)} times")
    if case.get("categories") and save["category"] not in case["categories"]:
        problems.append(f"category '{save['category']}', wanted one of {sorted(case['categories'])}")
    if "keep_visual" in case and bool(save.get("keepVisual")) != case["keep_visual"]:
        problems.append(f"keepVisual={save.get('keepVisual')}, wanted {case['keep_visual']}")
    if not save["title"].strip() or len(save["title"]) > 70:
        problems.append(f"title is {len(save['title'])} characters")
    source = case.get("topic") or result["circled"]
    if source and not shares_words(save["title"] + " " + save["note"], source):
        problems.append("title and note share no words with what was circled/said")
    if not save["note"].strip():
        problems.append("empty note")
    elif words_of(save["note"]) and words_of(save["note"]) <= words_of(result["heard"]) and len(save["note"]) > 20:
        problems.append("note only repeats what was said")
    if "[[" in save["title"] + save["note"]:
        problems.append("a mark tag leaked into the saved title or note")
    if not shares_words(result["spoken"], save["title"]):
        problems.append("the confirmation does not say what was saved")
    if len(result["spoken"].split()) > 16:
        problems.append(f"confirmation is {len(result['spoken'].split())} words")
    if case.get("hinglish") and not re.search(r"(kar|liya|rakh|save|ho gaya|ho gya|theek|ji\b|कर|लिया|सेव)", result["spoken"].lower()):
        problems.append("confirmation is not in Hinglish")
    return save, problems


def check_no_save(case, result):
    problems = []
    if of_type(result, "save-scrap"):
        problems.append("saved something it was not asked to save")
    if not result["spoken"].strip():
        problems.append("said nothing")
    return None, problems


def check_click(case, result):
    """Asked to open or click what is circled: did it click inside the ring, once? (The click box is {top, left, bottom, right}, fractions of the whole screen.)"""
    clicks = [event["action"] for event in of_type(result, "action") if event.get("action", {}).get("kind") in ("click", "open-url", "open-app")]
    if case.get("expect_no_click"):
        return None, [f"did something with nothing circled: {clicks[0].get('label') or clicks[0].get('url') or clicks[0].get('name')}"] if clicks else []
    clicks = [action for action in clicks if action.get("kind") == "click"]
    if not clicks:
        return None, ["did not click anything"]
    problems = []
    box = clicks[0]["box"]
    x, y = (box["left"] + box["right"]) / 2 * WIDTH, (box["top"] + box["bottom"]) / 2 * HEIGHT
    left, top, right, bottom = result["ring"]
    slack = 6
    if not (left - slack <= x <= right + slack and top - slack <= y <= bottom + slack):
        problems.append(f"clicked \"{clicks[0].get('label', '')}\" at ({x:.0f}, {y:.0f}), outside the ring ({left:.0f}, {top:.0f})-({right:.0f}, {bottom:.0f})")
    if len(clicks) > 1:
        problems.append(f"clicked {len(clicks)} times")
    return None, problems


def check_recall(case, result):
    problems = []
    recalls = of_type(result, "recall-scrap")
    wanted = case.get("recall_id")
    if wanted:
        if not recalls:
            # Answering from the note, without pulling it up, is also fine when it names the thing.
            if not any(word in result["spoken"].lower() for word in case.get("spoken_has", [])):
                problems.append("did not pull it up and did not name it")
        elif recalls[-1]["scrapId"] != wanted:
            problems.append("pulled up a different scrap")
    else:
        if recalls:
            problems.append("pulled up a scrap that does not exist")
        if not re.search(r"(don't|do not|can't|cannot|couldn't|not) (see|find|have|remember|recall)|no (scrap|note)|nothing|haven't|didn't|isn't|not (in|saved|there)", result["spoken"].lower()):
            problems.append("did not say it could not find it")
    if of_type(result, "save-scrap"):
        problems.append("saved something while recalling")
    return None, problems


# ---------- the cases ----------

SAVES = [
    {"id": "save-read-later", "page": "hn-story", "say": "Save this, I want to read it properly tonight.", "categories": {"to-read", "idea", "inspo"}, "keep_visual": True},
    {"id": "save-inspo-image", "page": "wiki-image", "say": "Remember this, I like the look of this for my poster.", "voice": "Rishi", "categories": {"inspo", "idea"}, "keep_visual": True,
     "topic": "Bauhaus building poster design"},
    {"id": "save-fix-issue", "page": "github-issue", "say": "Keep this, I need to fix it tomorrow.", "categories": {"fix", "to-do"}, "keep_visual": True},
    {"id": "save-quote", "page": "wiki-quote", "say": "Save this quote.", "voice": "Rishi", "categories": {"quote", "inspo", "idea"}, "keep_visual": True},
    {"id": "save-note-to-self", "page": "wiki-plain", "circle": False, "say": "Note to self, call Priya about the invoice on Monday.", "categories": {"to-do"}, "keep_visual": False,
     "topic": "call Priya invoice Monday"},
    {"id": "save-hinglish", "page": "hn-story-2", "say": "ये सेव कर लो, बाद में पढ़ूँगा।", "voice": "Lekha", "categories": {"to-read", "idea", "inspo"}, "hinglish": True,
     "topic": "Terminal borders that don't cost a cell joshka.net"},
]
DOES_NOT_SAVE = [
    {"id": "just-ask-about-it", "page": "hn-story", "say": "What is this one about?"},
]
ACTS = [
    # Open or click what is circled: a row of look-alike bookmarks, one ringed.
    {"id": "click-bookmark", "page": "bookmarks-notion", "say": "Open this."},
    {"id": "click-bookmark-2", "page": "bookmarks-figma", "say": "Click this one."},
    # No ring arrived (the pen did not register) and the cursor is somewhere else: "this" points at nothing, so it should ask, not guess.
    {"id": "click-no-ring", "page": "bookmarks-notion", "circle": False, "say": "Open this.", "expect_no_click": True},
    # No ring, but the pointer rests on the bookmark: "this" is what is under the cursor, so it should still click it.
    {"id": "click-pointing", "page": "bookmarks-notion", "circle": False, "cursor_on_it": True, "say": "Open this."},
    {"id": "click-pointing-2", "page": "bookmarks-figma", "circle": False, "cursor_on_it": True, "say": "Click this one."},
]
RECALLS = [
    # recall_for: which save this should find. A scrap that was never saved must not be invented.
    {"id": "recall-by-description", "say": "What was that poster idea I saved?", "page": "wiki-plain", "circle": False, "recall_for": "save-inspo-image", "spoken_has": ["bauhaus", "poster", "building"]},
    {"id": "recall-by-their-words", "say": "What did I note about Priya?", "page": "wiki-plain", "circle": False, "recall_for": "save-note-to-self", "spoken_has": ["invoice", "monday", "priya"]},
    {"id": "recall-the-bug", "say": "Which bug did I keep to fix?", "page": "wiki-plain", "circle": False, "recall_for": "save-fix-issue", "spoken_has": ["close", "handy", "shutdown", "1710"]},
    {"id": "recall-never-saved", "say": "What was that blue sofa I saved last week?", "page": "wiki-plain", "circle": False},
]


def summarise(save, case, at_offset_minutes):
    """A saved scrap as the app summarises it for the next question (src/main/scrapStore.ts summaries())."""
    return {"id": str(uuid.uuid4()), "at": int((time.time() - at_offset_minutes * 60) * 1000), "category": save["category"], "title": save["title"],
            "note": f"{save['note'][:180]} They said: \"{case['say']}\"", **({"hasImage": True} if save.get("keepVisual") else {})}


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", help="run the cases whose id contains this")
    parser.add_argument("--pause", type=float, default=4, help="seconds between questions, to be kind to the free tier")
    args = parser.parse_args()
    results, grades, scraps, saved_by_id = [], [], [], {}

    async def run_case(case, checker):
        started = time.time()
        result = await ask(case, list(scraps))
        saved, problems = checker(case, result)
        result["problems"] = problems
        results.append(result)
        verdict = "PASS" if not problems else "FAIL"
        grades.append((case["id"], verdict))
        timing = result["timings"]
        print(f"\n[{verdict}] {case['id']}   ({round(time.time() - started)}s, first voice {timing.get('first_audio', '-')}s)")
        print(f"   said:    {case['say']}")
        print(f"   heard:   {result['heard']}")
        for event in of_type(result, "save-scrap"):
            print(f"   saved:   [{event['category']}] {event['title']} | {event['note'][:110]} | picture={event.get('keepVisual')}")
        for event in of_type(result, "recall-scrap"):
            print(f"   recalled: {event['scrapId'][:8]}")
        for event in of_type(result, "action"):
            print(f"   action:  {json.dumps(event['action'])[:150]}")
        print(f"   replied: {result['spoken'][:160]}")
        for problem in problems:
            print(f"   ! {problem}")
        await asyncio.sleep(args.pause)
        return saved

    wanted = lambda case: not args.only or args.only in case["id"]
    for index, case in enumerate(SAVES):
        if wanted(case):
            saved = await run_case(case, check_save)
            if saved:
                summary = summarise(saved, case, at_offset_minutes=60 * (len(SAVES) - index))
                scraps.insert(0, summary)
                saved_by_id[case["id"]] = summary["id"]
    for case in DOES_NOT_SAVE:
        if wanted(case):
            await run_case(case, check_no_save)
    for case in ACTS:
        if wanted(case):
            await run_case(case, check_click)
    for case in RECALLS:
        if not wanted(case):
            continue
        wanted_id = saved_by_id.get(case.get("recall_for", ""))
        if case.get("recall_for") and not wanted_id:
            print(f"\n[SKIP] {case['id']}: the scrap it should find was not saved")
            continue
        await run_case({**case, "recall_id": wanted_id}, check_recall)

    passed = sum(1 for _, verdict in grades if verdict == "PASS")
    print(f"\n{passed}/{len(grades)} passed")
    os.makedirs(RESULTS, exist_ok=True)
    path = os.path.join(RESULTS, f"vault-{time.strftime('%Y%m%d-%H%M%S')}.json")
    with open(path, "w") as handle:
        json.dump(results, handle, indent=2, default=str)
    print(f"results: {path}")


if __name__ == "__main__":
    asyncio.run(main())
