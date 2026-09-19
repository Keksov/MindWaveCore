// NP6.4 — СОСТАВ РАЗДЕЛА МЕНЮ ДЛЯ ЖИВЫХ ПРОБ: ЧИТАЕМ РЕЕСТР, А НЕ ПЕРЕПИСЫВАЕМ ЕГО.
//
// ЗАЧЕМ ЭТОТ МОДУЛЬ ПОЯВИЛСЯ. Пробы NP3.3 и NP5.2 держали состав разделов «Проект» и «Голос»
// ЛИТЕРАЛЬНЫМИ списками иконок. Список — третья копия одного и того же знания: первая живёт в
// решении NP-D10, вторая — в реестре `GnauralCore/ui/composables/editor-commands.ts` (и заперта
// юнитом `editor-commands.test.ts`, который сверяет id листьев каждого раздела). ЗАМЕРЕНО: NP5.2
// законно привёл в «Проект» команду `project.addVoice`, а NP5.3 — `voice.duplicate` в «Голос», и
// обе пробы покраснели НЕ на своём предмете, сказав про себя лишь «списки не совпали».
//
// ЧТО ЖИВАЯ ПРОБА ПРОВЕРЯЕТ НА САМОМ ДЕЛЕ. Не «каким должен быть раздел» — это работа решения и
// юнита реестра, — а то, что МЕЖДУ реестром и экраном ничего не потерялось и не переставилось:
// между ними стоят `buildMenuModel` и `AppMenuList`, и ни один из них юнитом не проходит (шапки
// обеих проб говорят об этом дословно). Поэтому ожидание берётся ИЗ РЕЕСТРА: новая законная
// команда попадает в него и в экран одновременно, проба остаётся зелёной, а РАСХОЖДЕНИЕ называет
// поимённо — какого пункта на экране нет и какой лишний (`describeMenuSection`).
//
// ПОЧЕМУ ЭТО НЕ ОСЛАБЛЕНИЕ. Порядок раздела по-прежнему заперт целиком (сравнение списков, а не
// «все на месте»), плюс каждая проба отдельно утверждает ЯКОРЬ своего шага — пункт, о котором
// говорит её собственное решение («Новый» первым в «Проекте», «Добавить голос…» последним). Такой
// якорь не протухает: команда, ради которой написан шаг, из его решения никуда не денется.
//
// ПОЧЕМУ ЧТЕНИЕМ ИСХОДНИКА, А НЕ ЧЕРЕЗ ЖИВОЕ ПРИЛОЖЕНИЕ. Реестр — обычный модуль страницы, наружу
// (в `$pinia`, в `window`) он не смотрит, и заводить ради проб публичный вывод значило бы менять
// продакшен ради теста. Исходник же здесь рядом и является той самой единственной правдой; если
// собранная сборка от него отстала, пробы об этом скажут — и это тоже верная новость.
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const registryPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..", "..", "..", "GnauralCore", "ui", "composables", "editor-commands.ts",
)

/** Команда реестра в том виде, в каком её видит меню: id, иконка, раздел. */
export interface RegistryCommand {
  readonly id: string
  readonly icon: string
  readonly group: string
}

/**
 * Разбор реестра. Разбирается НЕ весь файл, а тело `buildEditorCommands` — единственного места, где
 * команды перечислены; ниже по файлу `id:` встречается только как `id: aCommand.id`/`id: groupId`,
 * без кавычек, и под шаблон не попадает.
 *
 * Каждый объект команды обязан дать ВСЕ ТРИ поля. Недостача — это ошибка разбора, и она БРОСАЕТСЯ:
 * молча вернуть половину реестра значило бы завести ровно ту проверку, которая сходится сама собой.
 */
export function readEditorCommandRegistry(): RegistryCommand[] {
  const source = readFileSync(registryPath, "utf8")
  const start = source.indexOf("export function buildEditorCommands")
  if (start < 0) {
    throw new Error(`реестр команд не разобран: в ${registryPath} нет buildEditorCommands`)
  }

  const body = source.slice(start)
  const heads = [...body.matchAll(/\bid: '([^']+)'/gu)]
  if (heads.length === 0) {
    throw new Error(`реестр команд не разобран: в ${registryPath} не нашлось ни одной команды`)
  }

  return heads.map((aHead, aAt) => {
    const from = aHead.index ?? 0
    const to = aAt + 1 < heads.length ? (heads[aAt + 1]?.index ?? body.length) : body.length
    const chunk = body.slice(from, to)
    const icon = /\bicon: '([^']+)'/u.exec(chunk)?.[1]
    const group = /\bgroup: '([^']+)'/u.exec(chunk)?.[1]
    if (icon === undefined || group === undefined) {
      throw new Error(`реестр команд не разобран: у ${aHead[1]} нет icon/group (${registryPath})`)
    }

    return { id: aHead[1]!, icon, group }
  })
}

/**
 * Раздел меню целиком, В ПОРЯДКЕ РЕЕСТРА, — то есть ровно в том порядке, в каком `buildMenuModel`
 * раскладывает его по экрану (он фильтрует массив, не пересортировывая его).
 *
 * Иконки обязаны быть УНИКАЛЬНЫ внутри раздела: пробы адресуют пункт именно иконкой (подписи
 * зависят от языка), и повтор означал бы, что жест кликает не туда, о чём сама проба не узнает.
 */
export function menuSection(aGroup: string): RegistryCommand[] {
  const section = readEditorCommandRegistry().filter((aCommand) => aCommand.group === aGroup)
  if (section.length === 0) {
    throw new Error(`реестр команд не разобран: раздел «${aGroup}» пуст`)
  }

  const icons = section.map((aCommand) => aCommand.icon)
  if (new Set(icons).size !== icons.length) {
    throw new Error(`иконки раздела «${aGroup}» не уникальны: ${icons.join(", ")} — жест проб адресует пункт иконкой`)
  }

  return section
}

/** Иконки раздела в порядке реестра — ожидание для сравнения с экраном. */
export const menuSectionIcons = (aGroup: string): string[] => menuSection(aGroup).map((aCommand) => aCommand.icon)

/**
 * Что именно разошлось. Пункты называются по id реестра (иконка сама по себе ничего не говорит
 * читателю отчёта), а порядок показывается обоими списками — иначе перестановка выглядела бы как
 * «ничего не пропало», хотя предмет проверки именно она.
 */
export function describeMenuSection(aExpected: readonly RegistryCommand[], aOnScreen: readonly string[]): string {
  const expectedIcons = aExpected.map((aCommand) => aCommand.icon)
  const nameOf = (aIcon: string): string =>
    `${aExpected.find((aCommand) => aCommand.icon === aIcon)?.id ?? "неизвестная команда"} (${aIcon})`

  if (JSON.stringify(expectedIcons) === JSON.stringify(aOnScreen)) {
    return `реестр и экран совпали: ${aExpected.map((aCommand) => `${aCommand.id}=${aCommand.icon}`).join(", ")}`
  }

  const missing = expectedIcons.filter((aIcon) => !aOnScreen.includes(aIcon)).map(nameOf)
  const extra = aOnScreen.filter((aIcon) => !expectedIcons.includes(aIcon)).map(nameOf)
  const reordered = missing.length === 0 && extra.length === 0

  return [
    `реестр ${JSON.stringify(expectedIcons)} / экран ${JSON.stringify(aOnScreen)}`,
    missing.length === 0 ? "" : `НА ЭКРАНЕ НЕТ: ${missing.join(", ")}`,
    extra.length === 0 ? "" : `НА ЭКРАНЕ ЛИШНЕЕ: ${extra.join(", ")}`,
    reordered ? "состав тот же — РАЗОШЁЛСЯ ПОРЯДОК" : "",
  ].filter((aPart) => aPart !== "").join("; ")
}
