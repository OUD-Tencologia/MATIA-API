import { AudioAnalysisJob } from './AudioAnalysisService.js'
import { AudioRagIndexer } from './AudioRagIndexer.js'
import { AudioTranscriptionJob } from './AudioTranscriptionService.js'
import { AudioWorker } from './AudioWorker.js'

/** Spec 007: liga cada tipo de job ao seu handler (chamado antes de AudioWorker.start). */
export function registerAudioJobHandlers(): void {
  AudioWorker.register('transcription', AudioTranscriptionJob)
  AudioWorker.register('reindex', AudioRagIndexer)
  AudioWorker.register('analysis', AudioAnalysisJob)
}
