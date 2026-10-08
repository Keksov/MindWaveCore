import en from './locales/en.json'
import ru from './locales/ru.json'
// GCY1.3: the panel framework's own captions (`panel.*`) moved to HostKitCore together with it.
import panelEn from '@panel/locales/en.json'
import panelRu from '@panel/locales/ru.json'
import { registeredModules, type LocaleMessages, type MessageTree } from '../modules'

type MutableMessageTree = Record<string, unknown>

function isMessageTree(value: unknown): value is MutableMessageTree {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function mergeMessageTrees(target: MutableMessageTree, source: MessageTree): MutableMessageTree {
  const result: MutableMessageTree = { ...target }

  for (const [key, sourceValue] of Object.entries(source)) {
    const targetValue = result[key]
    result[key] = isMessageTree(targetValue) && isMessageTree(sourceValue)
      ? mergeMessageTrees(targetValue, sourceValue)
      : sourceValue
  }

  return result
}

function mergeLocaleMessages(...bundles: readonly LocaleMessages[]): LocaleMessages {
  const result: Record<string, MutableMessageTree> = {}

  for (const bundle of bundles) {
    for (const [locale, messages] of Object.entries(bundle)) {
      result[locale] = result[locale] === undefined
        ? { ...messages }
        : mergeMessageTrees(result[locale], messages)
    }
  }

  return result as LocaleMessages
}

const moduleMessages = registeredModules.map((module) => module.messages)

const hostMessages: LocaleMessages = { en, ru }

// Right after the host's own: `panel` was the last branch of the host locales, so the merged tree
// keeps its former key order, and modules still merge on top exactly as before.
const panelMessages: LocaleMessages = { en: panelEn, ru: panelRu }

export default mergeLocaleMessages(hostMessages, panelMessages, ...moduleMessages)
