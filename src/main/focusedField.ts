import { execFile } from 'node:child_process'

/**
 * Whether the app the user is in has a place to type right now, so dictation
 * never pastes into nothing (the desktop, a file list, a video). macOS only,
 * through Accessibility via System Events (as OpenWhispr does); elsewhere, and
 * whenever it can't tell, the answer is 'unknown' and the text is pasted.
 *
 * Browsers and Electron apps (Chrome, Docs, Notion, Slack, VS Code) build
 * their accessibility tree only when asked, so when one reports nothing
 * focused it's asked (AXManualAccessibility, the switch that doesn't pull focus
 * from editors) and looked at again. If it still won't say, the answer is
 * 'unsure': the words are typed and kept on a card too, so they're never lost.
 * A focused web page is 'unsure' too: it's either a page with no field or an
 * editor that is the page (Google Docs). Otherwise only a clear "not text"
 * (nothing focused, a list, a button) or a password field means no.
 */

export type FocusedField = 'editable' | 'not-editable' | 'unsure' | 'unknown'

/** Two reads with a pause between them for Chromium to build its tree. */
const CHECK_TIMEOUT_MS = 2_000
const TEXT_ROLES = new Set(['AXTextField', 'AXTextArea', 'AXComboBox', 'AXSearchField'])
/** Focused things that are clearly not a place to type. Anything else (groups, web areas, custom views) might be. */
const NOT_TEXT_ROLES = new Set([
  'none', 'AXList', 'AXOutline', 'AXTable', 'AXRow', 'AXCell', 'AXBrowser', 'AXButton', 'AXImage', 'AXWindow',
  'AXScrollArea', 'AXSplitGroup', 'AXToolbar', 'AXCheckBox', 'AXRadioButton', 'AXSlider', 'AXMenuButton', 'AXPopUpButton', 'AXStaticText'
])
/** Chromium-based apps: if they still report nothing focused, Accessibility can't see into them. */
const CHROMIUM_APP_PATTERNS = [
  /^com\.google\.Chrome/, /^company\.thebrowser/, /^com\.brave\./, /^com\.microsoft\.edgemac/, /^org\.mozilla\./, /^com\.operasoftware/, /^com\.vivaldi/,
  /^com\.tinyspeck\.slackmacgap$/, /^notion\./, /^com\.microsoft\.VSCode/, /^com\.todesktop\./, /^com\.hnc\.Discord$/, /^com\.figma\./, /^md\.obsidian$/,
  /^com\.jetbrains\./, /^com\.sublimetext/, /^com\.github\.Electron$/, /^com\.microsoft\.teams/, /^us\.zoom\./, /^net\.whatsapp/, /^com\.linear$/
]

const FOCUSED_ELEMENT_SCRIPT = `tell application "System Events"
  set frontProcess to first application process whose frontmost is true
  set bundleId to bundle identifier of frontProcess
  set focusedElement to missing value
  repeat with attempt from 1 to 2
    try
      set focusedElement to value of attribute "AXFocusedUIElement" of frontProcess
    end try
    if focusedElement is not missing value then exit repeat
    if attempt is 1 then
      -- Chromium and Electron build their accessibility tree only when asked.
      try
        set value of attribute "AXManualAccessibility" of frontProcess to true
      end try
      delay 0.2
    end if
  end repeat
  if focusedElement is missing value then return bundleId & "|none|"
  set roleName to ""
  set subroleName to ""
  try
    set roleName to value of attribute "AXRole" of focusedElement
  end try
  try
    set subroleName to value of attribute "AXSubrole" of focusedElement
  end try
  return bundleId & "|" & roleName & "|" & subroleName
end tell`

export function checkFocusedField(log: (message: string) => void): Promise<FocusedField> {
  if (process.platform !== 'darwin') return Promise.resolve('unknown')
  return new Promise((resolve) => {
    execFile('osascript', ['-e', FOCUSED_ELEMENT_SCRIPT], { timeout: CHECK_TIMEOUT_MS }, (error, stdout) => {
      if (error) {
        // Not allowed to ask System Events yet, or it was slow: paste as before.
        log(`could not check where the cursor is: ${error.message.split('\n')[0]}`)
        resolve('unknown')
        return
      }
      const [bundleId = '', role = '', subrole = ''] = stdout.trim().split('|')
      const verdict = classify(bundleId, role || 'none', subrole)
      // The app and the kind of element only, never what's in it.
      log(`focused: ${bundleId} ${role || 'nothing'}${subrole ? `/${subrole}` : ''} → ${verdict}`)
      resolve(verdict)
    })
  })
}

function classify(bundleId: string, role: string, subrole: string): FocusedField {
  // Dictation never goes into a password field.
  if (subrole === 'AXSecureTextField') return 'not-editable'
  if (TEXT_ROLES.has(role)) return 'editable'
  if (role === 'none' && CHROMIUM_APP_PATTERNS.some((pattern) => pattern.test(bundleId))) return 'unsure'
  // Focus on a web page itself: a page with no field, or an editor that is the page (Google Docs). Can't tell which.
  if (role === 'AXWebArea') return 'unsure'
  return NOT_TEXT_ROLES.has(role) ? 'not-editable' : 'unknown'
}
