import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  DASHBOARD_CHANGED_CHANNEL,
  DASHBOARD_CLEAR_CHANNEL,
  DASHBOARD_COPY_CHANNEL,
  DASHBOARD_ENTRY_AUDIO_CHANNEL,
  DASHBOARD_KEEPING_CHANNEL,
  DASHBOARD_LIST_CHANNEL,
  DASHBOARD_OPEN_SETTINGS_CHANNEL,
  DASHBOARD_OPEN_SCRAPBOOK_CHANNEL,
  DASHBOARD_OPEN_STUDY_CHANNEL,
  DASHBOARD_OPEN_SETUP_CHANNEL,
  DASHBOARD_OPEN_TOUR_CHANNEL,
  DASHBOARD_REMOVE_CHANNEL,
  DASHBOARD_SPLIT_CHANNEL,
  DASHBOARD_JOIN_CHANNEL,
  DASHBOARD_SCRAPS_ADD_CHANNEL,
  DASHBOARD_SCRAPS_CHANGED_CHANNEL,
  DASHBOARD_SCRAPS_LIST_CHANNEL,
  DASHBOARD_SCRAPS_OPEN_LINK_CHANNEL,
  DASHBOARD_OPEN_REFERENCE_CHANNEL,
  STUDY_LIST_CHANNEL,
  STUDY_INGEST_FILE_CHANNEL,
  STUDY_INGEST_URL_CHANNEL,
  STUDY_REMOVE_CHANNEL,
  STUDY_CHANGED_CHANNEL,
  STUDY_QUIZ_GENERATE_CHANNEL,
  STUDY_QUIZ_SUBMIT_CHANNEL,
  STUDY_QUIZ_INSIGHTS_CHANNEL,
  DASHBOARD_SCRAPS_AUDIO_CHANNEL,
  DASHBOARD_RECAP_NOW_CHANNEL,
  DASHBOARD_REMINDER_NOW_CHANNEL,
  DASHBOARD_SCRAPS_EXPORT_CHANNEL,
  DASHBOARD_SCRAPS_REVEAL_CHANNEL,
  DASHBOARD_VAULT_CHOOSE_CHANNEL,
  DASHBOARD_UPDATE_OPEN_CHANNEL,
  DASHBOARD_SIGN_IN_CHANNEL,
  DASHBOARD_SIGN_OUT_CHANNEL,
  DASHBOARD_VAULT_STOP_CHANNEL,
  DASHBOARD_SCRAPS_REMOVE_CHANNEL,
  DASHBOARD_SCRAPS_UPDATE_NOTE_CHANNEL,
  DASHBOARD_SCRAPS_SHOW_CHANNEL,
  DASHBOARD_SETTINGS_GET_CHANNEL,
  DASHBOARD_SETTINGS_SET_CHANNEL,
  DASHBOARD_SHOW_CARD_CHANNEL,
  DASHBOARD_THREAD_EXPLORE_CHANNEL,
  DASHBOARD_CHAT_CHANNEL,
  DASHBOARD_THREAD_REFRESH_CHANNEL,
  type WiserDashboardBridge,
  ONBOARDING_ACTION_CHANNEL,
  ONBOARDING_STATUS_CHANNEL,
  OVERLAY_CIRCLE_CHANNEL,
  OVERLAY_DRAW_CHANNEL,
  OVERLAY_PEN_NOTE_CHANNEL,
  OVERLAY_GUIDE_ACTION_CHANNEL,
  OVERLAY_POINTER_MODE_CHANNEL,
  OVERLAY_DISMISS_CARD_CHANNEL,
  type GuideAction,
  type OverlayCircleReport,
  type OverlayDrawState,
  OVERLAY_SCREEN_MARK_CHANNEL,
  OVERLAY_ANSWER_CARD_CHANNEL,
  OVERLAY_CARD_ACTION_CHANNEL,
  OVERLAY_STATE_CHANNEL,
  OVERLAY_VOICE_LEVEL_CHANNEL,
  VOICE_COMMAND_CHANNEL,
  VOICE_ASK_DIRECT_CHANNEL,
  VOICE_ASK_HEARD_CHANNEL,
  VOICE_QUESTION_LISTEN_CHANNEL,
  VOICE_DICTATION_CHANNEL,
  VOICE_DICTATION_TOKEN_CHANNEL,
  VOICE_DICTATION_PHRASE_CHANNEL,
  VOICE_DICTATION_CLEAN_CHANNEL,
  VOICE_DICTATION_WORDS_CHANNEL,
  VOICE_ENCODE_IMAGE_CHANNEL,
  VOICE_ENCODED_IMAGE_CHANNEL,
  VOICE_LEVEL_CHANNEL,
  VOICE_STATUS_CHANNEL,
  BUDDY_GET_CHANNEL,
  BUDDY_SET_CHANNEL,
  ASK_CLOSE_CHANNEL,
  ASK_PEN_CHANNEL,
  ASK_PEN_STATE_CHANNEL,
  type AskPenState,
  OVERLAY_AWAY_CHANNEL,
  OVERLAY_MOTION_CHANNEL,
  OVERLAY_SCREEN_SEEN_CHANNEL,
  type MotionPreference,
  ASK_OPEN_CHANNEL,
  ASK_SUBMIT_CHANNEL,
  type AskOpenInfo,
  type WiserAskBridge,
  PROFILE_GET_CHANNEL,
  PROFILE_SET_CHANNEL,
  TOUR_CARD_SHOWN_CHANNEL,
  TOUR_CLOSE_CHANNEL,
  TOUR_KEYS_CHANNEL,
  type AnswerCard,
  type ImageEncodeRequest,
  type OverlayPointerMode,
  type OverlayState,
  type ScreenMarkOverlayEvent,
  type AnswerCardOverlayEvent,
  type VoiceCommand,
  type VoiceLevel,
  type VoiceStatus,
  type WiserOnboardingBridge,
  type WiserOverlayBridge,
  type WiserTourBridge,
  type WiserVoiceBridge
} from '../shared/ipc'

// Shared by the overlay, voice and onboarding windows. The main process only
// accepts voice IPC (session minting, status) from the voice window's
// webContents, and onboarding IPC from the onboarding window's.

const wiserOverlayBridge: WiserOverlayBridge = {
  onOverlayState(listener) {
    const forwardOverlayState = (_event: IpcRendererEvent, state: OverlayState): void => listener(state)
    ipcRenderer.on(OVERLAY_STATE_CHANNEL, forwardOverlayState)
    return () => ipcRenderer.removeListener(OVERLAY_STATE_CHANNEL, forwardOverlayState)
  },
  onVoiceLevel(listener) {
    const forwardVoiceLevel = (_event: IpcRendererEvent, voiceLevel: VoiceLevel): void => listener(voiceLevel)
    ipcRenderer.on(OVERLAY_VOICE_LEVEL_CHANNEL, forwardVoiceLevel)
    return () => ipcRenderer.removeListener(OVERLAY_VOICE_LEVEL_CHANNEL, forwardVoiceLevel)
  },
  onAway(listener) {
    const forwardAway = (_event: IpcRendererEvent, label: string | null): void => listener(label)
    ipcRenderer.on(OVERLAY_AWAY_CHANNEL, forwardAway)
    return () => ipcRenderer.removeListener(OVERLAY_AWAY_CHANNEL, forwardAway)
  },
  onMotionPreference(listener) {
    const forwardMotion = (_event: IpcRendererEvent, preference: MotionPreference): void => listener(preference)
    ipcRenderer.on(OVERLAY_MOTION_CHANNEL, forwardMotion)
    return () => ipcRenderer.removeListener(OVERLAY_MOTION_CHANNEL, forwardMotion)
  },
  onScreenSeen(listener) {
    const forwardScreenSeen = (_event: IpcRendererEvent, seen: boolean, announce: boolean): void => listener(seen, announce)
    ipcRenderer.on(OVERLAY_SCREEN_SEEN_CHANNEL, forwardScreenSeen)
    return () => ipcRenderer.removeListener(OVERLAY_SCREEN_SEEN_CHANNEL, forwardScreenSeen)
  },
  onScreenMark(listener) {
    const forwardScreenMark = (_event: IpcRendererEvent, screenMarkEvent: ScreenMarkOverlayEvent): void => listener(screenMarkEvent)
    ipcRenderer.on(OVERLAY_SCREEN_MARK_CHANNEL, forwardScreenMark)
    return () => ipcRenderer.removeListener(OVERLAY_SCREEN_MARK_CHANNEL, forwardScreenMark)
  },
  onAnswerCard(listener) {
    const forwardAnswerCard = (_event: IpcRendererEvent, answerCard: AnswerCardOverlayEvent): void => listener(answerCard)
    ipcRenderer.on(OVERLAY_ANSWER_CARD_CHANNEL, forwardAnswerCard)
    return () => ipcRenderer.removeListener(OVERLAY_ANSWER_CARD_CHANNEL, forwardAnswerCard)
  },
  runCardAction(action) {
    return ipcRenderer.invoke(OVERLAY_CARD_ACTION_CHANNEL, action)
  },
  setPointerMode(pointerMode: OverlayPointerMode) {
    ipcRenderer.send(OVERLAY_POINTER_MODE_CHANNEL, pointerMode)
  },
  onDismissCard(listener) {
    const forwardDismiss = (): void => listener()
    ipcRenderer.on(OVERLAY_DISMISS_CARD_CHANNEL, forwardDismiss)
    return () => ipcRenderer.removeListener(OVERLAY_DISMISS_CARD_CHANNEL, forwardDismiss)
  },
  onDrawState(listener) {
    const forwardDrawState = (_event: IpcRendererEvent, state: OverlayDrawState): void => listener(state)
    ipcRenderer.on(OVERLAY_DRAW_CHANNEL, forwardDrawState)
    return () => ipcRenderer.removeListener(OVERLAY_DRAW_CHANNEL, forwardDrawState)
  },
  reportCircle(report: OverlayCircleReport) {
    ipcRenderer.send(OVERLAY_CIRCLE_CHANNEL, report)
  },
  notePen(note: string) {
    ipcRenderer.send(OVERLAY_PEN_NOTE_CHANNEL, note)
  },
  guideAction(action: GuideAction) {
    ipcRenderer.send(OVERLAY_GUIDE_ACTION_CHANNEL, action)
  }
}

const wiserVoiceBridge: WiserVoiceBridge = {
  onVoiceCommand(listener) {
    const forwardVoiceCommand = (_event: IpcRendererEvent, command: VoiceCommand): void => listener(command)
    ipcRenderer.on(VOICE_COMMAND_CHANNEL, forwardVoiceCommand)
    return () => ipcRenderer.removeListener(VOICE_COMMAND_CHANNEL, forwardVoiceCommand)
  },
  reportVoiceStatus(status: VoiceStatus) {
    ipcRenderer.send(VOICE_STATUS_CHANNEL, status)
  },
  reportVoiceLevel(voiceLevel: VoiceLevel) {
    ipcRenderer.send(VOICE_LEVEL_CHANNEL, voiceLevel)
  },
  askDirect(audio, mimeType, durationMs) {
    return ipcRenderer.invoke(VOICE_ASK_DIRECT_CHANNEL, audio, mimeType, durationMs)
  },
  questionListen() {
    return ipcRenderer.invoke(VOICE_QUESTION_LISTEN_CHANNEL)
  },
  askHeard(heard, audio, mimeType, durationMs) {
    return ipcRenderer.invoke(VOICE_ASK_HEARD_CHANNEL, heard, audio, mimeType, durationMs)
  },
  reportDictation(event) {
    ipcRenderer.send(VOICE_DICTATION_CHANNEL, event)
  },
  dictationStart() {
    return ipcRenderer.invoke(VOICE_DICTATION_TOKEN_CHANNEL)
  },
  transcribePhrase(wav) {
    return ipcRenderer.invoke(VOICE_DICTATION_PHRASE_CHANNEL, wav)
  },
  cleanDictation(text) {
    return ipcRenderer.invoke(VOICE_DICTATION_CLEAN_CHANNEL, text)
  },
  dictationWords() {
    return ipcRenderer.invoke(VOICE_DICTATION_WORDS_CHANNEL)
  },
  onEncodeImage(encode) {
    ipcRenderer.on(VOICE_ENCODE_IMAGE_CHANNEL, (_event: IpcRendererEvent, request: ImageEncodeRequest) => {
      void encode(request)
        .catch(() => null)
        .then((bytes) => ipcRenderer.send(VOICE_ENCODED_IMAGE_CHANNEL, request.requestId, bytes))
    })
  }
}

const wiserOnboardingBridge: WiserOnboardingBridge = {
  getStatus() {
    return ipcRenderer.invoke(ONBOARDING_STATUS_CHANNEL)
  },
  perform(action) {
    return ipcRenderer.invoke(ONBOARDING_ACTION_CHANNEL, action)
  },
  getBuddy() {
    return ipcRenderer.invoke(BUDDY_GET_CHANNEL)
  },
  setBuddy(buddy) {
    return ipcRenderer.invoke(BUDDY_SET_CHANNEL, buddy)
  },
  getProfile() {
    return ipcRenderer.invoke(PROFILE_GET_CHANNEL)
  },
  setProfile(profile) {
    return ipcRenderer.invoke(PROFILE_SET_CHANNEL, profile)
  }
}

const wiserTourBridge: WiserTourBridge = {
  getBuddy() {
    return ipcRenderer.invoke(BUDDY_GET_CHANNEL)
  },
  onCardShown(listener) {
    const forwardCardShown = (_event: IpcRendererEvent, cardKind: AnswerCard['kind']): void => listener(cardKind)
    ipcRenderer.on(TOUR_CARD_SHOWN_CHANNEL, forwardCardShown)
    return () => ipcRenderer.removeListener(TOUR_CARD_SHOWN_CHANNEL, forwardCardShown)
  },
  getKeys() {
    return ipcRenderer.invoke(TOUR_KEYS_CHANNEL)
  },
  close() {
    ipcRenderer.send(TOUR_CLOSE_CHANNEL)
  }
}

const wiserAskBridge: WiserAskBridge = {
  onOpen(listener) {
    const forwardOpen = (_event: IpcRendererEvent, info: AskOpenInfo): void => listener(info)
    ipcRenderer.on(ASK_OPEN_CHANNEL, forwardOpen)
    return () => ipcRenderer.removeListener(ASK_OPEN_CHANNEL, forwardOpen)
  },
  submit(text) {
    ipcRenderer.send(ASK_SUBMIT_CHANNEL, text)
  },
  close() {
    ipcRenderer.send(ASK_CLOSE_CHANNEL)
  },
  setPen(armed) {
    ipcRenderer.send(ASK_PEN_CHANNEL, armed)
  },
  onPenState(listener) {
    const forwardPenState = (_event: IpcRendererEvent, state: AskPenState): void => listener(state)
    ipcRenderer.on(ASK_PEN_STATE_CHANNEL, forwardPenState)
    return () => ipcRenderer.removeListener(ASK_PEN_STATE_CHANNEL, forwardPenState)
  }
}

contextBridge.exposeInMainWorld('wiser', wiserOverlayBridge)
contextBridge.exposeInMainWorld('wiserAsk', wiserAskBridge)
contextBridge.exposeInMainWorld('wiserTour', wiserTourBridge)
const wiserDashboardBridge: WiserDashboardBridge = {
  list() {
    return ipcRenderer.invoke(DASHBOARD_LIST_CHANNEL)
  },
  entryAudio(id) {
    return ipcRenderer.invoke(DASHBOARD_ENTRY_AUDIO_CHANNEL, id)
  },
  remove(id) {
    return ipcRenderer.invoke(DASHBOARD_REMOVE_CHANNEL, id)
  },
  splitConversation(id) {
    return ipcRenderer.invoke(DASHBOARD_SPLIT_CHANNEL, id)
  },
  joinConversation(id) {
    return ipcRenderer.invoke(DASHBOARD_JOIN_CHANNEL, id)
  },
  clear() {
    return ipcRenderer.invoke(DASHBOARD_CLEAR_CHANNEL)
  },
  setKeeping(keep) {
    return ipcRenderer.invoke(DASHBOARD_KEEPING_CHANNEL, keep)
  },
  showCard(entryId, cardIndex) {
    ipcRenderer.send(DASHBOARD_SHOW_CARD_CHANNEL, entryId, cardIndex)
  },
  copy(text) {
    ipcRenderer.send(DASHBOARD_COPY_CHANNEL, text)
  },
  onChanged(listener) {
    const forward = (): void => listener()
    ipcRenderer.on(DASHBOARD_CHANGED_CHANNEL, forward)
    return () => ipcRenderer.removeListener(DASHBOARD_CHANGED_CHANNEL, forward)
  },
  listScraps() {
    return ipcRenderer.invoke(DASHBOARD_SCRAPS_LIST_CHANNEL)
  },
  addScrap(input) {
    return ipcRenderer.invoke(DASHBOARD_SCRAPS_ADD_CHANNEL, input)
  },
  removeScrap(id) {
    return ipcRenderer.invoke(DASHBOARD_SCRAPS_REMOVE_CHANNEL, id)
  },
  updateScrapNote(id, note) {
    return ipcRenderer.invoke(DASHBOARD_SCRAPS_UPDATE_NOTE_CHANNEL, id, note)
  },
  showScrap(id) {
    ipcRenderer.send(DASHBOARD_SCRAPS_SHOW_CHANNEL, id)
  },
  openScrapLink(id) {
    ipcRenderer.send(DASHBOARD_SCRAPS_OPEN_LINK_CHANNEL, id)
  },
  openReference(url) {
    ipcRenderer.send(DASHBOARD_OPEN_REFERENCE_CHANNEL, url)
  },
  showMorningReminder() {
    return ipcRenderer.invoke(DASHBOARD_REMINDER_NOW_CHANNEL)
  },
  showWeeklyRecap() {
    return ipcRenderer.invoke(DASHBOARD_RECAP_NOW_CHANNEL)
  },
  scrapAudio(id) {
    return ipcRenderer.invoke(DASHBOARD_SCRAPS_AUDIO_CHANNEL, id)
  },
  exportScraps() {
    return ipcRenderer.invoke(DASHBOARD_SCRAPS_EXPORT_CHANNEL)
  },
  revealScrap(id) {
    return ipcRenderer.invoke(DASHBOARD_SCRAPS_REVEAL_CHANNEL, id)
  },
  chooseVaultFolder() {
    return ipcRenderer.invoke(DASHBOARD_VAULT_CHOOSE_CHANNEL)
  },
  stopVault() {
    return ipcRenderer.invoke(DASHBOARD_VAULT_STOP_CHANNEL)
  },
  openUpdate() {
    ipcRenderer.send(DASHBOARD_UPDATE_OPEN_CHANNEL)
  },
  signIn() {
    ipcRenderer.send(DASHBOARD_SIGN_IN_CHANNEL)
  },
  signOut() {
    ipcRenderer.send(DASHBOARD_SIGN_OUT_CHANNEL)
  },
  refreshThread() {
    return ipcRenderer.invoke(DASHBOARD_THREAD_REFRESH_CHANNEL)
  },
  chat(threadId, text) {
    return ipcRenderer.invoke(DASHBOARD_CHAT_CHANNEL, threadId, text)
  },
  exploreThread(prompt) {
    ipcRenderer.send(DASHBOARD_THREAD_EXPLORE_CHANNEL, prompt)
  },
  onScrapsChanged(listener) {
    const forward = (): void => listener()
    ipcRenderer.on(DASHBOARD_SCRAPS_CHANGED_CHANNEL, forward)
    return () => ipcRenderer.removeListener(DASHBOARD_SCRAPS_CHANGED_CHANNEL, forward)
  },
  listStudyMaterials() {
    return ipcRenderer.invoke(STUDY_LIST_CHANNEL)
  },
  ingestStudyFile(input) {
    return ipcRenderer.invoke(STUDY_INGEST_FILE_CHANNEL, input)
  },
  ingestStudyUrl(url) {
    return ipcRenderer.invoke(STUDY_INGEST_URL_CHANNEL, url)
  },
  removeStudyMaterial(id) {
    return ipcRenderer.invoke(STUDY_REMOVE_CHANNEL, id)
  },
  onStudyChanged(listener) {
    const forward = (): void => listener()
    ipcRenderer.on(STUDY_CHANGED_CHANNEL, forward)
    return () => ipcRenderer.removeListener(STUDY_CHANGED_CHANNEL, forward)
  },
  generateStudyQuiz(materialId) {
    return ipcRenderer.invoke(STUDY_QUIZ_GENERATE_CHANNEL, materialId)
  },
  submitStudyQuiz(input) {
    return ipcRenderer.invoke(STUDY_QUIZ_SUBMIT_CHANNEL, input)
  },
  listQuizInsights() {
    return ipcRenderer.invoke(STUDY_QUIZ_INSIGHTS_CHANNEL)
  },
  getSettings() {
    return ipcRenderer.invoke(DASHBOARD_SETTINGS_GET_CHANNEL)
  },
  updateSettings(patch) {
    return ipcRenderer.invoke(DASHBOARD_SETTINGS_SET_CHANNEL, patch)
  },
  openTour() {
    ipcRenderer.send(DASHBOARD_OPEN_TOUR_CHANNEL)
  },
  openSetup() {
    ipcRenderer.send(DASHBOARD_OPEN_SETUP_CHANNEL)
  },
  onOpenSettings(listener) {
    const forward = (): void => listener()
    ipcRenderer.on(DASHBOARD_OPEN_SETTINGS_CHANNEL, forward)
    return () => ipcRenderer.removeListener(DASHBOARD_OPEN_SETTINGS_CHANNEL, forward)
  },
  onOpenScrapbook(listener) {
    const forward = (): void => listener()
    ipcRenderer.on(DASHBOARD_OPEN_SCRAPBOOK_CHANNEL, forward)
    return () => ipcRenderer.removeListener(DASHBOARD_OPEN_SCRAPBOOK_CHANNEL, forward)
  },
  onOpenStudy(listener) {
    const forward = (): void => listener()
    ipcRenderer.on(DASHBOARD_OPEN_STUDY_CHANNEL, forward)
    return () => ipcRenderer.removeListener(DASHBOARD_OPEN_STUDY_CHANNEL, forward)
  }
}

contextBridge.exposeInMainWorld('wiserOnboarding', wiserOnboardingBridge)
contextBridge.exposeInMainWorld('wiserDashboard', wiserDashboardBridge)
contextBridge.exposeInMainWorld('wiserVoice', wiserVoiceBridge)
