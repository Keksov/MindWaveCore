// GCY3.4 (план gnauralcity, GCY-D24): однократный перенос настроек компонента из базы журнала.
//
// До этого шага корень пользовательских данных (`user_data_root`) и умолчания нового проекта
// (`new_project_defaults`) хранились строками таблицы `app_settings` базы журнала BodyMonitor
// (`log-db.ts`, `<каталог рантайма>/var/mindwave-logs.sqlite`). Теперь их хранит сам компонент — в
// `<каталог рантайма>/var/gnaural-settings.json` (`GnauralCore/server/gnaural-settings.ts`). Этот
// модуль — сторона ХОСТА: только MindWave знает, что прежде они лежали в его базе.
//
// ПРАВИЛО ПЕРЕНОСА (GCY-D24 и риск плана «MindWave теряет проекты владельца»):
//   * файла настроек НЕТ — значения читаются из базы (теми же методами log-db, которыми их читал
//     сервер: `getProjectSettings` и `getNewProjectDefaults`, — значит, ровно то, что сервер видел
//     до шага, включая «негодная строка умолчаний = null») и пишутся в файл. Пустая база или нет
//     строк — файл с умолчаниями (`""` и `null`), как и вёл себя сервер на пустой базе;
//   * файл ЕСТЬ — база для этих настроек не читается вовсе: перенос однократный, и значения, которые
//     владелец поменял уже после переноса, не затираются старыми строками базы. Существующий файл
//     только читается — битый отказывает здесь же, при старте, а не тихой подменой умолчанием;
//   * строки базы не удаляются и не меняются: перенос — копия.
// Падение между чтением базы и записью безопасно: запись файла атомарна (временный файл + rename),
// поэтому после падения файла либо нет (следующий старт перенесёт заново из нетронутой базы), либо он
// целый. Песочница uitest задаёт свой `MW_RUNTIME_DIR` — у неё своя база и, значит, свой файл.
//
// Удалённый руками файл на следующем старте снова перенесётся из базы — то есть вернутся значения,
// которые были в базе на момент первого переноса.

import {
  createGnauralSettingsStore,
  type GnauralSettings,
  type GnauralSettingsStore,
} from "../../GnauralCore/server"
import type { LogArchiveStore } from "./log-db"
import { checkNewProjectDefaults } from "../../GnauralCore/server/noname-template"

/** Откуда переносить: две старые ручки чтения базы журнала. */
export type GnauralSettingsMigrationSource = Pick<LogArchiveStore, "getProjectSettings" | "getNewProjectDefaults">

export interface GnauralSettingsMigrationResult {
  /** true — файла не было, значения перенесены из базы; false — файл уже был, база не читалась. */
  readonly migrated: boolean
  /** Действующие настройки — прочитанные из файла после переноса или из уже существовавшего. */
  readonly settings: GnauralSettings
}

const describeSettings = (aSettings: GnauralSettings): string => {
  const root = aSettings.userDataRoot === ""
    ? 'userDataRoot="" (not set — the built-in default root applies)'
    : `userDataRoot=${JSON.stringify(aSettings.userDataRoot)}`
  const defaults = aSettings.newProjectDefaults === null
    ? "newProjectDefaults=null (not sent yet)"
    : `newProjectDefaults=${JSON.stringify(aSettings.newProjectDefaults)}`
  return `${root}, ${defaults}`
}

/** Перенести настройки из базы в файл компонента, если файла ещё нет. Одна строка лога — только
 *  когда перенос был. */
export const migrateGnauralSettingsOnce = (
  aStore: GnauralSettingsStore,
  aSource: GnauralSettingsMigrationSource,
  aLog: (aLine: string) => void = (aLine) => console.log(aLine),
): GnauralSettingsMigrationResult => {
  if (aStore.exists()) {
    return { migrated: false, settings: aStore.read() }
  }

  const settings = aStore.write({
    userDataRoot: aSource.getProjectSettings().userDataRoot,
    newProjectDefaults: aSource.getNewProjectDefaults(),
  })
  aLog(`[gnaural-settings] one-time copy from app_settings of the log database (its rows are kept) to ${aStore.filePath}: ${describeSettings(settings)}`)
  return { migrated: true, settings }
}

/** Хранилище настроек компонента для MindWave: создаётся и СРАЗУ переносится из базы — до того, как
 *  его кто-нибудь прочтёт. Порядок держит сама форма: стора, который ещё не перенёс, снаружи нет. */
export const openGnauralSettings = (
  aRuntimeDir: string,
  aSource: GnauralSettingsMigrationSource,
  aLog?: (aLine: string) => void,
): GnauralSettingsStore => {
  const store = createGnauralSettingsStore({ runtimeDir: aRuntimeDir, checkNewProjectDefaults })
  migrateGnauralSettingsOnce(store, aSource, aLog)
  return store
}
