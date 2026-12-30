// One instance per LAN MQTT session. Only project known print fields. Reports
// are deltas, so the absence of a field is different from an explicit zero.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { studioPaths } from './studio.mjs'

const states = new Map([
  ['RUNNING', 'printing'], ['PAUSE', 'paused'], ['IDLE', 'idle'],
  ['FINISH', 'finished'], ['FAILED', 'failed'], ['PREPARE', 'preparing'],
  ['SLICING', 'preparing'], ['INIT', 'preparing'],
])
const speeds = [null, 'Silent', 'Standard', 'Sport', 'Ludicrous']
const activeStates = new Set(['printing', 'paused', 'preparing'])
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const rows = value => Array.isArray(value) ? value.filter(isObject) : []
const unknownHeat = () => ({ current: null, target: null })
const unknownJob = () => ({ job: null, percent: null, minutes: null, layer: null, layers: null })
const emptySlot = () => ({ material: null, color: null, remaining: null, empty: false })

// Bambu Studio ships model-specific dictionaries. Load them only if an alert
// arrives. The paths use stock filenames, never values supplied by the printer.
const dictionaryIds = new Map(Object.entries({
  H2S: '093', H2D: '094', H2DPRO: '239', H2C: '31B', X2D: '20P',
  P2S: '22E', A2L: '26A', H3C: '32X', P3C: '331',
}))
const dictionaries = new Map()
const hex8 = n => n.toString(16).padStart(8, '0').toUpperCase()

function dictionary(id) {
  if (dictionaries.has(id)) return dictionaries.get(id)
  const entries = new Map()
  try {
    const file = join(studioPaths().resources, 'hms', 'hms_en_' + id + '.json')
    const { data } = JSON.parse(readFileSync(file, 'utf8'))
    for (const section of [data.device_hms, data.device_error]) {
      for (const { ecode, intro } of rows(section?.en)) {
        if (typeof ecode !== 'string' || typeof intro !== 'string') continue
        const text = intro.replace(/\s+/g, ' ').trim()
        if (!/[<>\p{Cc}\p{Cf}]/u.test(text)) entries.set(ecode.toUpperCase(), text)
      }
    }
  } catch {
    // The dashboard also runs without Studio. Keep the numeric code usable.
  }
  dictionaries.set(id, entries)
  return entries
}

function description(model, code) {
  const id = dictionaryIds.get(model)
  if (id) return dictionary(id).get(code)
  // Older models lack a dedicated file. Use common messages only if at
  // least two installed dictionaries recognize the code and all agree.
  const messages = [...dictionaryIds.values()].map(key => dictionary(key).get(code))
    .filter(text => text !== undefined)
  if (messages.length >= 2 && new Set(messages).size === 1) return messages[0]
}

function detail(label, text) {
  if (!text) return label
  const summary = text.length <= 175 ? text : text.slice(0, 172).replace(/\s+\S*$/, '') + '…'
  return label + ' · ' + summary
}

const maxIssues = 12

function hmsAlert(model, items) {
  // Keep the legacy summary count, but show each identifiable issue only once.
  const issues = new Map()
  let count = 0
  let first = null
  let valid = items.length === 0
  for (const row of rows(items)) {
    const attr = integer(row.attr)
    const code = integer(row.code)
    if (attr === null && code === null) continue
    valid = true
    let label = 'Printer alert'
    let message = 'Printer alert · Incomplete HMS code'
    if (attr !== null && code !== null) {
      const key = hex8(attr) + hex8(code)
      // First-layer inspection is progress. Empty Studio entries are silent.
      if (key === '0C0003000003000B' || key === '0000000000000000') continue
      const text = description(model, key)
      if (text === '') continue
      label = 'HMS ' + key.match(/.{4}/g).join('-')
      message = detail(label, text)
      first ??= message
    }
    if (issues.size < maxIssues) issues.set(label, { label, detail: message })
    count++
  }
  if (!valid) return undefined
  return count ? {
    label: count + (count === 1 ? ' printer alert' : ' printer alerts'),
    detail: first, issues: [...issues.values()],
  } : null
}

function wifiHeartbeat(p) {
  if (p.command !== 'push_status') return false
  const signal = typeof p.wifi_signal === 'string' ? p.wifi_signal.replace(/ ?dBm$/i, '') : p.wifi_signal
  return number(signal, -1, -127) !== null
}

function number(value, max, min = 0) {
  if (typeof value === 'string' && /^-?\d{1,12}(?:\.\d{1,8})?$/.test(value)) value = Number(value)
  return Number.isFinite(value) && value >= min && value <= max ? value : null
}

function integer(value, max = 0xffffffff, min = 0) {
  const n = number(value, max, min)
  return Number.isInteger(n) ? n : null
}

function hex(value) {
  if (typeof value === 'string' && /^[a-f\d]{1,13}$/i.test(value)) return parseInt(value, 16)
  return integer(value)
}

function jobTitle(value) {
  if (typeof value !== 'string' || value.length > 512 || /[<>\p{Cc}\p{Cf}]/u.test(value)) return null
  // Do not expose network URLs, directories, or query parameters.
  if (/:\/\/|[?#]/.test(value)) return null
  return value.split(/[\\/]/).at(-1).trim().slice(0, 144) || null
}

function packedHeat(value, max, now) {
  const packed = integer(value)
  if (packed === null) return null
  const heat = { current: number(packed & 0xffff, max), target: number(packed >>> 16, max) }
  if (now != null && heat.current !== null) heat.at = now
  return heat
}

function updateHeat(heat, data, key, max, packed, now) {
  const values = packedHeat(packed, max, now)
  if (values) {
    Object.assign(heat, values)
    return true
  }
  const current = number(data[key + '_temper'], max, -40)
  const target = number(data[key + '_target_temper'], max)
  if (current !== null) {
    heat.current = current
    if (now != null) heat.at = now
  }
  if (target !== null) heat.target = target
  return current !== null || target !== null
}

const materialPattern = /^(?:PLA|PETG|ABS|ASA|TPU|TPE|PET|PC|PA(?:6|12|HT)?|PVA|PCTG|PPS|PPA|HIPS|Support)(?:[ -](?:CF|GF|HF|HT|Silk|Basic|Matte|Plus|Pro|Lite|Tough|Metal|Wood|Glow|Marble|Sparkle|Translucent|Aero|Rapid|High Speed|Support|95A|90A|85A|PLA|PETG|W|G|AMS))*[+]?$/i

function updateSlot(previous, tray) {
  let slot = previous.conflict ? emptySlot() : { ...previous }
  const state = integer(tray.state)
  if (tray.tray_type === 'Empty' || (state !== null && !(state & 1) && !(state & 4))) {
    return { ...emptySlot(), empty: true }
  }
  // A spool is present, but its previous profile is no longer known.
  if (state === 9 && !tray.tray_type) return emptySlot()
  const id = tray.tag_uid
  // A stable local alias lets a roll follow a slot change. Never forward a raw RFID.
  const tag = typeof id === 'string' && /^[a-f0-9]{8,32}$/i.test(id) && !/^0+$/.test(id)
    ? createHash('sha256').update('roll/'+id.toUpperCase()).digest('hex').slice(0,24) : null
  if ('tag_uid' in tray && slot.tag && tag !== slot.tag) slot = emptySlot()
  if ('tray_type' in tray) {
    const name = typeof tray.tray_type === 'string' ? tray.tray_type.trim() : ''
    const material = name.length <= 48 && materialPattern.test(name) ? name : null
    if (material !== slot.material && slot.material) slot = emptySlot()
    slot.material = material
  }
  if (tag) slot.tag = tag
  if ('tray_color' in tray) {
    const color = tray.tray_color
    slot.color = typeof color === 'string' && /^[\da-f]{6}(?:[\da-f]{2})?$/i.test(color)
      && color !== '00000000' ? '#' + color.slice(0, 6).toLowerCase() : null
  }
  if (slot.material || slot.color || (state !== null && (state & 1))) slot.empty = false
  // A newly identified roll must not inherit the last roll's percentage or
  // temperature bounds. Accept fresh measurements from this same report.
  if (slot.tag !== previous.tag || (previous.color && slot.color !== previous.color)) {
    slot.remaining = null
    delete slot.nozzleMin
    delete slot.nozzleMax
  }
  if ('remain' in tray) slot.remaining = integer(tray.remain, 100)
  if ('nozzle_temp_min' in tray) slot.nozzleMin = integer(tray.nozzle_temp_min, 500, 1)
  if ('nozzle_temp_max' in tray) slot.nozzleMax = integer(tray.nozzle_temp_max, 500, 1)
  if (slot.empty || ('tray_type' in tray && !slot.material) ||
      slot.nozzleMin === null || slot.nozzleMax === null || slot.nozzleMin >= slot.nozzleMax) {
    delete slot.nozzleMin
    delete slot.nozzleMax
  }
  return slot
}

class Filaments {
  units = new Map()
  legacySource = null

  update(ams) {
    if (!isObject(ams)) return false
    let changed = false
    if ('tray_now' in ams) {
      const tray = integer(ams.tray_now, 255)
      changed = tray !== null
      // Legacy feeds use four slots per unit. 254/255 mean external/none.
      this.legacySource = tray === null || tray >= 254 ? null
        : tray >= 128 ? tray * 256 : (tray >> 2) * 256 + (tray & 3)
    }
    if (Array.isArray(ams.ams) && ams.ams.length === 0) {
      this.units.clear()
      this.legacySource = null
      return true
    }
    const seen = new Map()
    for (const data of rows(ams.ams)) {
      const id = integer(data.id, 135)
      if (id === null) continue
      const unit = this.units.get(id) ?? { slots: new Map(), zones: new Map(), humidity: null, type: null }
      const info = hex(data.info)
      if (info !== null) unit.type = info & 15
      // 'humidity' is an index (1–5). Only humidity_raw is a percentage.
      if ('humidity_raw' in data) unit.humidity = integer(data.humidity_raw, 100, 1)
      if ('temp' in data) unit.temperature = number(data.temp, 150, -30)
      for (const zone of rows(data.zone_info)) {
        const zoneId = integer(zone.zone_id, 15)
        if (zoneId !== null && 'humidity_raw' in zone) {
          unit.zones.set(zoneId, integer(zone.humidity_raw, 100, 1))
        }
      }
      for (const tray of rows(data.tray)) {
        const index = integer(tray.id, 8)
        if (index === null) continue
        const key = id * 256 + index
        const slot = updateSlot(unit.slots.get(index) ?? emptySlot(), tray)
        const signature = JSON.stringify(slot)
        if (seen.has(key) && seen.get(key) !== signature) {
          unit.slots.set(index, { ...emptySlot(), conflict: true })
          seen.set(key, null)
        } else {
          unit.slots.set(index, slot)
          seen.set(key, signature)
        }
      }
      this.units.set(id, unit)
      changed = true
    }
    // Only conventional four-slot AMS units use this mask layout.
    const bits = hex(ams.tray_exist_bits)
    if (bits !== null) {
      for (const [id, unit] of this.units) {
        if (id >= 4 || unit.type === 6 || unit.type === 7) continue
        for (const [index, slot] of unit.slots) {
          if (index >= 4 || slot.conflict) continue
          if (!(bits & (1 << (id * 4 + index)))) unit.slots.set(index, { ...emptySlot(), empty: true })
          else slot.empty = false
        }
      }
      changed = true
    }
    return changed
  }

  snapshot(source) {
    const byId = ([a], [b]) => a - b
    return [...this.units].sort(byId).map(([id, unit]) => ({
      id,
      name: unit.type === 6 ? 'AMS 3H' : unit.type === 7 ? 'AMS 3P'
        : id >= 128 ? 'AMS HT ' + (id - 127) : 'AMS ' + (id + 1),
      humidity: unit.humidity,
      ...(unit.temperature != null ? {temperature:unit.temperature} : {}),
      zones: [...unit.zones].sort(byId).map(([index, humidity]) => ({ name: 'Z' + (index + 1), humidity })),
      slots: [...unit.slots].sort(byId).map(([index, slot]) => ({
        number: index + 1, material: slot.material, color: slot.color,
        remaining: slot.remaining, empty: slot.empty,
        ...(slot.conflict ? {conflict:true} : {}),
        ...(slot.tag && !slot.empty ? {tag:slot.tag} : {}),
        ...(slot.material && slot.nozzleMin != null && slot.nozzleMax != null
          ? {nozzleMin:slot.nozzleMin, nozzleMax:slot.nozzleMax} : {}),
        active: !slot.empty && !slot.conflict && source === id * 256 + index,
      })),
    }))
  }
}

// Modern device reports pack the actual and target temperatures into one
// 32-bit integer, and the AMS unit and slot into the high and low bytes of snow.
class Tools {
  heads = new Map()
  selected = null
  mounted = null
  rackKnown = false

  constructor(model) {
    this.count = model === 'H3C' ? 9 : model === 'P3C' ? 7 : 0
    this.dual = ['H2C', 'H2D', 'H2D PRO', 'H2DPRO', 'X2D'].includes(model)
    if (!this.dual) this.selected = 0
  }

  update(device, now) {
    let changed = false
    const ext = device?.extruder
    const state = integer(ext?.state)
    if (state !== null) {
      const index = (state >> 4) & 15
      this.selected = integer(index, 1)
      if ((state & 15) === 2) this.dual = true
      changed = true
    }
    for (const info of rows(ext?.info)) {
      const id = integer(info.id, 1)
      if (id === null) continue
      const heat = packedHeat(info.temp, 500, now)
      const source = integer(info.snow, 65535)
      if (!heat && source === null) continue
      const head = this.heads.get(id) ?? {}
      if (heat) head.heat = heat
      if (source !== null) head.source = source
      this.heads.set(id, head)
      changed = true
    }
    // On a tool changer, an extruder temperature may belong to a recently
    // parked tool. addr_id stays with the tool even when its live id changes.
    if (this.count) {
      for (const info of rows(device?.nozzle?.info)) {
        const id = integer(info.id, 255)
        const addr = integer(info.addr_id, this.count - 1)
        if (id === null || addr === null) continue
        if (id < 16) {
          if (this.mounted?.addr !== addr) this.mounted = { addr }
          if ('temp' in info) this.mounted.heat = packedHeat(info.temp, 500, now)
          if ('snow' in info) this.mounted.source = integer(info.snow, 65535)
        } else if (id === 16 + addr && this.mounted?.addr === addr) {
          this.mounted = null
        } else continue
        this.rackKnown = true
        changed = true
      }
    }
    return changed
  }

  snapshot(fallbackHeat, legacySource) {
    const head = this.heads.get(this.selected)
    if (this.rackKnown) {
      return {
        tool: this.mounted ? 'T' + (this.mounted.addr + 1) : null,
        nozzle: this.mounted?.heat ?? unknownHeat(),
        source: this.mounted?.source ?? null,
      }
    }
    return {
      tool: this.dual && this.selected !== null ? ['Right', 'Left'][this.selected] : null,
      nozzle: head?.heat ?? fallbackHeat,
      source: head?.source ?? (this.dual || this.count ? null : legacySource),
    }
  }
}

// The dashboard merges sparse updates for display. A print review also needs
// to know which fields actually arrived, when they arrived, and whether the
// conditions changed and reverted while an owner was reading a review.
// This evidence is private to a single, non-retained monitoring connection.
export const printFreshness = 90000
class PrintReadings {
  fields = {state:'unknown'}
  slots = new Map()
  revision = 0

  record(target, key, value, now) {
    const stamp = key + 'At'
    if (target[key] !== value || now < target[stamp] || now - target[stamp] > printFreshness) this.revision++
    target[key] = value
    target[stamp] = now
  }

  update(p, filaments, now) {
    const add = (key, value) => this.record(this.fields, key, value, now)
    if ('gcode_state' in p) add('state', states.get(p.gcode_state) ?? 'unknown')
    // Job activity can arrive before its new state in a later delta.
    const progress = number(p.mc_percent, 100)
    if (this.fields.state === 'idle' && (number(p.mc_remaining_time, 1000000) > 0 ||
        (progress > 0 && progress < 100))) add('state', 'unknown')
    if ('print_error' in p) add('error', integer(p.print_error))
    // Even messages suppressed by an installed dictionary require Studio
    // review. Only an explicit empty list clears the private HMS check.
    if ('hms' in p) add('hms', Array.isArray(p.hms) ? p.hms.length : null)
    if ('nozzle_diameter' in p) add('diameter', number(p.nozzle_diameter, 2, 0.01))
    if (!('ams' in p)) return
    const ams = p.ams
    const invalidate = () => {
      this.slots.clear()
      this.revision++
    }
    if (!isObject(ams)) return invalidate()
    if ('tray_exist_bits' in ams) add('trayMask', hex(ams.tray_exist_bits))
    if ('ams_exist_bits' in ams) add('unitMask', hex(ams.ams_exist_bits))
    if ('ams' in ams && (!Array.isArray(ams.ams) || !ams.ams.length)) return invalidate()
    const seen = new Set()
    for (const data of ams.ams ?? []) {
      if (!isObject(data) || ('tray' in data && !Array.isArray(data.tray))) return invalidate()
      const id = integer(data.id, 135)
      if (id === null || ('info' in data && hex(data.info) === null)) return invalidate()
      const unit = filaments.units.get(id)
      for (const tray of data.tray ?? []) {
        if (!isObject(tray)) return invalidate()
        const index = integer(tray.id, 8)
        const key = id * 256 + index
        if (index === null || seen.has(key) || ('state' in tray && integer(tray.state) === null)) return invalidate()
        seen.add(key)
        const slot = unit.slots.get(index)
        const profile = typeof tray.tray_info_idx === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(tray.tray_info_idx)
          ? tray.tray_info_idx : null
        let entry = this.slots.get(key)
        // A changed roll cannot inherit its predecessor's observations. In
        // particular, receiving a percentage alone never refreshes material.
        if (!entry || entry.empty !== slot.empty || entry.tag !== slot.tag ||
            (entry.material && slot.material !== entry.material) ||
            (entry.color && slot.color !== entry.color) ||
            ('tray_info_idx' in tray && 'profile' in entry && profile !== entry.profile)) {
          entry = {unit:id, number:index+1, empty:slot.empty, tag:slot.tag}
          this.slots.set(key, entry)
          this.revision++
        }
        if (slot.empty || slot.conflict) continue
        const note = (key, value) => this.record(entry, key, value, now)
        if ('tray_type' in tray) note('material', slot.material)
        if ('tray_color' in tray) note('color', slot.color)
        if ('tag_uid' in tray) note('tag', slot.tag)
        if ('tray_info_idx' in tray) note('profile', profile)
        if ('remain' in tray) note('remaining', slot.remaining)
        if ('nozzle_temp_min' in tray) note('nozzleMin', integer(tray.nozzle_temp_min, 500, 1))
        if ('nozzle_temp_max' in tray) note('nozzleMax', integer(tray.nozzle_temp_max, 500, 1))
      }
    }
    // Presence bits can change without any accompanying tray records.
    for (const [key, slot] of this.slots) {
      const unit = filaments.units.get(slot.unit)
      const absent = slot.unit < 4 && this.fields.unitMask != null && !(this.fields.unitMask & (1 << slot.unit))
      const empty = absent || unit.slots.get(slot.number - 1).empty
      if (slot.empty !== empty) {
        this.slots.set(key, {unit:slot.unit, number:slot.number, empty})
        this.revision++
      }
      const entry = this.slots.get(key)
      if (entry.type !== unit.type) {
        entry.type = unit.type
        this.revision++
      }
    }
  }

  snapshot() {
    return {...this.fields, revision:this.revision, slots:[...this.slots.values()].map(slot => ({...slot}))}
  }
}

export class Telemetry {
  readingAt = null
  estimateAt = null
  jobAt = null
  #status = {
    state: 'unknown', ...unknownJob(), nozzle: unknownHeat(), bed: unknownHeat(),
    chamber: unknownHeat(), speed: null, updatedAt: null,
  }
  #tools
  #model
  #hasChamber
  #filaments = new Filaments()
  #print = new PrintReadings()
  #identity = {}
  #error = null
  #hms = null

  constructor(model) {
    this.#model = String(model ?? '').toUpperCase().replace(/\s+/g, '').replace(/^BAMBULAB/, '')
    this.#hasChamber = !['P1P', 'P1S', 'A1', 'A1MINI', 'A2L'].includes(this.#model)
    this.#tools = new Tools(this.#model)
  }

  #updateJob(p) {
    const s = this.#status
    const hasState = typeof p.gcode_state === 'string' && !!p.gcode_state
    const state = hasState ? states.get(p.gcode_state) ?? 'unknown' : s.state
    const title = jobTitle(p.subtask_name)
    const file = jobTitle(p.gcode_file)
    const identity = {}
    if (title) identity.title = title
    if (file) identity.file = file
    for (const key of ['task_id', 'subtask_id', 'gcode_start_time']) {
      const id = p[key]
      if ((typeof id === 'string' && /^[\w-]{1,64}$/.test(id) && id !== '0') ||
          (Number.isSafeInteger(id) && id > 0)) identity[key] = String(id)
    }
    const different = Object.entries(identity).some(([k, v]) => this.#identity[k] && this.#identity[k] !== v)
    const restart = activeStates.has(state) && ['idle', 'finished', 'failed'].includes(s.state)
    if (different || restart || state === 'idle') {
      this.#identity = {}
      Object.assign(s, unknownJob())
    }
    s.state = state
    if (state === 'idle') return hasState
    Object.assign(this.#identity, identity)
    s.job = this.#identity.title ?? this.#identity.file ?? null
    let changed = hasState || Object.keys(identity).length > 0
    // mc_remaining_time is in minutes on the printer's MQTT report topic.
    const metrics = {
      percent: number(p.mc_percent, 100), minutes: integer(p.mc_remaining_time, 1_000_000),
      layer: integer(p.layer_num, 1_000_000), layers: integer(p.total_layer_num, 1_000_000, 1),
    }
    for (const [key, value] of Object.entries(metrics)) {
      if (value === null) continue
      s[key] = value
      changed = true
    }
    if (s.layers !== null && s.layer > s.layers) s.layers = null
    return changed
  }

  ingest(report, now = Date.now()) {
    const p = report?.print
    if (!isObject(p) || !Number.isSafeInteger(now)) return false
    const s = this.#status
    let changed = this.#updateJob(p)
    if (changed) this.jobAt=now
    // Device meter in hours. Never use a job duration, a stage's total_time,
    // uptime, or time spent connected. Many reports contain only changes.
    const hours = integer(p.printer?.print_time, 1_000_000)
    if (hours !== null) {
      s.lifetimeHours = hours
      s.lifetimeAt = now
      changed = true
    }
    if (s.minutes === null) this.estimateAt=null
    else if (integer(p.mc_remaining_time, 1_000_000) !== null) this.estimateAt=now
    const selected = this.#tools.selected
    changed = this.#tools.update(p.device, now) || changed
    if (selected !== this.#tools.selected) s.nozzle = unknownHeat()
    changed = updateHeat(s.nozzle, p, 'nozzle', 500, undefined, now) || changed
    changed = updateHeat(s.bed, p, 'bed', 200, p.device?.bed?.info?.temp) || changed
    if (this.#hasChamber) {
      changed = updateHeat(s.chamber, p, 'chamber', 150, p.device?.ctc?.info?.temp) || changed
    }
    changed = this.#filaments.update(p.ams) || changed
    this.#print.update(p, this.#filaments, now)
    for (const [field,name] of [['cooling_fan_speed','Part'],['big_fan1_speed','Auxiliary'],['big_fan2_speed','Chamber'],['heatbreak_fan_speed','Hotend']]) {
      if (!(field in p)) continue
      const level = integer(p[field],15)
      if (level === null) { if (s.fans) delete s.fans[name]; continue }
      s.fans ??= {}
      s.fans[name] = level
      changed = true
    }
    const speed = integer(p.spd_lvl, 4, 1)
    if (speed !== null) {
      s.speed = speeds[speed]
      changed = true
    }
    const error = integer(p.print_error)
    if (error !== null) {
      s.errorReported = true
      const code = hex8(error)
      this.#error = error ? {
        label: 'Print error ' + code,
        detail: detail('Print error ' + code, description(this.#model, code)),
      } : null
      changed = true
    }
    if (Array.isArray(p.hms)) {
      const alert = hmsAlert(this.#model, p.hms)
      if (alert !== undefined) {
        s.hmsReported = true
        this.#hms = alert
        changed = true
      }
    }
    if (changed) this.readingAt = now
    if (changed || wifiHeartbeat(p)) {
      s.updatedAt = now
      return true
    }
    return false
  }

  printSnapshot() {
    const tools = this.#tools
    return {...this.#print.snapshot(), multiTool:tools.dual || tools.rackKnown || tools.heads.has(1)}
  }

  snapshot(now = Date.now()) {
    // The caller owns freshness. Never count down minutes from receipt time.
    const { tool, nozzle: { current, target, at }, source } = this.#tools.snapshot(this.#status.nozzle, this.#filaments.legacySource)
    const alert = this.#error ?? this.#hms
    const issues = this.#hms?.issues ?? []
    return structuredClone({
      ...this.#status, tool, nozzle: { current, target }, nozzleAt: at ?? null,
      fault: alert?.label ?? null, faultDetail: alert?.detail ?? null,
      hmsReported: this.#status.hmsReported === true, errorReported: this.#status.errorReported === true,
      issues: this.#error ? [this.#error, ...issues].slice(0, maxIssues) : issues,
      units: this.#filaments.snapshot(source),
    })
  }
}
