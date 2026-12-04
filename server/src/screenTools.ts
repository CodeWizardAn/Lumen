import { repairLatexEscapes, SHOW_CARD_PARAMETERS, toAnswerCard } from './answerCards'
import { MAX_MARKS_PER_ANSWER, type GuideStep, type ScreenEventBody, type ScreenMark, type ScreenMarkKind } from './screenMarks'
import { SHOW_VISUAL_PARAMETERS, SHOW_VISUAL_TOOL } from './visuals'

/**
 * What Wiser can do on the user's computer, as native tools (function calling)
 * rather than tags in the spoken text: the model talks in its message and acts
 * through tool calls, so actions arrive as checked JSON and nothing it does can
 * leak into what is spoken.
 *
 * Each call becomes one event for the app, which runs them in order, one at a
 * time (select some text, then press Cmd+B). Boxes are [ymin, xmin, ymax, xmax]
 * on the whole-screen image, 0-1000, like screen marks.
 */

/** A chain longer than this is the model looping, not a task. */
export const MAX_ACTIONS_PER_ANSWER = 12
/** Model turns per answer: each turn after the first continues a chain after its last step was done. */
export const MAX_TOOL_ROUNDS = 5
/** A plan they pressed Go on is several tasks in a row, across apps: more room, still bounded. */
export const PLAN_RUN_MAX_ACTIONS = 40
export const PLAN_RUN_MAX_TOOL_ROUNDS = 16
/** A plan longer than this is better split into two. */
export const MAX_PLAN_STEPS = 8
/**
 * What the model hears back after each call. The app does the step and nothing comes back, so it's
 * optimistic; it lets the model go on to the next step of a chain instead of stopping at the first.
 */
/** Read by the server itself: the model gets the list of every save they have, and nothing reaches their screen. */
export const LOOK_THROUGH_SAVES_TOOL = 'look_through_saves'
export const RECALL_CONVERSATION_TOOL = 'recall_conversation'
/** Read a Wikipedia article before answering a question about the world (wikipedia.ts); done on the server. */
export const LOOK_UP_TOOL = 'look_up'
/**
 * A walkthrough: Wiser lights up the real control on their screen, says one line, and waits for their click; the app
 * then sends their new screen for the next step (directQuestions.ts). Nothing is pressed for them. See
 * docs/walkthrough-design.md.
 */
export const GUIDE_STEP_TOOL = 'guide_step'
export const GUIDE_DONE_TOOL = 'guide_done'
export const GUIDE_TOOLS = new Set([GUIDE_STEP_TOOL, GUIDE_DONE_TOOL])
/** A step number past this is the model counting wrong, not a task: it is shown as this. */
export const MAX_GUIDE_STEPS = 30

export const TOOL_DONE_RESULT =
  "Sent to the user's screen. The next message is their screen now: compare it with what they asked. Not finished yet: call the next step from what you see there. It didn't take (nothing changed, or the wrong thing did): try one other way. Finished: say so now in a few words, naming only what this screen shows (\"Liked it\", \"It's open\"), because in the turn you acted you only said what you were doing. Never say it worked when this screen doesn't show it."
/**
 * Asked for after the last round of steps an answer may take: the look after them would otherwise go unread, and the
 * answer ended on "doing it" with nobody saying whether it worked. This turn may not act, only report.
 */
export const LAST_LOOK_REQUEST =
  "(That was the last step you can take in this answer. Look at my screen now and tell me in one or two short sentences whether what I asked for is done, naming only what you can see. If it isn't, say plainly what's left or what went wrong. Don't call any tools.)"
/** A request whose tools stay defined for the steps already taken, but which may only speak. */
export const SPEAK_ONLY = 'speak-only'
/** Calls after which the screen looks different, so Wiser takes a fresh look before its next step. */
export const SCREEN_CHANGING_TOOLS = new Set([
  'click',
  'press_in_page',
  'press_control',
  'press_on_screen',
  'switch_tab',
  'type_text',
  'replace_text',
  'select_text',
  'press_keys',
  'write_code',
  'open_url',
  'open_app',
  'scroll',
  'new_tab',
  // Changes nothing, but earns the same fresh screenshot: that is the whole point of it.
  'look_again'
])

/**
 * A step exactly like one already done in this answer, on a screen exactly like the one it was done on: the same tool,
 * the same arguments, and everything the Mac could name on the screen the same (the screen map's list). Doing it again
 * can't give a different result, and some steps undo themselves when repeated (a toggle, a second Submit). On 25 Nov
 * the same 223 characters of code were written into an editor three times in one answer.
 *
 * The screen is part of it because the same step on a changed screen is a different step: scrolling down again,
 * pressing Next on the wizard's next page, or #12 on a new map. With no map there is no telling, so nothing counts.
 * Counted in call order, so the place that runs the steps and the place that reports on them agree on which is which.
 */
export class StepRepeats {
  private readonly seen = new Map<string, number>()

  /** Whether this call repeats an earlier one on the same screen (and it is remembered either way). */
  isRepeat(name: string, rawArguments: string, screen: string | null): boolean {
    // write_code replaces the whole editor: the same code written again can only give the same editor, whatever the
    // screen looks like now (on 25 Nov the first write changed the screen, so the second didn't count as a repeat).
    const onScreen = name === 'write_code' ? 'any screen' : screen
    if (onScreen === null || !SCREEN_CHANGING_TOOLS.has(name) || name === 'look_again') return false
    let canonical = rawArguments.trim()
    try {
      canonical = JSON.stringify(JSON.parse(rawArguments || '{}'))
    } catch {
      // Unreadable arguments are compared as written.
    }
    const key = `${name}\u0000${canonical}\u0000${fingerprint(onScreen)}`
    const times = this.seen.get(key) ?? 0
    this.seen.set(key, times + 1)
    return times > 0
  }
}

/** A short stand-in for a long text (the screen map's list), to tell two screens apart. */
function fingerprint(text: string): string {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619)
  return `${text.length}:${(hash >>> 0).toString(36)}`
}

/** What the model is told about a step it had already done exactly so: a fact, so its next move is decided on it. */
export const REPEATED_STEP_RESULT =
  'Not done again: you already did exactly this earlier in this answer, on this same screen, and doing the same thing again cannot give a different result. Look at their screen as it is now: if what they asked for is done, say so; if not, either try something different or tell them in a sentence what is in the way.'

/** Rounds in a row that may leave the screen as it was before Wiser stops trying (the third ends the answer). */
export const MAX_ROUNDS_THAT_CHANGE_NOTHING = 3

/** Told with a step's result when everything on their screen is exactly as before it: a fact, and what follows from it. */
export function unchangedScreenNote(roundsInARow: number): string {
  return roundsInARow >= MAX_ROUNDS_THAT_CHANGE_NOTHING - 1
    ? `Their screen is exactly as it was before: that is ${roundsInARow} rounds of steps in a row that changed nothing. Stop acting now and tell them in a sentence what you tried and what seems to be in the way.`
    : 'Their screen is exactly as it was before this step: it changed nothing they can see.'
}

const BOX = {
  type: 'array',
  items: { type: 'number' },
  minItems: 4,
  maxItems: 4,
  description: '[ymin, xmin, ymax, xmax] on the whole-screen image (the first one), each 0-1000, tight around it.'
}

/** A thing on the screen map by its number; its box is the Mac's measurement (screenMap.ts). */
const ITEM = {
  type: 'integer',
  description: 'Its number on the list of what is on their screen, when it is there: its place is measured, so this is exact. Then leave out box.'
}

/** The measured box of thing #n on the current screen map; no map, no box. */
export type BoxOfItem = (id: unknown) => Box | null
const NO_MAP: BoxOfItem = () => null

/**
 * Offered on every press: the model, which can see what the step does, decides whether it needs their yes. A list of
 * risky words can't know that "Post" publishes, that "Confirm" pays, or that "Delete draft" is harmless.
 */
const ASK_FIRST = {
  ask_first: {
    type: 'string',
    description:
      'Only when this step sends, posts, publishes, pays, buys, books, transfers, deletes or otherwise cannot be taken back: the short yes-or-no question to ask them first, naming what and who, e.g. "Send the email to Rahul now?" or "Pay ₹1,240 for this cab?". Say the same question out loud. Nothing happens until they answer yes. Leave it out for every other step.'
  }
}

function tool(name: string, description: string, properties: Record<string, unknown>, required: string[]): Record<string, unknown> {
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } }
}

/** OpenAI-style tool definitions, sent with every answer request. */
export const SCREEN_TOOLS = [
  tool(
    'click',
    'Click an icon, button, link, or visual control: like/heart on X, notification bell on LinkedIn, bookmark star/icon, play/pause, close button, avatar, or canvas control. Used whenever an element has no readable text for press_in_page / press_on_screen or is an icon. Give its number (item) on the list of what is on their screen; only for something not on that list, its tight box, [ymin, xmin, ymax, xmax] 0-1000 on the whole-screen image.',
    {
      item: ITEM,
      box: BOX,
      label: { type: 'string', description: 'What the icon or visual element is (e.g. "like / heart icon", "notification bell", "Progate bookmark icon", "search icon").' },
      double: { type: 'boolean', description: 'Double click (e.g. to open a file on desktop).' },
      ...ASK_FIRST
    },
    ['label']
  ),
  tool(
    'switch_tab',
    'Switch to another tab ALREADY OPEN in their browser (from the list of open tabs provided), named by what that page is called or the site it is from ("X", "x.com", "the Progate one", "Gmail"). Tabs are not part of any page, so this is only to switch between tabs that already exist. NEVER use switch_tab to open a new tab, create a tab, or open an unopened site — use new_tab, open_url, or press_keys cmd+t instead.',
    { text: { type: 'string', description: 'Part of the tab\'s title or its address.' } },
    ['text']
  ),
  tool(
    'press_in_page',
    'Press a button, link or clickable control on a web page by the words written on it ("Download", "Sign in", "Publish", "Like", "React Like"). Finds the control in the page DOM, scrolls it into view even if it is currently off-screen or below the viewport fold, and clicks it.',
    { text: { type: 'string', description: 'The words on the thing to press, exactly as they appear.' }, ...ASK_FIRST },
    ['text']
  ),
  tool(
    'press_control',
    'Press a control belonging to the app itself rather than to a web page: a toolbar button, a sidebar row, a browser tab\'s own buttons, a dialog\'s buttons, a menu item ("Share", "New Folder", "Save", "Mute tab", "Export…"). The app is asked for the control of that name and that control presses itself, so this is exact where pointing at the screenshot was a guess. Use it in Mac apps (Finder, Notes, Mail, System Settings, Xcode) and for the browser\'s own buttons; use press_in_page for anything inside a web page. If nothing of that name is there, you are told what the window does have, so ask again by one of those names.',
    { text: { type: 'string', description: 'What the app calls the control, exactly as it reads.' }, ...ASK_FIRST },
    ['text']
  ),
  tool(
    'press_on_screen',
    'The last resort, for a canvas: something you can READ on screen but that neither the page nor the app will press by name — Figma, Photoshop, a PDF, a slide, a drawing, a video player, a shared screen. macOS reads the screen itself and returns where those exact words are, and Wiser presses that place. You give words, never a position: the screen supplies the position. Use the words exactly as they are written, and only after press_in_page (in a browser) or press_control (in an app) has failed, because asking the page or the app is surer than reading a picture of it.',
    { text: { type: 'string', description: 'The words as they are written on screen, exactly.' }, ...ASK_FIRST },
    ['text']
  ),
  tool('type_text', 'Type new text at the cursor (or into the field just clicked).', { text: { type: 'string' } }, ['text']),
  tool(
    'replace_text',
    'Change text that is already on screen: finds it and types the new text over it.',
    {
      find: { type: 'string', description: 'The existing text, exactly as on screen; a piece that appears only once unless replacing everywhere.' },
      replace_with: { type: 'string' },
      everywhere: { type: 'boolean', description: 'Every occurrence, e.g. renaming a name used throughout.' },
      // Given a box, the app clicks there instead of searching, which is surer. Not required: the model can't always
      // point at the text (it may be scrolled off, or the box would be a guess), and the search still works without it.
      text_box: { ...BOX, description: `Where that existing text is now. ${BOX.description} Leave out if unsure.` }
    },
    ['find', 'replace_with']
  ),
  tool(
    'select_text',
    'Select text already on screen, e.g. before formatting it with press_keys.',
    { find: { type: 'string', description: 'The text, exactly as on screen.' } },
    ['find']
  ),
  tool(
    'press_keys',
    'Press a key or shortcut in the focused app: "cmd+b" bold, "cmd+i", "cmd+shift+." bigger font (Google Docs), "cmd+=" zoom in, "enter", "cmd+z" undo. Write cmd for Command/Ctrl.',
    { keys: { type: 'string' }, ...ASK_FIRST },
    ['keys']
  ),
  tool(
    'write_code',
    'Replace everything in a code editor on screen with complete code (include the starter code with the solution filled in).',
    { code: { type: 'string' }, editor_box: BOX },
    ['code', 'editor_box']
  ),
  tool(
    'open_url',
    'Open a web page in the browser. This is how any site is opened: LinkedIn, Classroom, YouTube, Gmail, GitHub, a doc they name. Always this, never by looking for its bookmark, tab or icon on the screen.',
    { url: { type: 'string', description: 'A full https:// address or website domain.' } },
    ['url']
  ),
  tool(
    'scroll',
    'Scroll the active web page or window: "down" to see content below the viewport (e.g. a like button, comment button, reactions, post footer, comments, or bottom of article), "up" to scroll up, "top" to jump to top, "bottom" to jump to bottom.',
    {
      direction: {
        type: 'string',
        enum: ['down', 'up', 'top', 'bottom'],
        description: 'Direction to scroll: "down" (default), "up", "top", or "bottom".'
      },
      amount: {
        type: 'string',
        enum: ['page', 'half', 'line'],
        description: 'How far to scroll: "page" (default), "half", or "line".'
      }
    },
    ['direction']
  ),
  tool(
    'new_tab',
    'Open a new tab in the browser, optionally navigating to a URL. Use when asked to "open a new tab", "open a tab", "new tab", or to open a website in a new tab (e.g. "open LinkedIn in a new tab").',
    { url: { type: 'string', description: 'Optional web address or domain (https://...) to open in the new tab.' } },
    []
  ),
  tool(
    'look_again',
    'Take another look at their screen, once whatever you just did has finished. Use this when the screen you were given is not yet the one you need: a page still loading, a tab mid-switch, a panel still opening. Never tell them to wait and never ask them to try again while you still have a look left: looking is your job, not theirs.',
    {},
    []
  ),
  tool(
    'open_app',
    'Open an app on their computer, or switch to it if it is already open. Optionally specify a file, project or folder to open inside it.',
    {
      name: { type: 'string', description: 'The app\'s name, e.g. "Canva", "Visual Studio Code", "Notes".' },
      target: { type: 'string', description: 'Optional project, folder or file name or path to open in the app, e.g. "ui-test", "~/dev/my-project", "notes.md".' }
    },
    ['name']
  ),
  tool(
    'organize_folder',
    'Sort the loose files in one of their folders into subfolders by kind (Images, PDFs, Installers...). Shows them the plan on a card; nothing moves until they confirm.',
    { folder: { type: 'string', enum: ['downloads', 'desktop', 'documents'] } },
    ['folder']
  ),
  tool(
    'annotate_screen',
    'Draw on their screen with a pen, one stroke after another: circle a region, underline a term or line, point an arrow at something with a short note at its tail, or write a handwritten note beside it. For marking up a diagram, problem, chart, code or layout.',
    {
      say: {
        type: 'string',
        description:
          'What you say out loud while you mark: 1-3 short sentences that explain what the marks show, in their language. Never a description of the strokes ("I circled it"). Spoken only if you have not already spoken in this response.'
      },
      marks: {
        type: 'array',
        description: `The strokes, in the order to draw them (at most ${MAX_MARKS_PER_ANSWER}).`,
        maxItems: MAX_MARKS_PER_ANSWER,
        items: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['circle', 'underline', 'arrow', 'note'],
              description: 'circle: a ring around it. underline: a pen line under a term or line. arrow: points at it, label written at the tail. note: handwritten label beside it.'
            },
            item: ITEM,
            box: BOX,
            label: {
              type: 'string',
              description: 'Names the thing, under 25 characters: "hypotenuse", "opp = 4", "sin θ = 4/5", "null here", "8px, too tight". May be empty for an underline.'
            },
            tone: { type: 'string', enum: ['mistake'], description: 'Only for a mistake or bug: drawn in red.' }
          },
          required: ['kind', 'label']
        }
      }
    },
    ['say', 'marks']
  ),
  tool(
    GUIDE_STEP_TOOL,
    'Walk them through it on their own screen, one step at a time, when they want to do it themselves: they ask how to do something, where something is, or to be shown or walked through ("how do I export this", "where are the cookie settings", "show me how to freeze the top row"). Light up the one control they should use next, the one they can use on the screen as it is now, and say one short line naming it and where it is. Nothing is pressed for them: Wiser waits for their click, then shows you their screen again for the next step. Never for something they asked you to do for them, and not when the whole answer is a shortcut or one sentence: then just say it.',
    {
      say: {
        type: 'string',
        description:
          'The one line you say for this step, under 12 words, naming the control as it reads and where it is: "Open the File menu, top left", "Now pick Export". In their language. No question or offer after it. Spoken only if you have not already spoken in this response.'
      },
      item: ITEM,
      box: BOX,
      label: { type: 'string', description: 'The control as it reads on screen, 1 to 4 words ("File", "Export…", "Do Not Disturb"); shown beside the light.' },
      step: { type: 'integer', description: 'This step\'s number, from 1, counting on from the steps already done.' },
      of: { type: 'integer', description: 'About how many steps the whole task takes, your best estimate.' },
      caution: {
        type: 'boolean',
        description: 'True only when this control sends, posts, publishes, pays, buys, books, transfers or deletes, or otherwise cannot be taken back: it is lit in red, and your line says plainly what it will do.'
      },
      new_task: {
        type: 'boolean',
        description: 'True only when a walkthrough is already going on and they have asked how to do something else: this is the first step of the new one.'
      },
      then: {
        type: 'string',
        description:
          'The control they will most likely use right after this one, exactly as it will read on the screen this step opens (after "Insert": "Table"; after "File": "Export…"), so it lights the moment they click. Leave it out when you cannot tell, when this is the last step, or when that next control sends, pays, deletes or cannot be taken back.'
      }
    },
    ['say', 'label', 'step']
  ),
  tool(
    GUIDE_DONE_TOOL,
    'End a walkthrough once their screen shows that what they wanted is done: one short line saying it is done, naming what the screen shows ("That\'s it, Do Not Disturb is on for an hour").',
    { say: { type: 'string', description: 'The line you say, naming only what this screen shows. Spoken only if you have not already spoken in this response.' } },
    ['say']
  ),
  tool(
    'propose_plan',
    'Only for a task that moves between apps ("put these invoices in my sheet and email Rahul the total"): show them the plan on a card first, and do nothing yet. They press Go to have you do it. Never for fixing code or for steps in the one app they are in: just do those.',
    {
      title: { type: 'string', description: 'The task in a few words, e.g. "Invoices into Sheets, then email Rahul".' },
      steps: {
        type: 'array',
        items: { type: 'string' },
        minItems: 2,
        maxItems: MAX_PLAN_STEPS,
        description: 'Each step as a short line they can check, in order, naming the app: "Copy the 5 line items from the PDF", "Paste them into the Invoices sheet", "Email Rahul the total in Gmail".'
      }
    },
    ['title', 'steps']
  ),
  {
    type: 'function',
    function: {
      name: 'show_card',
      description:
        'Show a card next to their cursor with the answer in the shape that helps: worked steps, a table, a chart, a draft to insert, a before/after change to apply, or notes and flashcards. They can copy, export, insert or apply it.',
      parameters: SHOW_CARD_PARAMETERS
    }
  },
  tool(
    'save_scrap',
    "Save what they circled, are looking at, or just said into their personal second-brain scrapbook ('save this', 'remember this idea', 'note to self', 'keep this inspo'). Zero folders — pick the single best category.",
    {
      category: {
        type: 'string',
        enum: ['idea', 'inspo', 'to-read', 'to-do', 'fix', 'quote'],
        description: 'Best matching bucket: idea, inspo, to-read, to-do, fix, or quote.'
      },
      title: { type: 'string', description: 'Short punchy title (3 to 7 words).' },
      note: {
        type: 'string',
        description:
          "Your take, in your own words, 2 or 3 short sentences: what they were getting at and what it's about on screen (the article, post, product or error, by name); if it connects to something in their saved scraps, say which in a few words; and, only when there's a real one, one angle they might have missed. Not a copy of their words: the app keeps those word for word, and their voice."
      },
      keep_visual: {
        type: 'boolean',
        description:
          'True whenever what they save is on their screen, circled or not (a page or article to read later, a post, an image, a product, a snippet): the app keeps a picture of it. False only for a thought they just said that is not about the screen.'
      }
    },
    ['category', 'title', 'note']
  ),
  tool(
    LOOK_THROUGH_SAVES_TOOL,
    "Read the list of everything they have ever saved, one line each, and of your past conversations with them, when they ask about something they saved, noted or kept, or something you talked about, worked out or showed them before, and it isn't among what you were given ('what was that flight I saved', 'did I save anything about pricing', 'what did we figure out about Two Sum', 'that engine picture from last week'). Nothing is shown to them; you then answer from it, or call recall_scrap or recall_conversation to show one.",
    { looking_for: { type: 'string', description: 'What they want, in a few words, for the log.' } },
    ['looking_for']
  ),
  tool(
    LOOK_UP_TOOL,
    "Read the Wikipedia article on a topic before you answer a question about the world: science, maths, history, people, places, events, how something works in general, a definition, a date or a number. Call it first, before saying the answer, whenever the answer rests on facts you could get wrong; the article comes back to you, and they are shown it as the source. Not for what is on their screen, their own work or files, opinions, small talk, or how to do something in an app. Once per question.",
    {
      topic: {
        type: 'string',
        description: "The article's subject as an encyclopedia would title it (\"Bernoulli's principle\", \"Photosynthesis\", \"Alexander Graham Bell\"), not their whole question. When the name means several things, say which, as Wikipedia does (\"Mercury (planet)\", \"Python (programming language)\")."
      },
      language: {
        type: 'string',
        description: 'The Wikipedia to read, by language code: "en" unless they asked in another language whose Wikipedia is likely to have a good article ("hi" for Hindi). Hinglish reads "en".'
      }
    },
    ['topic']
  ),
  tool(
    RECALL_CONVERSATION_TOOL,
    "Show them again what you showed in one of your past conversations (its picture, solution, table or draft) beside their cursor, when they ask to see it again ('show me that engine picture again', 'pull up the solution from yesterday'). Use the exact [id] of the conversation from look_through_saves.",
    {
      conversation_id: { type: 'string', description: 'The exact [id] of the conversation, from look_through_saves.' },
      note: { type: 'string', description: 'Optional one line to show with it.' }
    },
    ['conversation_id']
  ),
  tool(
    'recall_scrap',
    "Pull up one of their previously saved scraps beside their cursor when they ask to find, remember, or open something they saved earlier ('what was that...', 'find that jacket...', 'pull up my idea...').",
    {
      scrap_id: { type: 'string', description: 'The exact [id] of the matching scrap from their saved scraps list.' },
      note: { type: 'string', description: 'Optional one-line answer or extra context to show on the recalled card.' }
    },
    ['scrap_id']
  ),
  {
    type: 'function',
    function: {
      name: SHOW_VISUAL_TOOL,
      description:
        'Have a picture drawn next to their cursor that explains while you talk: a diagram (how something works, a process or cycle, a structure and its parts, a concept from the screen made visual) or a 3D scene they can turn around (a machine, an object, anything spatial). You write what to draw; an illustrator draws it, building it up one step per line, and you say each line out loud as its step appears.',
      parameters: SHOW_VISUAL_PARAMETERS
    }
  }
]

/** While doing a plan they approved: no new plans, no walking them through it (Wiser is doing it), and a way to tick each step off on its card. */
export const PLAN_RUN_TOOLS = [
  ...SCREEN_TOOLS.filter((definition) => {
    const name = (definition as { function: { name: string } }).function.name
    return name !== 'propose_plan' && !GUIDE_TOOLS.has(name)
  }),
  tool(
    'step_done',
    "Tick a step of the plan off on its card, once the new screenshot shows it really worked. Call it in the same response as the next step's first action.",
    { step: { type: 'integer', description: 'The step number, from 1.' } },
    ['step']
  )
]

/** The tools that need the app's scrapbook (and its history, for recall_conversation); an app from before it existed can't do them. */
export const SCRAP_TOOLS = new Set(['save_scrap', 'recall_scrap', LOOK_THROUGH_SAVES_TOOL, RECALL_CONVERSATION_TOOL])

const toolName = (definition: unknown): string => (definition as { function: { name: string } }).function.name

/**
 * What the model may call on a request: every screen tool when a screen is attached, only the scrap tools when they are
 * just talking, and none of the scrap tools for an app that can't keep scraps (it would say "Saved" and nothing would be).
 */
export function toolsForRequest(
  screenshot: unknown,
  isPlanRun: boolean,
  requiredTool: string | undefined,
  canKeepScraps: boolean,
  canRecallConversations = false,
  isHubChat = false,
  /**
   * A walkthrough going on (directQuestions.ts): `next` after they took a step, which must be answered with the next
   * step or the end; `hand-over` after they pressed "Do it for me", which does the rest with the doing tools.
   */
  walkthrough: 'next' | 'hand-over' | null = null
): { tools?: typeof SCREEN_TOOLS; tool_choice?: 'auto' | 'required' | 'none' } {
  const offered = (tools: typeof SCREEN_TOOLS): typeof SCREEN_TOOLS =>
    canRecallConversations ? tools : tools.filter((definition) => toolName(definition) !== RECALL_CONVERSATION_TOOL)
  // The Hub's chat: cards, pictures and memory, and nothing that looks at or acts on a screen.
  if (isHubChat) {
    const hubTools = SCREEN_TOOLS.filter((definition) => HUB_TOOLS.has(toolName(definition)) || (canKeepScraps && SCRAP_TOOLS.has(toolName(definition))))
    return { tools: offered(hubTools), tool_choice: 'auto' }
  }
  if (screenshot && requiredTool === SPEAK_ONLY) return { tools: isPlanRun ? PLAN_RUN_TOOLS : SCREEN_TOOLS, tool_choice: 'none' }
  if (screenshot && requiredTool) return { tools: SCREEN_TOOLS.filter((definition) => toolName(definition) === requiredTool), tool_choice: 'required' }
  if (screenshot && walkthrough === 'next') return { tools: SCREEN_TOOLS.filter((definition) => GUIDE_TOOLS.has(toolName(definition))), tool_choice: 'required' }
  if (screenshot && walkthrough === 'hand-over') {
    const doing = SCREEN_TOOLS.filter((definition) => !GUIDE_TOOLS.has(toolName(definition)) && toolName(definition) !== 'propose_plan' && !SCRAP_TOOLS.has(toolName(definition)))
    return { tools: doing, tool_choice: 'auto' }
  }
  if (screenshot) {
    const tools = isPlanRun ? PLAN_RUN_TOOLS : SCREEN_TOOLS
    return { tools: offered(canKeepScraps ? tools : tools.filter((definition) => !SCRAP_TOOLS.has(toolName(definition)))), tool_choice: 'auto' }
  }
  // Nothing to look at: plain talk, which can still look a fact up (and keep or find scraps, for an app that has them).
  return { tools: offered(SCREEN_TOOLS.filter((definition) => toolName(definition) === LOOK_UP_TOOL || (canKeepScraps && SCRAP_TOOLS.has(toolName(definition))))), tool_choice: 'auto' }
}

/** What a chat in the Hub can use besides the memory tools: it shows things, and does nothing on a screen. */
export const HUB_TOOLS = new Set(['show_card', SHOW_VISUAL_TOOL, LOOK_UP_TOOL])

/**
 * Tools that end in themselves: after them the model has nothing left to continue. A walkthrough's step waits for their
 * click, which can take a minute: the next step is a request of its own, never a turn kept open here.
 */
export const FINAL_TOOLS = new Set(['show_card', SHOW_VISUAL_TOOL, 'organize_folder', 'propose_plan', 'save_scrap', 'recall_scrap', RECALL_CONVERSATION_TOOL, GUIDE_STEP_TOOL, GUIDE_DONE_TOOL])
/**
 * What the model hears back after asking for a picture. Models often ask for one without a word; the
 * picture only shows, so the explanation comes in the next turn, said while it's drawn.
 */
export const VISUAL_TOOL_RESULT =
  "The picture is being drawn on their screen now, one step per caption. If you haven't explained yet, say the explanation out loud now in 2 or 3 short sentences that follow its steps; don't describe the drawing and don't call any tool."
/** Drawing ends the answer only once the model has also spoken; marks with no words need a follow-up turn to explain them. */
export const ANNOTATE_TOOL = 'annotate_screen'
/** An app's name as people say it; nothing that could be a path or an option. */
const APP_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} .&+'-]{0,59}$/u
const ORGANIZABLE_FOLDERS = new Set(['downloads', 'desktop', 'documents'])
const SCRAP_CATEGORIES = new Set(['idea', 'inspo', 'to-read', 'to-do', 'fix', 'quote'])

/** Shortcuts that quit, log out or force-quit: never pressed for anyone. */
const BLOCKED_KEYS = new Set(['cmd+q', 'cmd+shift+q', 'cmd+alt+escape', 'cmd+option+escape', 'ctrl+alt+delete', 'alt+f4', 'cmd+ctrl+q'])
const KEYS_PATTERN = /^[a-z0-9]+(?:\+[a-z0-9.,=\-/;'[\]`\\]+)*$|^[a-z0-9.,=\-/;'[\]`\\]$/

type Box = { top: number; left: number; bottom: number; right: number }

const MARK_KINDS = new Set<ScreenMarkKind>(['circle', 'underline', 'arrow', 'note'])

/** annotate_screen's strokes, the usable ones only; they go through the same checks as marks written in the text. */
export function parseAnnotations(rawArguments: string, boxOfItem: BoxOfItem = NO_MAP): Array<Pick<ScreenMark, 'kind' | 'label' | 'box' | 'tone' | 'measured'>> {
  let args: { marks?: unknown }
  try {
    args = JSON.parse(rawArguments || '{}') as { marks?: unknown }
  } catch {
    return []
  }
  if (!Array.isArray(args.marks)) return []
  return args.marks.flatMap((value: unknown) => {
    if (!value || typeof value !== 'object') return []
    const mark = value as Record<string, unknown>
    const kind = typeof mark['kind'] === 'string' && MARK_KINDS.has(mark['kind'] as ScreenMarkKind) ? (mark['kind'] as ScreenMarkKind) : 'circle'
    const measured = boxOfItem(mark['item'])
    const box = measured ?? parseBox(mark['box'])
    const label = typeof mark['label'] === 'string' ? mark['label'].trim().slice(0, 40) : ''
    if (!box || (!label && kind !== 'underline')) return []
    return [{ kind, label, box, ...(mark['tone'] === 'mistake' ? { tone: 'mistake' as const } : {}), ...(measured ? { measured: true as const } : {}) }]
  })
}

/** One tool call as the app event that carries it out, or null if its arguments don't hold up. */
/**
 * The pen-mark tags the model writes for the screen ("[[circle 509,584,694,740|label]]") mean nothing in a saved note or
 * title, which the person reads later in the Scrapbook and in their notes folder. They come out, and the gap they leave closes.
 */
export function withoutMarks(text: string): string {
  return text
    .replace(/\[\[[^\]]*\]\]/g, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

const KNOWN_SITES: Record<string, string> = {
  linkedin: 'https://www.linkedin.com',
  youtube: 'https://www.youtube.com',
  github: 'https://github.com',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  reddit: 'https://www.reddit.com'
}

export function normalizeWebUrl(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  if (/^https?:\/\/\S+$/i.test(trimmed)) return trimmed
  const siteKey = trimmed
    .toLowerCase()
    .replace(/^(open|go\s*to|navigate\s*to)\s+/i, '')
    .replace(/\s*\b(in\s+a\s+new\s+tab|new\s+tab|tab)$/i, '')
    .trim()
  if (KNOWN_SITES[siteKey]) return KNOWN_SITES[siteKey]
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`
  }
  return null
}

export function toolCallToEvent(name: string, rawArguments: string, boxOfItem: BoxOfItem = NO_MAP): ScreenEventBody | null {
  let args: Record<string, unknown>
  try {
    // Card text carries LaTeX, which models escape badly inside JSON.
    args = JSON.parse(name === 'show_card' ? repairLatexEscapes(rawArguments || '{}') : rawArguments || '{}') as Record<string, unknown>
  } catch {
    return null
  }
  const text = (key: string): string | null => (typeof args[key] === 'string' && (args[key] as string).trim() ? (args[key] as string) : null)
  const event = eventForToolCall(name, args, text, boxOfItem)
  // The model's question before a step that can't be taken back travels with the step, whatever kind it is.
  const askFirst = text('ask_first')?.trim().slice(0, 160)
  return askFirst && event?.type === 'action' ? { ...event, action: { ...event.action, askFirst } } : event
}

function eventForToolCall(name: string, args: Record<string, unknown>, text: (key: string) => string | null, boxOfItem: BoxOfItem): ScreenEventBody | null {
  switch (name) {
    case 'click': {
      const measured = boxOfItem(args['item'])
      const box = measured ?? parseBox(args['box'])
      if (!box) return null
      return {
        type: 'action',
        action: { kind: 'click', label: text('label')?.trim() ?? '', box, double: args['double'] === true, spokenCharsBefore: 0, ...(measured ? { measured: true as const } : {}) }
      }
    }
    case 'type_text': {
      const value = text('text')
      return value ? { type: 'type-text', text: value, spokenCharsBefore: 0, kind: 'text', target: null } : null
    }
    case 'replace_text': {
      const find = text('find')
      const replaceWith = typeof args['replace_with'] === 'string' ? (args['replace_with'] as string) : null
      if (!find || replaceWith === null) return null
      return {
        type: 'type-text',
        text: replaceWith,
        spokenCharsBefore: 0,
        kind: 'replace',
        target: parseBox(args['text_box']),
        find,
        all: args['everywhere'] === true
      }
    }
    case 'select_text': {
      const find = text('find')
      return find ? { type: 'action', action: { kind: 'select', find, spokenCharsBefore: 0 } } : null
    }
    case 'press_keys': {
      const keys = text('keys')?.toLowerCase().replace(/\s+/g, '').replace(/command|meta|control/g, (key) => (key === 'control' ? 'ctrl' : 'cmd'))
      if (!keys || keys.length > 40 || !KEYS_PATTERN.test(keys) || BLOCKED_KEYS.has(keys)) return null
      return { type: 'action', action: { kind: 'keys', keys, spokenCharsBefore: 0 } }
    }
    case 'write_code': {
      const code = text('code')
      if (!code) return null
      return { type: 'type-text', text: dedentCode(code), spokenCharsBefore: 0, kind: 'code', target: parseBox(args['editor_box']) }
    }
    case 'show_card': {
      const card = toAnswerCard(args)
      return card ? { type: 'card', card } : null
    }
    case 'open_app': {
      const appName = text('name')?.trim()
      const target = text('target')?.trim()
      return appName && APP_NAME_PATTERN.test(appName)
        ? { type: 'action', action: { kind: 'open-app', name: appName, target: target || undefined, spokenCharsBefore: 0 } }
        : null
    }
    case 'organize_folder': {
      const folder = text('folder')?.toLowerCase()
      return folder && ORGANIZABLE_FOLDERS.has(folder)
        ? { type: 'action', action: { kind: 'organize-folder', folder: folder as 'downloads' | 'desktop' | 'documents', spokenCharsBefore: 0 } }
        : null
    }
    case 'propose_plan': {
      const title = text('title')?.trim().slice(0, 80)
      const steps = (Array.isArray(args['steps']) ? args['steps'] : [])
        .filter((step): step is string => typeof step === 'string' && step.trim().length > 0)
        .map((step) => step.trim().slice(0, 160))
        .slice(0, MAX_PLAN_STEPS)
      return title && steps.length >= 2 ? { type: 'card', card: { kind: 'plan', title, steps, state: 'proposed', done: 0 } } : null
    }
    case 'step_done': {
      const step = typeof args['step'] === 'number' ? Math.round(args['step']) : NaN
      return step >= 1 && step <= MAX_PLAN_STEPS ? { type: 'plan-step', step } : null
    }
    case 'switch_tab': {
      const what = text('text')?.trim()
      return what ? { type: 'action', action: { kind: 'switch-tab', text: what.slice(0, 120), spokenCharsBefore: 0 } } : null
    }
    case 'press_in_page': {
      const what = text('text')?.trim()
      return what ? { type: 'action', action: { kind: 'press-in-page', text: what.slice(0, 120), spokenCharsBefore: 0 } } : null
    }
    case 'press_control': {
      const what = text('text')?.trim()
      return what ? { type: 'action', action: { kind: 'press-control', text: what.slice(0, 120), spokenCharsBefore: 0 } } : null
    }
    case 'press_on_screen': {
      const what = text('text')?.trim()
      return what ? { type: 'action', action: { kind: 'press-on-screen', text: what.slice(0, 120), spokenCharsBefore: 0 } } : null
    }
    case 'open_url': {
      const rawUrl = text('url')?.trim()
      const url = rawUrl ? normalizeWebUrl(rawUrl) : null
      return url ? { type: 'action', action: { kind: 'open-url', url, spokenCharsBefore: 0 } } : null
    }
    case 'scroll': {
      const dirRaw = text('direction')?.toLowerCase()
      const direction = dirRaw === 'up' || dirRaw === 'top' || dirRaw === 'bottom' ? dirRaw : 'down'
      const amountRaw = text('amount')?.toLowerCase()
      const amount = amountRaw === 'half' || amountRaw === 'line' ? amountRaw : 'page'
      return { type: 'action', action: { kind: 'scroll', direction, amount, spokenCharsBefore: 0 } }
    }
    case 'new_tab': {
      const rawUrl = text('url')?.trim()
      const url = rawUrl ? normalizeWebUrl(rawUrl) : undefined
      return { type: 'action', action: { kind: 'new-tab', ...(url ? { url } : {}), spokenCharsBefore: 0 } }
    }
    case 'save_scrap': {
      const categoryRaw = text('category')?.toLowerCase() ?? 'idea'
      const category = (SCRAP_CATEGORIES.has(categoryRaw) ? categoryRaw : 'idea') as 'idea' | 'inspo' | 'to-read' | 'to-do' | 'fix' | 'quote'
      const title = withoutMarks(text('title') ?? '').slice(0, 100)
      const note = withoutMarks(text('note') ?? '').slice(0, 1_500)
      if (!title && !note) return null
      return {
        type: 'save-scrap',
        category,
        title: title || (note ?? '').slice(0, 60),
        note: note || title || '',
        keepVisual: args['keep_visual'] === true
      }
    }
    case 'recall_scrap': {
      const scrapId = text('scrap_id')?.trim().slice(0, 64)
      if (!scrapId) return null
      const note = withoutMarks(text('note') ?? '').slice(0, 400) || undefined
      return { type: 'recall-scrap', scrapId, ...(note ? { note } : {}) }
    }
    case RECALL_CONVERSATION_TOOL: {
      const conversationId = text('conversation_id')?.trim().slice(0, 64)
      if (!conversationId) return null
      const note = withoutMarks(text('note') ?? '').slice(0, 400) || undefined
      return { type: 'recall-conversation', conversationId, ...(note ? { note } : {}) }
    }
    case GUIDE_STEP_TOOL: {
      const step = parseGuideStep(args, text, boxOfItem)
      // The goal is filled in by the answer pipeline, which knows the question.
      return step ? { type: 'guide-step', step, goal: '' } : null
    }
    case GUIDE_DONE_TOOL:
      return { type: 'guide-done', say: withoutMarks(text('say') ?? '').slice(0, 200) }
    default:
      return null
  }
}

/**
 * guide_step's arguments as the step the app lights, or null when there is nothing to show. A thing on the screen map
 * is lit at its measured box; a box the model gave is the fallback; with neither, the step has no light, only its
 * line, and is never lit somewhere it might not be.
 */
function parseGuideStep(args: Record<string, unknown>, text: (key: string) => string | null, boxOfItem: BoxOfItem): GuideStep | null {
  const measured = boxOfItem(args['item'])
  const box = measured ?? parseBox(args['box'])
  const label = withoutMarks(text('label') ?? '').slice(0, 60)
  const wholeNumber = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.min(MAX_GUIDE_STEPS, Math.round(value)) : null)
  const step = wholeNumber(args['step']) ?? 1
  const of = wholeNumber(args['of'])
  if (!label && !box) return null
  // What comes next, lit ahead of the next answer: never for a step that can't be taken back (the model is told so too).
  const then = args['caution'] === true ? '' : withoutMarks(text('then') ?? '').slice(0, 60)
  return {
    label,
    box,
    ...(measured ? { measured: true as const } : {}),
    step,
    of: of !== null && of >= step ? of : null,
    ...(args['caution'] === true ? { caution: true as const } : {}),
    ...(args['new_task'] === true ? { newTask: true as const } : {}),
    ...(then ? { then } : {})
  }
}

function parseBox(value: unknown): Box | null {
  if (!Array.isArray(value) || value.length !== 4 || !value.every((number) => typeof number === 'number' && Number.isFinite(number))) return null
  const scale = (value as number[]).some((number) => number > 1) ? 1000 : 1
  const [top, left, bottom, right] = (value as number[]).map((number) => Math.min(1, Math.max(0, number / scale))) as [number, number, number, number]
  return bottom > top && right > left ? { top, left, bottom, right } : null
}

/** Code keeps its own indentation, minus any the model added to the whole block. */
function dedentCode(code: string): string {
  const lines = code.replace(/^\s*\n/, '').trimEnd().split('\n')
  const indents = lines.filter((line) => line.trim()).map((line) => line.match(/^ */)![0].length)
  const commonIndent = indents.length ? Math.min(...indents) : 0
  return lines.map((line) => line.slice(commonIndent)).join('\n')
}

/** Streamed tool-call pieces, as OpenAI-style deltas carry them. Gemini adds its thought signature as extra fields. */
interface ToolCallDelta {
  index?: number
  id?: string
  type?: string
  function?: { name?: string; arguments?: string }
  [extraField: string]: unknown
}

/** A whole tool call, as it goes back to the model in the next round (extra fields kept: Gemini 3 needs its signature back). */
export interface RawToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
  [extraField: string]: unknown
}

/**
 * Puts streamed tool calls back together. A call's arguments can arrive in
 * pieces; it's complete once the next call starts or the answer ends, and is
 * handed on then, so a chain of actions starts before the model finishes it.
 */
/**
 * What is said after a save when the model said nothing itself: the title, so a wrong pick (the row next to the one they
 * circled) is heard the moment it happens instead of found a week later. Just the plain line when there is no title.
 */
export function savedLine(rawArguments: string | null, isHinglish: boolean): string {
  let title = ''
  try {
    const args = JSON.parse(rawArguments || '{}') as { title?: unknown }
    title = typeof args.title === 'string' ? withoutMarks(args.title).slice(0, 60).trim() : ''
  } catch {
    // No title to say: the plain line below.
  }
  if (!title) return isHinglish ? 'Save kar liya.' : 'Saved it to your scrapbook.'
  return isHinglish ? `Save kar liya: ${title}.` : `Saved: ${title}.`
}

export class ToolCallCollector {
  private current: { id: string | undefined; index: number | undefined; name: string; arguments: string; extra: Record<string, unknown> } | null = null
  private callCount = 0
  /** This round's calls, to send back to the model with their results. */
  private roundCalls: RawToolCall[] = []
  private lastCardArguments: string | null = null
  private onlyCards = true
  private lastCallName: string | null = null
  private lastCallArguments: string | null = null
  /** What the pen marks bring to say (their `say`): with it, marks need no second turn to be explained. */
  private annotationWords = ''
  /** Every tool called in this answer, for its memory line. */
  private calledTools = new Set<string>()

  constructor(
    private readonly onToolCall: (name: string, rawArguments: string) => void,
    private readonly maxActions = MAX_ACTIONS_PER_ANSWER
  ) {}

  push(deltas: ToolCallDelta[]): void {
    for (const delta of deltas) {
      // Some providers repeat the id on every piece and some only on the first; some number calls, some don't.
      const isNewCall =
        !this.current ||
        (delta.id !== undefined && this.current.id !== undefined && delta.id !== this.current.id) ||
        (delta.index !== undefined && this.current.index !== undefined && delta.index !== this.current.index) ||
        // A name only comes with a call's first piece.
        (Boolean(delta.function?.name) && Boolean(this.current.name))
      if (isNewCall) {
        this.finishCurrent()
        this.current = { id: delta.id, index: delta.index, name: '', arguments: '', extra: {} }
      }
      const { index: _index, id: _id, type: _type, function: _function, ...extra } = delta
      Object.assign(this.current!.extra, extra)
      this.current!.id ??= delta.id
      this.current!.name += delta.function?.name ?? ''
      this.current!.arguments += delta.function?.arguments ?? ''
    }
  }

  flush(): void {
    this.finishCurrent()
  }

  hasCalled(name: string): boolean {
    return this.calledTools.has(name)
  }

  hasCalls(): boolean {
    return this.callCount > 0 || this.current !== null
  }

  /** What this answer did, in a few words, for the buddy's memory: the card's title, or the kinds of steps. */
  doneSummary(): string | null {
    const card = parseCardArguments(this.lastCardArguments) as { kind?: string; title?: unknown } | null
    if (card && typeof card.title === 'string' && card.title.trim()) return `made a ${card.kind ?? ''} card "${card.title.trim().slice(0, 60)}"`.replace('  ', ' ')
    const actions = new Set([...this.calledTools].filter((name) => name !== 'show_card' && name !== SHOW_VISUAL_TOOL).map((name) => DONE_WORDS[name] ?? name.replace(/_/g, ' ')))
    return actions.size ? [...actions].join(', ') : null
  }

  /**
   * A few words for an answer that only acted: what a person would say as they
   * did it. Models often call show_card without saying anything; for a worked
   * solution, the card's final answer is said out loud, not just "here it is".
   */
  silentAnswerLine(isHinglish = false): string {
    const card = parseCardArguments(this.lastCardArguments)
    const spokenAnswer = card?.kind === 'steps' && typeof card.answer === 'string' ? speakableMath(card.answer) : null
    if (this.onlyCards && spokenAnswer) return isHinglish ? `Answer ${spokenAnswer} hai.` : `The answer is ${spokenAnswer}.`
    // A working with no single answer to say (an explanation, a design): its first steps, not just "Here's the solution".
    const gist = this.onlyCards && card?.kind === 'steps' ? stepsGist(card.steps) : ''
    if (gist) return gist
    if (this.lastCallName === 'organize_folder') return "Here's how I'd sort it. Tap Tidy if it looks right."
    if (this.lastCallName === 'propose_plan') return "Here's my plan. Press Go when it looks right."
    if (this.lastCallName === 'save_scrap') return savedLine(this.lastCallArguments, isHinglish)
    if (this.lastCallName === 'recall_scrap') return isHinglish ? 'Ye raha jo tumne save kiya tha.' : 'Found it for you.'
    if (this.lastCallName === RECALL_CONVERSATION_TOOL) return isHinglish ? 'Ye raha, jo maine tab dikhaya tha.' : 'Here it is again.'
    if (this.annotationWords) return this.annotationWords
    if (this.lastCallName === ANNOTATE_TOOL) return "Have a look at what I've marked."
    // A walkthrough's step says its own line; with none, the control's name is still said, never a bare "Done".
    if (this.lastCallName === GUIDE_STEP_TOOL || this.lastCallName === GUIDE_DONE_TOOL) {
      const said = sayOf(this.lastCallArguments)
      if (said) return said
      if (this.lastCallName === GUIDE_DONE_TOOL) return isHinglish ? 'Ho gaya.' : "That's it."
      const label = (() => {
        try {
          const args = JSON.parse(this.lastCallArguments ?? '{}') as { label?: unknown }
          return typeof args.label === 'string' ? withoutMarks(args.label).slice(0, 60).trim() : ''
        } catch {
          return ''
        }
      })()
      return label ? (isHinglish ? `Ab ${label}.` : `Next, ${label}.`) : isHinglish ? 'Ye wala.' : 'This one, here.'
    }
    if (this.lastCallName === SHOW_VISUAL_TOOL) return this.visualWords() || (isHinglish ? 'Ye dekho, maine draw kar diya.' : "Here, I've drawn it out for you.")
    if (this.lastCallName === 'open_app') {
      const target = (() => {
        try {
          const args = JSON.parse(this.lastCallArguments ?? '{}') as { target?: unknown }
          return typeof args.target === 'string' ? args.target.trim() : ''
        } catch {
          return ''
        }
      })()
      return target ? `Opening ${target}.` : 'Opening it.'
    }
    const cardLines: Record<string, string> = isHinglish
      ? { steps: 'Ye raha solution.', table: 'Ye rahi table.', chart: 'Ye raha chart.', draft: 'Ye raha draft.', diff: 'Ye raha change.', notes: 'Ye rahe notes.' }
      : { steps: "Here's the solution.", table: "Here's the table.", chart: "Here's the chart.", draft: "Here's a draft.", diff: "Here's the change.", notes: 'Here are your notes.' }
    return (this.onlyCards && card?.kind && cardLines[card.kind]) || (isHinglish ? 'Ho gaya.' : 'Done.')
  }

  /** What the last picture asked for says out loud (its `say`), or '' when it brought no words. */
  visualWords(): string {
    return this.lastCallName === SHOW_VISUAL_TOOL ? sayOf(this.lastCallArguments) : ''
  }

  /** What the pen marks said out loud (their `say`), or '' when they brought no words. */
  markWords(): string {
    return this.annotationWords
  }

  /** The calls made since the last time this was asked, complete. */
  takeRoundCalls(): RawToolCall[] {
    this.finishCurrent()
    const calls = this.roundCalls
    this.roundCalls = []
    return calls
  }

  private finishCurrent(): void {
    const call = this.current
    this.current = null
    if (!call?.name || this.callCount >= this.maxActions) return
    this.callCount += 1
    this.lastCallName = call.name
    this.lastCallArguments = call.arguments
    this.calledTools.add(call.name)
    if (call.name === ANNOTATE_TOOL) this.annotationWords = sayOf(call.arguments)
    if (call.name === 'show_card' || call.name === SHOW_VISUAL_TOOL) this.lastCardArguments = call.arguments
    else this.onlyCards = false
    this.roundCalls.push({ ...call.extra, id: call.id ?? `call_${this.callCount}`, type: 'function', function: { name: call.name, arguments: call.arguments || '{}' } })
    this.onToolCall(call.name, call.arguments)
  }
}

const DONE_WORDS: Record<string, string> = {
  click: 'clicked through it',
  type_text: 'typed it in',
  replace_text: 'rewrote some text',
  select_text: 'selected text',
  press_keys: 'used a shortcut',
  write_code: 'wrote the code',
  press_in_page: 'pressed it on the page',
  press_control: 'pressed it in the app',
  press_on_screen: 'pressed it where it was written',
  switch_tab: 'switched tab',
  open_url: 'opened a page',
  open_app: 'opened an app',
  scroll: 'scrolled the page',
  new_tab: 'opened a new tab',
  organize_folder: 'planned a folder tidy',
  annotate_screen: 'marked up the screen',
  propose_plan: 'planned a task',
  step_done: 'worked through a plan',
  save_scrap: 'saved a scrap',
  recall_scrap: 'pulled up a saved scrap',
  recall_conversation: 'brought back something from a past conversation',
  look_up: 'looked it up on Wikipedia',
  guide_step: 'walked them through it on their screen',
  guide_done: 'walked them through it on their screen'
}

/** The `say` of a tool call's arguments, '' when it has none. */
function sayOf(rawArguments: string | null): string {
  try {
    const args = JSON.parse(rawArguments ?? '{}') as { say?: unknown }
    return typeof args.say === 'string' ? args.say.trim() : ''
  } catch {
    return ''
  }
}

function parseCardArguments(cardArguments: string | null): { kind?: string; answer?: unknown; steps?: unknown } | null {
  try {
    return cardArguments ? (JSON.parse(cardArguments) as { kind?: string; answer?: unknown; steps?: unknown }) : null
  } catch {
    return null
  }
}

/** How much of a card's working is said when the model said nothing: the first steps that read well aloud. */
const MAX_GIST_STEPS = 2
const MAX_GIST_STEP_CHARACTERS = 160

/** The first plain steps of a working as a sentence or two to say, or '' when none reads well aloud (maths, code). */
export function stepsGist(steps: unknown): string {
  if (!Array.isArray(steps)) return ''
  return steps
    .filter((step): step is string => typeof step === 'string')
    .map((step) => step.replace(/\s+/g, ' ').trim())
    .filter((step) => step && step.length <= MAX_GIST_STEP_CHARACTERS && !/[$`\\{}]/.test(step))
    .slice(0, MAX_GIST_STEPS)
    .map((step) => (/[.!?।]$/.test(step) ? step : `${step}.`))
    .join(' ')
}

/** Past this, an answer is something to read on the card, not hear. */
const MAX_SPOKEN_ANSWER_CHARACTERS = 70

/**
 * A short card answer ("$x = -2$", "$\\frac{3}{4}$ m/s") as words to say, or null
 * when it's too long or too symbolic to read aloud well.
 */
export function speakableMath(answer: string): string | null {
  const spoken = answer
    .replace(/\$+/g, '')
    .replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1 over $2')
    .replace(/\\sqrt\{([^{}]+)\}/g, 'root $1')
    .replace(/\^\{?2\}?/g, ' squared')
    .replace(/\^\{?3\}?/g, ' cubed')
    .replace(/\^\{([^{}]+)\}|\^(\w)/g, (_match, braced: string | undefined, single: string | undefined) => ` to the power ${braced ?? single}`)
    .replace(/\\pm/g, ' plus or minus ')
    .replace(/\\(?:times|cdot)/g, ' times ')
    .replace(/\\(?:leq?|leqslant)/g, ' is at most ')
    .replace(/\\(?:geq?|geqslant)/g, ' is at least ')
    .replace(/\\neq?/g, ' is not ')
    .replace(/\\approx/g, ' about ')
    .replace(/\\infty/g, 'infinity')
    .replace(/\\(pi|theta|alpha|beta|lambda|mu|sigma|omega)\b/g, ' $1 ')
    .replace(/\\(?:text|mathrm)\{([^{}]*)\}/g, '$1')
    .replace(/\\,|\\;|\\ /g, ' ')
    .replace(/(^|[\s(=,])-\s*(?=[\w(])/g, '$1minus ')
    .replace(/\s*=\s*/g, ' equals ')
    .replace(/\s*\+\s*/g, ' plus ')
    .replace(/\s*<\s*/g, ' is less than ')
    .replace(/\s*>\s*/g, ' is more than ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.]$/, '')
  // Anything still symbolic (an unknown command, a matrix) would be read out as noise.
  if (!spoken || spoken.length > MAX_SPOKEN_ANSWER_CHARACTERS || /[\\^_&|]/.test(spoken)) return null
  return spoken
}
