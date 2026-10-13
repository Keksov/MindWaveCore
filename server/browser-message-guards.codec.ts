// gnauralcity GCY3.1: кодек значений корпуса гардов для JSON-фикстуры (`browser-message-guards.fixture.json`).
// В JSON нет undefined, NaN, ±Infinity, -0 и массива с собственными свойствами, а гарды на них отвечают
// по-своему (поле со значением undefined ≠ отсутствующее поле только для `in`, но `-0 >= 0` и
// `Number.isInteger(-0)` — уже вопросы границ). Такие значения хранятся метками `{ "$special": … }`
// и `{ "$arrayWithProps": … }`. Генератор кодирует, замок (`browser-message-guards.test.ts`) раскрывает.

const SPECIAL_KEY = "$special"
const ARRAY_WITH_PROPS_KEY = "$arrayWithProps"

type Special = "undefined" | "NaN" | "Infinity" | "-Infinity" | "-0"

const specialOf = (aValue: unknown): Special | null => {
  if (aValue === undefined) {
    return "undefined"
  }
  if (typeof aValue === "number") {
    if (Number.isNaN(aValue)) {
      return "NaN"
    }
    if (aValue === Infinity) {
      return "Infinity"
    }
    if (aValue === -Infinity) {
      return "-Infinity"
    }
    if (Object.is(aValue, -0)) {
      return "-0"
    }
  }
  return null
}

export const encodeGuardValue = (aValue: unknown): unknown => {
  const special = specialOf(aValue)
  if (special !== null) {
    return { [SPECIAL_KEY]: special }
  }
  if (Array.isArray(aValue)) {
    const items = aValue.map(encodeGuardValue)
    const ownKeys = Object.keys(aValue).filter((aKey) => !/^\d+$/u.test(aKey))
    if (ownKeys.length === 0) {
      return items
    }
    const props: Record<string, unknown> = {}
    for (const key of ownKeys) {
      props[key] = encodeGuardValue((aValue as unknown as Record<string, unknown>)[key])
    }
    return { [ARRAY_WITH_PROPS_KEY]: { items, props } }
  }
  if (typeof aValue === "object" && aValue !== null) {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(aValue)) {
      out[key] = encodeGuardValue(value)
    }
    return out
  }
  return aValue
}

export const decodeGuardValue = (aValue: unknown): unknown => {
  if (Array.isArray(aValue)) {
    return aValue.map(decodeGuardValue)
  }
  if (typeof aValue !== "object" || aValue === null) {
    return aValue
  }
  const record = aValue as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length === 1 && keys[0] === SPECIAL_KEY) {
    switch (record[SPECIAL_KEY] as Special) {
      case "undefined":
        return undefined
      case "NaN":
        return NaN
      case "Infinity":
        return Infinity
      case "-Infinity":
        return -Infinity
      case "-0":
        return -0
    }
    throw new Error(`unknown special value ${String(record[SPECIAL_KEY])}`)
  }
  if (keys.length === 1 && keys[0] === ARRAY_WITH_PROPS_KEY) {
    const { items, props } = record[ARRAY_WITH_PROPS_KEY] as { readonly items: unknown[]; readonly props: Record<string, unknown> }
    const array: unknown[] = items.map(decodeGuardValue)
    for (const [key, value] of Object.entries(props)) {
      ;(array as unknown as Record<string, unknown>)[key] = decodeGuardValue(value)
    }
    return array
  }
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    out[key] = decodeGuardValue(value)
  }
  return out
}
