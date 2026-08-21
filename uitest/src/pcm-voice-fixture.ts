// PVF4.2 (pcm-voice-file-ref, F-0036 / QA-I43): фикстура живых замков этой фичи — расписание с
// PCM-голосом и настоящие wav рядом с ним.
//
// Общая для замка T-59 (scenario-pcm-voice-file-ref) и пробника меры PVF4.1
// (probe-pcm-audio-ref): оба говорят об одном и том же документе, и расхождение фикстур сделало бы
// их измерения несравнимыми. PVF-D9: корпусная дорожка сюда не годится — корпуса нет в гите, а
// замок профиля fast обязан идти на любой машине.
import { mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

/** Имя wav, на который голос ссылается изначально, и второй — цель законного переуказания. */
export const AUDIO_A = "nature-a.wav"
export const AUDIO_B = "nature-b.wav"
/** Тот же звук, но ВЫШЕ каталога расписания: файл есть, а ссылка на него уводит за baseDir. */
export const AUDIO_OUTSIDE = "outside.wav"

// ---------- своя фикстура: два голоса и два настоящих wav рядом с расписанием ----------------------
/** 16-бит PCM WAV (моно/стерео, любая частота) — ровно то, что читает GnauralWavReader.pas. */
export const wavBytes = (aSeconds: number, aFreq: number): Buffer => {
  const rate = 44_100
  const channels = 2
  const frames = rate * aSeconds
  const data = Buffer.alloc(frames * channels * 2)
  for (let i = 0; i < frames; i += 1) {
    const v = Math.round(Math.sin((2 * Math.PI * aFreq * i) / rate) * 8000)
    data.writeInt16LE(v, i * 4)
    data.writeInt16LE(v, i * 4 + 2)
  }
  const head = Buffer.alloc(44)
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8)
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20)
  head.writeUInt16LE(channels, 22); head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * channels * 2, 28); head.writeUInt16LE(channels * 2, 32); head.writeUInt16LE(16, 34)
  head.write("data", 36); head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

/**
 * Расписание формы корпуса: <description> ПЕРЕД <id>/<type>, без отступов, root <schedule>.
 *
 * Оба голоса НЕТОНАЛЬНЫЕ (шум + PCM, basefreq=0) — и это не украшение, а условие достижимости
 * жеста. Раскладка по умолчанию (GT-D13, use-gtrack-lanes: defaultLanes) даёт свою дорожку только
 * ТОНАЛЬНЫМ голосам — иначе ForestMeditation открывалась бы стеной из 31 дорожки, — а PCM-голос
 * попадает в редактор лишь на дорожке. Расписание БЕЗ тональных голосов падает в запасную ветку:
 * ОДНА дорожка «Громкость» со ВСЕМИ голосами. Так оба бара оказываются в редакторе сразу, без
 * лишних жестов настройки — проверено пробником (2 бара: «Meditative voice» и «nature-a.wav»).
 */
export const FIXTURE_XML = `<!-- See http://gnaural.sourceforge.net -->
<schedule>
<gnauralfile_version>1.20101006</gnauralfile_version>
<gnaural_version>1.0.20101006</gnaural_version>
<title>PCM voice file ref</title>
<schedule_description>uitest fixture for F-0036</schedule_description>
<author>uitest</author>
<totaltime>40</totaltime>
<voicecount>2</voicecount>
<totalentrycount>4</totalentrycount>
<loops>1</loops>
<overallvolume_left>1</overallvolume_left>
<overallvolume_right>1</overallvolume_right>
<stereoswap>0</stereoswap>
<graphview>1</graphview>
<voice>
<description>Meditative voice</description>
<id>0</id>
<type>1</type>
<voice_state>1</voice_state>
<voice_hide>0</voice_hide>
<voice_mute>0</voice_mute>
<voice_mono>0</voice_mono>
<entrycount>2</entrycount>
<entries>
<entry duration="20" basefreq="0" beatfreq="0" volume_left="0.6" volume_right="0.6"/>
<entry duration="20" basefreq="0" beatfreq="0" volume_left="0.4" volume_right="0.4"/>
</entries>
</voice>
<voice>
<description>${AUDIO_A}</description>
<id>1</id>
<type>2</type>
<voice_state>0</voice_state>
<voice_hide>0</voice_hide>
<voice_mute>0</voice_mute>
<voice_mono>0</voice_mono>
<entrycount>2</entrycount>
<entries>
<entry duration="20" basefreq="0" beatfreq="0" volume_left="0.2" volume_right="0.2"/>
<entry duration="20" basefreq="0" beatfreq="0" volume_left="0.2" volume_right="0.2"/>
</entries>
</voice>
</schedule>
`


/**
 * Разложить фикстуру в свежий каталог песочницы и вернуть его. Внутри `files/PcmVoiceRef/` —
 * расписание и два wav; ЕЩЁ ОДИН wav кладётся уровнем выше (`files/outside.wav`), чтобы у меры
 * PVF4.1 был вход «файл существует, но ссылка уводит за каталог документа»: отказ по нему обязан
 * быть отказом ПАРСЕРА про baseDir, а не про отсутствие файла.
 */
export async function createPcmFixtureSandbox(aName: string): Promise<string> {
  const sandboxDir = join(tmpdir(), "mindwave-uitest", `${aName}-${Date.now()}-${process.pid}`)
  const filesDir = join(sandboxDir, "files")
  const fixtureDir = join(filesDir, "PcmVoiceRef")
  await mkdir(fixtureDir, { recursive: true })
  await writeFile(join(fixtureDir, "PcmVoiceRef.gnaural"), FIXTURE_XML, "utf8")
  await writeFile(join(fixtureDir, AUDIO_A), wavBytes(4, 220))
  await writeFile(join(fixtureDir, AUDIO_B), wavBytes(4, 330))
  await writeFile(join(filesDir, AUDIO_OUTSIDE), wavBytes(4, 440))
  return sandboxDir
}
