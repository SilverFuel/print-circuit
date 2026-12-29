import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { studioPaths } from '../studio.mjs'
import { Telemetry } from '../telemetry.mjs'

const packed = (current, target) => target * 65536 + current

test('a missing fault field after reconnect is not evidence that maintenance worked',()=>{
  const printer = new Telemetry('H2C')
  printer.ingest({print:{gcode_state:'IDLE'}})
  assert.equal(printer.snapshot().hmsReported,false)
  assert.equal(printer.snapshot().errorReported,false)
  printer.ingest({print:{hms:[],print_error:0}})
  printer.ingest({print:{gcode_state:'FINISH'}})
  assert.equal(printer.snapshot().hmsReported,true)
  assert.equal(printer.snapshot().errorReported,true)
})

test('only recognized printer deltas establish receipt time', () => {
  const sensor = new Telemetry('A2L')
  for (const print of [undefined, null, true, [], {}, { command: 'push_status' },
    { nozzle_temper: false, mc_percent: -1, layer_num: 1.5, mc_remaining_time: 'none' },
    { ams: { ams: [{ id: -1 }] }, device: { extruder: { info: [null] } } }]) {
    assert.equal(sensor.ingest({ print }, 5), false)
  }
  assert.equal(sensor.snapshot().updatedAt, null)
  assert.equal(sensor.ingest({ print: { gcode_state: 'OTHER', timestamp: 999 } }, 10), true)
  assert.equal(sensor.snapshot().state, 'unknown')
  assert.equal(sensor.snapshot().updatedAt, 10)
})

test('merge partial reports, honor zero values, return a detached allowlisted snapshot', () => {
  const sensor = new Telemetry('P1S')
  sensor.ingest({ print: {
    gcode_state: 'RUNNING', subtask_name: 'ring', layer_num: 63, total_layer_num: 136,
    mc_percent: '50.5', mc_remaining_time: '56', spd_lvl: '2', bed_temper: 54.5,
    nozzle_temper: 215, nozzle_target_temper: 220, ignored: 'private',
  } }, 1)
  sensor.ingest({ print: { nozzle_temper: 220, bed_target_temper: 0 } }, 2)
  assert.deepEqual(sensor.snapshot(999), {
    state: 'printing', job: 'ring', layer: 63, layers: 136, percent: 50.5, minutes: 56,
    speed: 'Standard', nozzle: { current: 220, target: 220 }, nozzleAt: 2, bed: { current: 54.5, target: 0 },
    chamber: { current: null, target: null }, units: [], fault: null, faultDetail: null, issues: [], tool: null, updatedAt: 2,
    hmsReported: false, errorReported: false,
  })
  sensor.snapshot().bed.current = 99
  sensor.ingest({ print: { mc_percent: 100, mc_remaining_time: 0 } })
  assert.equal(sensor.snapshot().state, 'printing')
  assert.equal(sensor.snapshot().bed.current, 54.5)
  assert.equal(sensor.snapshot().minutes, 0)
})

test('pause preserves progress, new jobs and idle clear prior metrics', () => {
  const sensor = new Telemetry('X1C')
  const update = print => { sensor.ingest({ print }); return sensor.snapshot() }
  update({ gcode_state: 'RUNNING', subtask_name: 'a', subtask_id: '1', mc_percent: 62, layer_num: 22 })
  assert.equal(update({ gcode_state: 'PAUSE' }).percent, 62)
  assert.equal(update({ gcode_state: 'RUNNING', subtask_id: '2' }).percent, null)
  assert.equal(sensor.snapshot().job, null)
  update({ subtask_name: 'a', mc_percent: 25 })
  assert.equal(update({ subtask_name: 'b' }).percent, null)
  assert.equal(update({ gcode_state: 'FINISH', mc_percent: 100 }).state, 'finished')
  assert.equal(update({ gcode_state: 'PREPARE' }).percent, null)
  assert.equal(update({ gcode_file: '/sdcard/cache/test.gcode' }).job, 'test.gcode')
  assert.equal(update({ gcode_state: 'IDLE', mc_percent: 100 }).job, null)
  assert.equal(sensor.snapshot().percent, null)
})

test('diagnostics persist until each source clears', () => {
  const sensor = new Telemetry('P2S')
  sensor.ingest({ print: { print_error: 255, hms: [{ code: 3 }], gcode_state: 'FAILED' } })
  sensor.ingest({ print: { chamber_temper: 32 } })
  assert.equal(sensor.snapshot().state, 'failed')
  assert.match(sensor.snapshot().fault, /000000FF/)
  sensor.ingest({ print: { print_error: 0 } })
  assert.equal(sensor.snapshot().fault, '1 printer alert')
  assert.deepEqual(sensor.snapshot().issues, [{ label: 'Printer alert', detail: 'Printer alert · Incomplete HMS code' }])
  sensor.ingest({ print: { hms: [] } })
  assert.equal(sensor.snapshot().fault, null)
  assert.equal(sensor.snapshot().faultDetail, null)
  assert.deepEqual(sensor.snapshot().issues, [])
})

test('decode first relevant HMS and prefer active print error, with a code-only fallback', () => {
  const sensor = new Telemetry('H3C')
  const hasStudio = existsSync(join(studioPaths().resources, 'hms', 'hms_en_32X.json'))
  const progress = { attr: 0x0c000300, code: 0x0003000b }
  const heatbed = { attr: 0x03000100, code: 0x00010007, message: 'ignored' }
  sensor.ingest({ print: { hms: [progress, heatbed, { attr: 8, code: 254 }] } })
  const status = sensor.snapshot()
  assert.equal(status.fault, '2 printer alerts')
  assert.match(status.faultDetail, /^HMS 0300-0100-0001-0007/)
  assert.doesNotMatch(status.faultDetail, /ignored/)
  if (hasStudio) assert.match(status.faultDetail, /heatbed/i)
  else assert.equal(status.faultDetail, 'HMS 0300-0100-0001-0007')
  assert.deepEqual(status.issues, [
    { label: 'HMS 0300-0100-0001-0007', detail: status.faultDetail },
    { label: 'HMS 0000-0008-0000-00FE', detail: 'HMS 0000-0008-0000-00FE' },
  ])
  sensor.ingest({ print: { print_error: 0x07008011 } })
  assert.equal(sensor.snapshot().fault, 'Print error 07008011')
  if (hasStudio) assert.match(sensor.snapshot().faultDetail, /filament/i)
  else assert.equal(sensor.snapshot().faultDetail, 'Print error 07008011')
  assert.deepEqual(sensor.snapshot().issues, [
    { label: 'Print error 07008011', detail: sensor.snapshot().faultDetail }, ...status.issues,
  ])
  sensor.ingest({ print: { print_error: 0, hms: [{}] } })
  assert.equal(sensor.snapshot().faultDetail, status.faultDetail)
  assert.deepEqual(sensor.snapshot().issues, status.issues)
  sensor.ingest({ print: { hms: [progress] } })
  assert.equal(sensor.snapshot().fault, null)
  assert.deepEqual(sensor.snapshot().issues, [])
  sensor.ingest({ print: { hms: [{ attr: 0xffffffff, code: 0xeeeeeeee }] } })
  assert.equal(sensor.snapshot().faultDetail, 'HMS FFFF-FFFF-EEEE-EEEE')
})

test('issue lists are detached, deduplicated and replaced when the printer clears individual warnings', () => {
  const sensor = new Telemetry('P2S')
  const first = { attr: 8, code: 253, message: 'ignored', label: 'ignored', detail: 'ignored' }
  const second = { attr: 8, code: 254 }
  const update = print => { sensor.ingest({ print }); return sensor.snapshot().issues }
  const issues = update({ print_error: 255, hms: [first, { attr: '8', code: '253' }, { attr: 0, code: 0 }, second] })
  const error = { label: 'Print error 000000FF', detail: 'Print error 000000FF' }
  const a = { label: 'HMS 0000-0008-0000-00FD', detail: 'HMS 0000-0008-0000-00FD' }
  const b = { label: 'HMS 0000-0008-0000-00FE', detail: 'HMS 0000-0008-0000-00FE' }
  assert.deepEqual(issues, [error, a, b])
  issues[0].label = issues[1].detail = 'changed'
  assert.deepEqual(update({ nozzle_temper: 220 }), [error, a, b])
  assert.deepEqual(update({ hms: [second] }), [error, b])
  assert.deepEqual(update({ hms: [] }), [error])
  assert.deepEqual(update({ print_error: 0 }), [])
})

test('issue cap includes the print error and restores the next HMS entry when it clears', () => {
  const sensor = new Telemetry('P2S')
  const hms = Array.from({ length: 20 }, (_, index) => ({ attr: 8, code: index + 1 }))
  sensor.ingest({ print: { hms, print_error: 255 } })
  const status = sensor.snapshot()
  assert.equal(status.issues.length, 12)
  assert.equal(status.issues[0].label, 'Print error 000000FF')
  assert.equal(status.issues.at(-1).label, 'HMS 0000-0008-0000-000B')
  sensor.ingest({ print: { print_error: 0 } })
  assert.equal(sensor.snapshot().fault, '20 printer alerts')
  assert.equal(sensor.snapshot().issues.length, 12)
  assert.equal(sensor.snapshot().issues.at(-1).label, 'HMS 0000-0008-0000-000C')
})

test('sensorless printers suppress both chamber formats, including the placeholder at 5°C', () => {
  const print = { chamber_temper: 5, chamber_target_temper: 0, device: { ctc: { info: { temp: 5 } } } }
  for (const model of ['P1S', 'P1P', 'A1', 'A1 mini', 'Bambu Lab A2L']) {
    const sensor = new Telemetry(model)
    sensor.ingest({ print })
    sensor.ingest({ print: { chamber_temper: 5 } })
    assert.deepEqual(sensor.snapshot().chamber, { current: null, target: null })
  }
  const sensor = new Telemetry('X1C')
  sensor.ingest({ print: { chamber_temper: 5 } })
  assert.deepEqual(sensor.snapshot().chamber, { current: 5, target: null })
})

test('only valid Wi-Fi push_status heartbeats refresh quiet printers and preserve state', () => {
  const sensor = new Telemetry('P1P')
  sensor.ingest({ print: { gcode_state: 'IDLE' } }, 1)
  for (const print of [{ wifi_signal: '-62dBm' }, { command: 'test', wifi_signal: -62 },
    ...[true, {}, '-200dBm', 'abc', null].map(wifi_signal => ({ command: 'push_status', wifi_signal }))]) {
    assert.equal(sensor.ingest({ print }, 2), false)
  }
  assert.equal(sensor.snapshot().updatedAt, 1)
  for (const wifi_signal of ['-62dBm', '-43 dBm', -51]) {
    assert.equal(sensor.ingest({ print: { command: 'push_status', wifi_signal } }, 3), true)
  }
  assert.equal(sensor.snapshot().updatedAt, 3)
  assert.equal(sensor.snapshot().state, 'idle')
  assert.equal('wifi_signal' in sensor.snapshot(), false)
})

test('AMS deltas preserve siblings, mask verifies empties, malformed values stay unknown', () => {
  const sensor = new Telemetry('P1S')
  const update = ams => { sensor.ingest({ print: { ams } }); return sensor.snapshot().units }
  const initial = update({ tray_now: '4', tray_exist_bits: '11', ams: [
    { id: 1, humidity_raw: '34', tray: [{ id: 0, tray_type: 'PETG-HF', tray_color: 'EA3044FF', remain: 80 }] },
    { id: '0', humidity: '4', tray: [{ id: 1 }, { id: 0, tray_type: '<script>', tray_color: 'unknown', remain: -1 }] },
  ] })
  assert.equal(initial[0].humidity, null)
  assert.deepEqual(initial[0].slots[0], {
    number: 1, material: null, color: null, remaining: null, empty: false, active: false,
  })
  assert.equal(initial[0].slots[1].empty, true)
  const next = update({ ams: [{ id: '1', tray: [{ id: '0', remain: 0 }] }] })
  assert.equal(next.length, 2)
  assert.equal(next[1].humidity, 34)
  assert.deepEqual(next[1].slots[0], {
    number: 1, material: 'PETG-HF', color: '#ea3044', remaining: 0, empty: false, active: true,
  })
  assert.equal(update({ tray_now: '255' })[1].slots[0].active, false)
  assert.deepEqual(update({ ams: [] }), [])
})

test('AMS IDs survive late reports from earlier units and sparse HT units', () => {
  const sensor = new Telemetry('P1S')
  function add(id) {
    sensor.ingest({ print: { ams: { ams: [{ id, tray: [{ id: 0, tray_type: 'PLA' }] }] } } })
    return sensor.snapshot().units.map(unit => unit.id)
  }
  assert.deepEqual(add('128'), [128])
  assert.deepEqual(add(1), [1, 128])
  assert.deepEqual(add('0'), [0, 1, 128])
  assert.deepEqual(add('1'), [0, 1, 128])
})

test('remaining percentage belongs to the current roll, with zero distinct from unknown', () => {
  const sensor = new Telemetry('P1S')
  function update(fields) {
    sensor.ingest({ print: { ams: { ams: [{ id: 0, tray: [{ id: 0, ...fields }] }] } } })
    return sensor.snapshot().units[0].slots[0].remaining
  }
  assert.equal(update({ tray_type: 'PLA', remain: '55' }), 55)
  assert.equal(update({ tray_color: 'FFAACCFF' }), 55)
  assert.equal(update({ tray_color: 'ffaacc' }), 55)
  assert.equal(update({ tray_color: '009966FF' }), null)
  assert.equal(update({ remain: 30 }), 30)
  assert.equal(update({ tag_uid: 'ABCDEF01' }), null)
  assert.equal(update({ remain: 22 }), 22)
  assert.equal(update({ tag_uid: 'abcdef01', state: 1 }), 22)
  assert.equal(update({ tray_color: 'FFC001', remain: 0 }), 0)
  assert.equal(update({ tray_type: 'PLA' }), 0)
  assert.equal(update({ tag_uid: 'ABCDEF02', tray_type: 'PLA', remain: 99 }), 99)
  assert.equal(update({ tray_type: 'PETG' }), null)
  assert.equal(update({ tag_uid: 'ABCDEF03', remain: 75 }), 75)
  assert.equal(update({ tag_uid: '00000000' }), null)
})

test('conflicting tray entries are unknown, even after a repeated entry', () => {
  const sensor = new Telemetry('A2L')
  const tray = ['PLA', 'ABS', 'PLA'].map(tray_type => ({ id: 0, tray_type }))
  sensor.ingest({ print: { ams: { tray_now: 0, ams: [{ id: 0, tray }] } } })
  const slot = sensor.snapshot().units[0].slots[0]
  assert.equal(slot.material, null)
  assert.equal(slot.active, false)
  assert.equal(slot.empty, false)
  assert.equal(slot.conflict, true)
  sensor.ingest({ print: { ams: { ams: [{ id: 0, tray: [{ id: 0, tray_type: 'PLA' }] }] } } })
  const next = sensor.snapshot().units[0].slots[0]
  assert.equal('conflict' in next, false)
  assert.equal(next.material, 'PLA')
})

test('AMS nozzle ranges merge per slot, clear on roll changes and require a complete valid pair', () => {
  const sensor = new Telemetry('P1P')
  const update = (fields, id = 0) => {
    sensor.ingest({ print: { ams: { tray_now: 0, ams: [{ id: 0, tray: [{ id, ...fields }] }] } } })
    const [slot] = sensor.snapshot().units[0].slots
    assert.equal('nozzleMin' in slot, 'nozzleMax' in slot)
    return slot.nozzleMin == null ? null : [slot.nozzleMin, slot.nozzleMax]
  }
  const pla = { tray_type: 'PLA', tag_uid: 'ABCDEF01', nozzle_temp_min: '190', nozzle_temp_max: '230' }
  assert.deepEqual(update(pla), [190, 230])
  assert.deepEqual(update({ remain: 12, tag_uid: 'abcdef01' }), [190, 230])
  assert.deepEqual(update({ ...pla, nozzle_temp_max: 215 }, 1), [190, 230])
  assert.deepEqual(update({ nozzle_temp_max: 225 }), [190, 225])
  assert.equal(update({ tray_type: 'PETG', nozzle_temp_min: 240 }), null)
  assert.deepEqual(update({ nozzle_temp_max: '270' }), [240, 270])
  assert.deepEqual(update(pla), [190, 230])
  assert.equal(update({ tag_uid: 'ABCDEF02', tray_type: 'PLA' }), null)
  assert.equal(update({ nozzle_temp_max: 240 }), null)
  for (const change of [
    { nozzle_temp_min: '0' }, { nozzle_temp_max: null }, { nozzle_temp_max: 501 }, { nozzle_temp_min: 230 },
    { nozzle_temp_min: 210.5 }, { nozzle_temp_max: '225°C' }, { nozzle_temp_min: 250, nozzle_temp_max: 220 },
    { tag_uid: '00000000' }, { tray_type: 'Empty' }, { tray_type: '' }, { state: 8 }, { state: 9 },
  ]) {
    assert.deepEqual(update(pla), [190, 230])
    assert.equal(update(change), null, JSON.stringify(change))
  }
  assert.equal(update({ ...pla, tray_type: '<unknown>' }), null)
  assert.deepEqual(update({ ...pla, tag_uid: '00000000', tray_color: 'EE1000FF' }), [190, 230])
  assert.equal(update({ tray_color: '228844FF', nozzle_temp_max: 260 }), null)
})

test('only measurements of the selected nozzle advance its timestamp', () => {
  const sensor = new Telemetry('P1S')
  const update = (print, at) => {
    sensor.ingest({ print }, at)
    return sensor.snapshot().nozzleAt
  }
  assert.equal(update({ nozzle_target_temper: 220 }, 10), null)
  assert.equal(update({ nozzle_temper: '212.5' }, 20), 20)
  assert.equal(update({ nozzle_temper: '212.5' }, 30), 30)
  assert.equal(update({ nozzle_temper: false, nozzle_target_temper: 210, bed_temper: 55 }, 40), 30)
  assert.equal(update({ command: 'push_status', wifi_signal: -60 }, 50), 30)
  assert.equal(update({ nozzle_temper: 0 }, 60), 60)
})

test('a dual-head printer cannot reuse a direct reading for a different nozzle', () => {
  const sensor = new Telemetry('H2D')
  sensor.ingest({ print: { nozzle_temper: 210, device: { extruder: { state: 0x8002 } } } }, 10)
  assert.equal(sensor.snapshot().nozzleAt, 10)
  sensor.ingest({ print: { device: { extruder: { state: 0x8012 } } } }, 20)
  assert.equal(sensor.snapshot().nozzle.current, null)
  assert.equal(sensor.snapshot().nozzleAt, null)
})

test('dual extruder selection follows state even when info is absent', () => {
  const sensor = new Telemetry('H2C')
  sensor.ingest({ print: { device: {
    bed: { info: { temp: packed(69, 70) } }, ctc: { info: { temp: packed(32, 40) } },
    extruder: { state: 0x8012, info: [
      { id: 1, temp: packed(221, 220), snow: 259 }, { id: 0, temp: packed(30, 0), snow: 65535 },
    ] },
  }, ams: { ams: [{ id: 1, tray: [{ id: 3, tray_type: 'PLA' }] }] } } }, 100)
  const p = sensor.snapshot()
  assert.deepEqual(p.nozzle, { current: 221, target: 220 })
  assert.equal(p.nozzleAt, 100)
  assert.deepEqual(p.bed, { current: 69, target: 70 })
  assert.deepEqual(p.chamber, { current: 32, target: 40 })
  assert.equal(p.units[0].slots[0].active, true)
  assert.equal(p.tool, 'Left')
  sensor.ingest({ print: { device: { extruder: { info: [{ id: 0, temp: packed(30, 0) }] } } } }, 200)
  assert.equal(sensor.snapshot().nozzleAt, 100)
  sensor.ingest({ print: { device: { extruder: { state: 0x8002 } } } }, 300)
  assert.equal(sensor.snapshot().nozzle.current, 30)
  assert.equal(sensor.snapshot().nozzleAt, 200)
  assert.equal(sensor.snapshot().units[0].slots[0].active, false)
})

for (const model of ['H3C', 'P3C']) {
  test(model + ' uses mounted tool instead of parked temperatures and preserves zones', () => {
    const sensor = new Telemetry(model)
    sensor.ingest({ print: {
      device: {
        extruder: { info: [{ id: 0, temp: packed(100, 0) }] },
        nozzle: { info: [{ id: 0, addr_id: 5, temp: packed(220, 220), snow: 32 * 256 + 5 }] },
      },
      ams: { ams: [{
        id: '32', info: model === 'H3C' ? '40002006' : '40002007',
        zone_info: [{ zone_id: 1, humidity_raw: '28' }, { zone_id: 0, humidity_raw: '33' }],
        tray: [{ id: 5, tray_type: 'PLA', state: 27 }],
      }] },
    } }, 100)
    const p = sensor.snapshot()
    assert.equal(p.nozzle.current, 220)
    assert.equal(p.nozzleAt, 100)
    assert.equal(p.tool, 'T6')
    assert.equal(p.units[0].slots[0].active, true)
    assert.equal(p.units[0].name, model === 'H3C' ? 'AMS 3H' : 'AMS 3P')
    assert.deepEqual(p.units[0].zones, [{ name: 'Z1', humidity: 33 }, { name: 'Z2', humidity: 28 }])
    sensor.ingest({ print: { device: { extruder: { info: [{ id: 0, temp: packed(130, 0) }] } } } }, 200)
    assert.equal(sensor.snapshot().nozzleAt, 100)
    sensor.ingest({ print: { device: { nozzle: { info: [{ id: 21, addr_id: 5 }] } } } }, 300)
    assert.equal(sensor.snapshot().tool, null)
    assert.equal(sensor.snapshot().nozzle.current, null)
    assert.equal(sensor.snapshot().nozzleAt, null)
    sensor.ingest({ print: { device: { nozzle: { info: [{ id: 0, addr_id: 1 }] } } } }, 400)
    assert.equal(sensor.snapshot().nozzleAt, null)
  })
}

test('the printer meter accepts late updates on every model and ignores per-job clocks',()=>{
  for(const model of ['A2L','P1P','H2C','H2S','H3C','X1C','P3C','Printer']){
    const t=new Telemetry(model)
    t.ingest({print:{gcode_state:'RUNNING',mc_remaining_time:200,print_time:331,total_time:344,job:{print_time:22}}},100)
    assert.equal(t.snapshot().lifetimeHours,undefined)
    assert(t.ingest({print:{printer:{print_time:'415'}}},200))
    t.ingest({print:{bed_temper:26,printer:{print_time:null}}},300)
    assert.equal(t.snapshot().lifetimeHours,415)
    assert.equal(t.snapshot().lifetimeAt,200)
    assert.equal(t.jobAt,100)
    t.ingest({print:{gcode_state:'IDLE',printer:{print_time:474}}},3*86400000)
    assert.equal(t.snapshot().lifetimeHours,474)
    assert.equal(t.snapshot().lifetimeAt,3*86400000)
  }
})
test('tag aliases can follow rolls without exposing the raw tag',()=>{
  const t=new Telemetry('P1P')
  function tray(id,tag_uid) {
    t.ingest({print:{cooling_fan_speed:'12',ams:{ams:[{id:0,temp:'25.4',tray:[{id,tag_uid,tray_type:'PLA'}]}]}}})
    return t.snapshot().units[0].slots[id]
  }
  const uid='DEAD0000BADF0000'
  const a=tray(0,uid)
  assert.ok(a.tag)
  assert.equal(tray(1,uid.toLowerCase()).tag,a.tag)
  assert.equal(tray(2,'0000000000000000').tag,undefined)
  assert.equal(t.snapshot().units[0].temperature,25.4)
  assert.equal(t.snapshot().fans.Part,12)
  assert(!JSON.stringify(t.snapshot()).toUpperCase().includes(uid))
})
