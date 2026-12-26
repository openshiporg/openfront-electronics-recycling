'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { runOperation } from '../../lib/actions'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Notice, Pill, Track, selectClass } from '../../lib/ui'

type Opt = { id: string; label: string }
type Category = { id: string; name: string; dataBearingDefault: boolean }
/** A pulled drive that is not confirmed saved. It keeps the exact request it was first sent with; only the serial can be corrected. */
type UnsavedDrive = { key: string; parentNumber: string; error: string; input: { jobId: string; containerId: string | null; parentId: string; serialNumber: string; isDataBearing: true; model: string; locationCode: string } }

/** The server action limit in next.config.ts is 15 MB, photos travel as base64, and a larger request never gets a normal answer. */
const PHOTO_BYTES = 15 * 1024 * 1024 - 256 * 1024
const encodedSize = (files: File[]) => files.reduce((sum, f) => sum + Math.ceil(f.size / 3) * 4, 0)

/** A dropped connection rejects. Left alone in a transition, that replaces the whole dashboard and the typed asset with an error page. */
const send = (input: unknown) => runOperation('auditAsset', input).then((r) => ({ ...r, lost: false }), () => ({ success: false, error: null, data: null, lost: true }))

async function toFile(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { filename: file.name, mimeType: file.type || 'image/jpeg', base64: btoa(binary) }
}

/** R1: one asset at a time, fast on a phone: scan serial, category, grades, pulled drives as child assets. */
export function AuditBench({ jobId, containers, categories, cosmetic, functional }: { jobId: string; containers: Opt[]; categories: Category[]; cosmetic: Opt[]; functional: Opt[] }) {
  const router = useRouter()
  const [containerId, setContainer] = useState(containers.length === 1 ? containers[0].id : '')
  const [categoryId, setCategory] = useState('')
  const [serial, setSerial] = useState('')
  const [manufacturer, setManufacturer] = useState('')
  const [model, setModel] = useState('')
  const [tag, setTag] = useState('')
  const [specs, setSpecs] = useState('')
  const [dataBearing, setDataBearing] = useState<boolean | null>(null)
  const [storageRemoved, setStorageRemoved] = useState(false)
  const [cosmeticGradeId, setCosmetic] = useState('')
  const [functionalGradeId, setFunctional] = useState('')
  const [weight, setWeight] = useState('')
  const [location, setLocation] = useState('')
  const [notes, setNotes] = useState('')
  const [disposition, setDisposition] = useState('undecided')
  const [drives, setDrives] = useState<string[]>([])
  const [photos, setPhotos] = useState<File[]>([])
  const [unsaved, setUnsaved] = useState<UnsavedDrive[]>([])
  const [message, setMessage] = useState<{ tone: 'status' | 'alert'; text: string; check?: boolean } | null>(null)
  const [pending, start] = useTransition()
  const category = categories.find((c) => c.id === categoryId)
  const isDataBearing = dataBearing ?? category?.dataBearingDefault ?? false

  /** Sends each drive once and returns the ones not confirmed. A serial already on the job is refused by the server, so sending one again cannot record it twice. */
  const saveDrives = async (list: UnsavedDrive[]) => {
    const left: UnsavedDrive[] = []
    let lost = false
    for (const d of list) {
      const result = await send(d.input)
      lost ||= result.lost
      if (!result.success) left.push({ ...d, error: result.lost ? 'No answer. It may already be saved; save it again to find out.' : result.error ?? 'Not saved.' })
    }
    return { left, lost }
  }

  const save = () => start(async () => {
    setMessage(null)
    if (encodedSize(photos) > PHOTO_BYTES) { setMessage({ tone: 'alert', text: 'These photos are too large to send together. Choose fewer photos. Nothing was saved.' }); return }
    const files = await Promise.all(photos.map(toFile)).catch(() => null)
    if (!files) { setMessage({ tone: 'alert', text: 'A photo could not be read. Choose the photos again. Nothing was saved.' }); return }
    const specObject = Object.fromEntries(specs.split('\n').map((l) => l.split(':')).filter((p) => p.length >= 2 && p[0].trim()).map(([k, ...v]) => [k.trim(), v.join(':').trim()]))
    const result = await send({
      jobId, containerId: containerId || null, categoryId: categoryId || null, serialNumber: serial, manufacturer, model, clientAssetTag: tag, specs: specObject,
      isDataBearing, storageRemoved, cosmeticGradeId: cosmeticGradeId || null, functionalGradeId: functionalGradeId || null, testNotes: notes,
      weight: weight ? Number(weight) : null, locationCode: location, disposition, photos: files,
    })
    if (result.lost) { setMessage({ tone: 'alert', check: true, text: `No answer, so this asset may already be saved. What you entered is still here. ${serial.trim() ? 'Save again when the connection is back; a serial already on this job is not recorded twice.' : 'It has no serial number, so check the job’s assets before saving again.'}` }); return }
    if (!result.success) { setMessage({ tone: 'alert', text: result.error ?? 'Not saved.' }); return }
    const parent: any = result.data
    const typed = drives.map((d) => d.trim()).filter(Boolean)
    const { left, lost } = await saveDrives(typed.map((serialNumber, i) => ({ key: `${parent.id}:${i}`, parentNumber: parent.assetNumber, error: '', input: { jobId, containerId: containerId || null, parentId: parent.id, serialNumber, isDataBearing: true, model: 'Pulled drive', locationCode: location } })))
    setUnsaved((x) => [...x, ...left])
    setMessage(left.length ? { tone: 'alert', text: `${parent.assetNumber} saved. ${left.length} of ${typed.length} pulled drive(s) not confirmed; they are kept below.` } : { tone: 'status', text: `${parent.assetNumber} saved${typed.length ? ` with ${typed.length} pulled drive(s)` : ''}.` })
    setSerial(''); setTag(''); setSpecs(''); setNotes(''); setWeight(''); setDrives([]); setPhotos([]); setStorageRemoved(false); setDataBearing(null)
    // A refresh that cannot connect reloads the page and would take the kept drives with it.
    if (!lost) router.refresh()
  })

  const retryDrives = () => start(async () => {
    setMessage(null)
    const ready = unsaved.map((d) => ({ ...d, input: { ...d.input, serialNumber: d.input.serialNumber.trim() } })).filter((d) => d.input.serialNumber)
    const { left, lost } = await saveDrives(ready)
    const done = ready.length - left.length
    setUnsaved((x) => x.flatMap((d) => (ready.some((s) => s.key === d.key) ? left.filter((l) => l.key === d.key) : [d])))
    if (done) setMessage({ tone: 'status', text: `${done} pulled drive(s) saved.` })
    if (done && !lost) router.refresh()
  })

  const field = 'grid gap-1 text-sm'
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-2">
        <label className={field}>Container<select className={selectClass} value={containerId} onChange={(e) => setContainer(e.target.value)}><option value="">—</option>{containers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
        <label className={field}>Category<select className={selectClass} value={categoryId} onChange={(e) => setCategory(e.target.value)}><option value="">—</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      </div>
      <label className={field}>Serial number<Input autoFocus value={serial} onChange={(e) => setSerial(e.target.value)} placeholder="Scan" autoCapitalize="characters" /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className={field}>Manufacturer<Input value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} /></label>
        <label className={field}>Model<Input value={model} onChange={(e) => setModel(e.target.value)} /></label>
        <label className={field}>Client asset tag<Input value={tag} onChange={(e) => setTag(e.target.value)} /></label>
        <label className={field}>Weight (lb)<Input inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
        <label className={field}>Cosmetic<select className={selectClass} value={cosmeticGradeId} onChange={(e) => setCosmetic(e.target.value)}><option value="">—</option>{cosmetic.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</select></label>
        <label className={field}>Functional<select className={selectClass} value={functionalGradeId} onChange={(e) => setFunctional(e.target.value)}><option value="">—</option>{functional.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</select></label>
      </div>
      <label className={field}>Specs (one per line, name: value)<Textarea rows={3} value={specs} onChange={(e) => setSpecs(e.target.value)} placeholder={'CPU: i5-1145G7\nRAM: 16 GB\nStorage: 512 GB NVMe'} className="font-mono text-xs" /></label>
      <div className="grid gap-2 rounded-[6px] border p-3 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={isDataBearing} onChange={(e) => setDataBearing(e.target.checked)} /> Holds data</label>
        {isDataBearing ? <>
          <label className="flex items-center gap-2"><input type="checkbox" checked={storageRemoved} onChange={(e) => setStorageRemoved(e.target.checked)} /> Storage pulled out</label>
          {storageRemoved ? <div className="grid gap-2">
            {drives.map((d, i) => <Input key={i} value={d} onChange={(e) => setDrives((x) => x.map((v, j) => (j === i ? e.target.value : v)))} placeholder={`Drive ${i + 1} serial`} autoCapitalize="characters" />)}
            <Track><Pill size="sm" onClick={() => setDrives((x) => [...x, ''])}>Add pulled drive</Pill></Track>
          </div> : null}
        </> : null}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className={field}>Disposition<select className={selectClass} value={disposition} onChange={(e) => setDisposition(e.target.value)}>{['undecided', 'resale', 'parts', 'recycle', 'return'].map((d) => <option key={d} value={d}>{d.charAt(0).toUpperCase() + d.slice(1)}</option>)}</select></label>
        <label className={field}>Location<Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Bin or rack" /></label>
      </div>
      <label className={field}>Test notes<Input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      <label className={field}>Photos<input type="file" accept="image/*" capture="environment" multiple onChange={(e) => setPhotos([...(e.target.files ?? [])].slice(0, 8))} /></label>
      {unsaved.length ? <div role="group" aria-label="Pulled drives not saved" className="grid gap-3 rounded-[6px] border p-3 text-sm">
        {unsaved.map((d) => <div key={d.key} className="grid gap-1">
          <label className={field}>Pulled drive for {d.parentNumber}<Input value={d.input.serialNumber} disabled={pending} onChange={(e) => setUnsaved((x) => x.map((v) => (v.key === d.key ? { ...v, input: { ...v.input, serialNumber: e.target.value } } : v)))} autoCapitalize="characters" /></label>
          <p className="text-destructive">{d.error}</p>
          <Track><Pill size="sm" disabled={pending} onClick={() => { if (window.confirm(`Remove drive ${d.input.serialNumber} from this list? This does not record or delete it.`)) setUnsaved((x) => x.filter((v) => v.key !== d.key)) }}>Remove from list</Pill></Track>
        </div>)}
        <Track><Pill disabled={pending || !unsaved.some((d) => d.input.serialNumber.trim())} onClick={retryDrives}>Save pulled drives</Pill></Track>
      </div> : null}
      {message ? <Notice tone={message.tone}>{message.text}{message.check ? <> <a className="underline" target="_blank" href={`/dashboard/platform/assets?job=${encodeURIComponent(jobId)}`}>Assets on this job</a></> : null}</Notice> : null}
      <Pill variant="primary" disabled={pending || (!serial.trim() && !model.trim() && !manufacturer.trim())} onClick={save}>{pending ? 'Saving…' : 'Save and next'}</Pill>
    </div>
  )
}
