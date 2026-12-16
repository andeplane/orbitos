import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Icon } from './Icon'
import type { Item, Run } from './types'

type Props = {
  mode: 'create' | 'edit' | 'link' | 'delete' | 'import'
  item?: Item
  objects: Item[]
  revision: number
  defaultType?: Item['type']
  close: () => void
  run: Run
}

const kinds: Item['type'][] = ['document', 'note', 'table', 'record', 'task']
const capitalize = (text: string) => text[0].toUpperCase() + text.slice(1)
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const replace = <T,>(items: T[], index: number, next: T) => items.map((item, i) => i === index ? next : item)
const remove = <T,>(items: T[], index: number) => items.filter((_, i) => i !== index)

// Preserve types, including strings that look like numbers, when a grid is reopened.
type Cell = string | number | boolean | null
function parseCell(text: string): Cell {
  try {
    const value = JSON.parse(text)
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value
  } catch { /* Ordinary unquoted text. */ }
  return text
}
function formatCell(value: Cell) {
  if (typeof value !== 'string') return String(value)
  return /[\r\n]/.test(value) || parseCell(value) !== value ? JSON.stringify(value) : value
}
function checkNames(names: string[]) {
  if (names.some(name => !name.trim())) throw Error('Give every field and column a name.')
  if (new Set(names).size !== names.length) throw Error('Use a different name for each field or column.')
}

type Field = { name: string; value: string }
function readFields(fields: Field[]) {
  checkNames(fields.map(field => field.name))
  return Object.fromEntries(fields.map(({ name, value }) => [name, parseCell(value) ?? value]))
}

type Grid = { columns: string[]; rows: (string | undefined)[][] }
function gridFrom(rows: Item['rows']): Grid {
  if (!rows) return { columns: ['Label', 'Value'], rows: [['', '']] }
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))]
  return {
    columns,
    rows: rows.map(row => columns.map(key => Object.hasOwn(row, key) ? formatCell(row[key]) : undefined)),
  }
}
function readRows({ columns, rows }: Grid) {
  checkNames(columns)
  return rows.map(row => Object.fromEntries(columns.flatMap((column, i) => {
    const value = row[i]
    return value === undefined ? [] : [[column, parseCell(value)]]
  })))
}

type Step = { name: string; args: string }
function readSteps(steps: Step[]) {
  return steps.map(({ name, args }, i) => {
    if (!name.trim()) throw Error('Choose a command for step ' + (i + 1) + '.')
    try {
      const parsed = JSON.parse(args.trim() || '{}')
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { name: name.trim(), args: parsed }
      }
    } catch { /* Report the failing step by number below. */ }
    throw Error('Step ' + (i + 1) + ' needs a JSON object for its arguments.')
  })
}

function Remove({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="ed-remove" title={label} aria-label={label} onClick={onClick}>
    <Icon name="close" size={15}/>
  </button>
}

function FieldEditor({ fields, change }: { fields: Field[]; change: (next: Field[]) => void }) {
  return <section className="ed-block">
    <div className="ed-line"><strong>Fields</strong>
      <button type="button" onClick={() => change([...fields, { name: '', value: '' }])}>
        <Icon name="plus" size={14}/> Add field
      </button>
    </div>
    {fields.map((field, i) => <div className="ed-field" key={i}>
      <input aria-label={'Field ' + (i + 1) + ' name'} placeholder="Name" value={field.name}
        onChange={e => change(replace(fields, i, { ...field, name: e.target.value }))}/>
      <input aria-label={'Field ' + (i + 1) + ' value'} placeholder="Value" value={field.value}
        onChange={e => change(replace(fields, i, { ...field, value: e.target.value }))}/>
      <Remove label={'Remove field ' + (i + 1)} onClick={() => change(remove(fields, i))}/>
    </div>)}
  </section>
}

function TableEditor({ grid, change }: { grid: Grid; change: (next: Grid) => void }) {
  const { columns, rows } = grid
  function addColumn() {
    let n = columns.length + 1
    while (columns.includes('Column ' + n)) n++
    change({ columns: [...columns, 'Column ' + n], rows: rows.map(row => [...row, '']) })
  }
  function removeColumn(i: number) {
    change({ columns: remove(columns, i), rows: columns.length === 1 ? [] : rows.map(row => remove(row, i)) })
  }
  return <section className="ed-block">
    <div className="ed-line"><strong>Table</strong>
      <button type="button" onClick={addColumn}><Icon name="plus" size={14}/> Column</button>
      <button type="button" disabled={!columns.length}
        onClick={() => change({ columns, rows: [...rows, columns.map(() => '')] })}>
        <Icon name="plus" size={14}/> Row
      </button>
    </div>
    {columns.length > 0 && <div className="ed-grid">
      <table aria-label="Table data">
        <thead><tr>{columns.map((column, i) => <th key={i}>
          <div>
            <input aria-label={'Column ' + (i + 1)} value={column}
              onChange={e => change({ rows, columns: replace(columns, i, e.target.value) })}/>
            <Remove label={'Remove column ' + (i + 1)} onClick={() => removeColumn(i)}/>
          </div>
        </th>)}<th aria-label="Remove rows"/></tr></thead>
        <tbody>{rows.map((row, r) => <tr key={r}>
          {columns.map((column, c) => <td key={c}>
            <input aria-label={column + ', row ' + (r + 1)} value={row[c] ?? ''}
              onChange={e => change({ columns, rows: replace(rows, r, replace(row, c, e.target.value)) })}/>
          </td>)}
          <td><Remove label={'Remove row ' + (r + 1)} onClick={() => change({ columns, rows: remove(rows, r) })}/></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {!rows.length && <p>Add a row to save the column names.</p>}
  </section>
}

function StepEditor({ steps, change, run }: { steps: Step[]; change: (next: Step[]) => void; run: Run }) {
  const [commands, setCommands] = useState<string[]>([])
  useEffect(() => {
    let active = true
    void run('system.status').then(status => {
      if (active) setCommands(status.taskCommands ?? [])
    }).catch(() => {})
    return () => { active = false }
  }, [run])
  return <section className="ed-block">
    <div className="ed-line"><strong>Steps</strong>
      <button type="button" onClick={() => change([...steps, { name: 'linux.info', args: '{}' }])}>
        <Icon name="plus" size={14}/> Add step
      </button>
    </div>
    {steps.map((step, i) => <div className="ed-step" key={i}>
      <span>{i + 1}</span>
      <select aria-label={'Step ' + (i + 1) + ' command'} value={step.name}
        onChange={e => change(replace(steps, i, { name: e.target.value, args: '{}' }))}>
        {[...new Set([...commands, step.name])].map(name => <option key={name}>{name}</option>)}
      </select>
      <textarea aria-label={'Step ' + (i + 1) + ' JSON arguments'} rows={1} spellCheck={false}
        value={step.args} onChange={e => change(replace(steps, i, { ...step, args: e.target.value }))}/>
      <Remove label={'Remove step ' + (i + 1)} onClick={() => change(remove(steps, i))}/>
    </div>)}
    <p>Steps run in order when you start the task. Enter each command’s arguments as a JSON object.</p>
  </section>
}

export function Editor(props: Props) {
  const { mode, close, run, objects } = props
  // Keep the revision the user actually saw, even if an agent edits while the form is open.
  const [{ item, revision }] = useState({
    item: mode === 'create' || mode === 'import' ? undefined : props.item, revision: props.revision,
  })
  const [type, setType] = useState<Item['type']>(item?.type ?? props.defaultType ?? 'document')
  const [title, setTitle] = useState(item?.title ?? '')
  const [body, setBody] = useState(item?.body ?? '')
  const [grid, setGrid] = useState(() => gridFrom(item?.rows))
  const [fields, setFields] = useState(() => Object.entries(item?.fields ?? {}).map(([name, value]) =>
    ({ name, value: formatCell(value) })))
  const [steps, setSteps] = useState(() => (item?.steps ?? []).map(step =>
    ({ name: step.name, args: JSON.stringify(step.args) })))
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState('')
  const [file, setFile] = useState<File>()
  const [backup, setBackup] = useState<{ objects: unknown[] }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const initial = useRef<HTMLInputElement>(null)
  useEffect(() => { initial.current?.focus() }, [])
  useEffect(() => {
    if (!file) return
    let active = true
    void file.text().then(text => {
      if (!active) return
      const parsed = JSON.parse(text)
      if (parsed?.version !== 1 || !Array.isArray(parsed?.objects)) throw Error('Choose an OrbitOS workspace backup.')
      setBackup(parsed)
    }).catch(err => { if (active) setError(message(err)) })
    return () => { active = false }
  }, [file])
  const editing = mode === 'edit' || mode === 'create'
  const backlinks = mode === 'delete' && item ? objects.filter(other => other.refs.includes(item.id)) : []
  const candidates = mode === 'link' ? objects.filter(other => other.id !== item?.id && !item?.refs.includes(other.id)
    && [other.title, other.type, other.id].some(value => value.toLowerCase().includes(query.trim().toLowerCase()))) : []
  const heading = { edit: 'Edit ' + type, create: 'New ' + type, link: 'Link object',
    delete: 'Delete ' + type + '?', import: 'Import workspace' }[mode]
  const action = { edit: 'Save changes', create: 'Create ' + type, link: 'Link object',
    delete: 'Delete', import: 'Replace workspace' }[mode]
  const icon = { edit: type, create: type, link: 'link', delete: 'trash', import: 'upload' }[mode]
  const disabled = busy || !!backlinks.length || (mode === 'import' && !backup)
    || (mode === 'link' && !target) || (editing && !title.trim())
  const destructive = mode === 'delete' || mode === 'import'

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (disabled) return
    setBusy(true)
    setError('')
    const guard = { expectedRevision: revision }
    try {
      if (editing) {
        const data: Record<string, unknown> = { ...guard, title: title.trim(), body, fields: readFields(fields) }
        if (type === 'table') data.rows = readRows(grid)
        if (type === 'task') {
          const plan = readSteps(steps)
          const previous = (item?.steps ?? []).map(({ name, args }) => ({ name, args }))
          if (JSON.stringify(plan) !== JSON.stringify(previous)) {
            Object.assign(data, { steps: plan, status: 'todo', cursor: 0, results: [] })
          }
        }
        if (mode === 'create') {
          const created = await run('object.create', { ...data, type })
          await run('ui.open', { id: created.id })
        } else if (item) await run('object.update', { ...data, id: item.id })
      } else if (mode === 'link' && item) {
        await run('object.link', { ...guard, id: item.id, target })
      } else if (mode === 'delete' && item) {
        await run('object.delete', { ...guard, id: item.id })
      } else if (mode === 'import' && backup) {
        await run('snapshot.import', { ...guard, snapshot: backup })
      }
      close()
    } catch (err) {
      setError(message(err))
      setBusy(false)
    }
  }

  return <form className="ed-form" onSubmit={submit} aria-labelledby="ed-title" onKeyDown={e => {
    if (editing && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      e.currentTarget.requestSubmit()
    }
  }}>
    <header>
      <Icon name={icon} size={20}/><h2 id="ed-title">{heading}</h2>
      <button type="button" onClick={close} aria-label="Close" disabled={busy}><Icon name="close" size={17}/></button>
    </header>
    <div className="ed-content">
      {editing && <>
        {mode === 'create' && <div className="ed-types" role="group" aria-label="Object type">
          {kinds.map(kind => <button key={kind} type="button" aria-pressed={type === kind}
            onClick={() => setType(kind)}><Icon name={kind} size={16}/>{capitalize(kind)}</button>)}
        </div>}
        <label>Title<input id="edit-title" required ref={initial} value={title} placeholder="Untitled"
          onChange={e => setTitle(e.target.value)}/></label>
        <label>Body<textarea id="edit-body" rows={type === 'document' || type === 'note' ? 6 : 2}
          placeholder="Write here…" value={body} onChange={e => setBody(e.target.value)}/></label>
        {type === 'table' && <TableEditor grid={grid} change={setGrid}/>}
        {type === 'task' && <>
          <StepEditor steps={steps} change={setSteps} run={run}/>
          {!!item?.results?.length && <p>Changing the plan resets its saved progress and results.</p>}
        </>}
        <FieldEditor fields={fields} change={setFields}/>
        {(type === 'table' || fields.length > 0) && <p>Use quotes to keep a number or true/false value as text.</p>}
      </>}
      {mode === 'link' && item && <>
        <p>Choose an object to share with <b>{item.title}</b>. Changes appear everywhere it’s linked.</p>
        <input id="link-search" type="search" ref={initial} aria-label="Find an object" placeholder="Search by title, type or ID"
          value={query} onChange={e => { setTarget(''); setQuery(e.target.value) }}/>
        <div className="ed-results">
          {candidates.map(other => <label key={other.id}>
            <input type="radio" name="link" checked={target === other.id} onChange={() => setTarget(other.id)}/>
            <Icon name={other.type} size={18}/><span>{other.title}<small>{other.type} · {other.id}</small></span>
          </label>)}
          {!candidates.length && <p>{query ? 'No matching objects.' : 'No more objects available to link.'}</p>}
        </div>
      </>}
      {mode === 'delete' && item && (backlinks.length ? <>
        <p>Remove links to <b>{item.title}</b> from these objects before deleting it.</p>
        <ul>{backlinks.map(other => <li key={other.id}>{other.title}</li>)}</ul>
      </> : <p>This removes <b>{item.title}</b> from the workspace. Objects it links to will stay.</p>)}
      {mode === 'import' && <>
        <p>This replaces the entire workspace and clears undo history. Export a backup from System first.</p>
        <label>Workspace backup<input type="file" required ref={initial} accept=".json,application/json"
          onChange={e => { setBackup(undefined); setFile(e.target.files?.[0]); setError('') }}/></label>
        {backup && <p>{objects.length} objects now → {backup.objects.length} after import</p>}
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" disabled={busy} onClick={close}>{backlinks.length ? 'Close' : 'Cancel'}</button>
      {!backlinks.length && <button type="submit" id="save" disabled={disabled}
        className={destructive ? 'ed-danger' : 'ed-primary'}>{busy ? 'Saving…' : action}</button>}
    </footer>
  </form>
}
