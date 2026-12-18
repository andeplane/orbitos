import {useEffect, useMemo, useRef, useState} from 'react'
import type {KeyboardEvent} from 'react'
import {Icon} from './Icon'
import type {Item, Command, Run} from './types'

type Props = {
  objects: Item[]
  commands: Command[]
  current?: Item
  close: () => void
  run: Run
  initial?: string
}
type Args = Record<string, unknown>
type Choice = {
  key: string
  title: string
  detail: string
  icon: string
  command?: Command
  item?: Item
}

function results(query: string, objects: Item[], commands: Command[]): Choice[] {
  const filter = query.trim().toLowerCase()
  const needle = filter.replace(/^[@>]/, '').trim()
  const words = needle.split(/\s+/)
  function score(choice: Choice) {
    const title = choice.title.toLowerCase()
    if (title === needle || choice.item?.id.toLowerCase() === needle) return 4
    if (title.startsWith(needle)) return 3
    if (title.includes(needle)) return 2
    const context = (title + ' ' + choice.detail + ' ' + (choice.item?.body ?? '')).toLowerCase()
    return words.every(word => context.includes(word)) ? 1 : 0
  }
  const items = filter.startsWith('>') ? [] : objects.map(item => ({
    key:'item.' + item.id, title:item.title, detail:item.type + ' · ' + item.id, icon:item.type, item,
  }))
  const tools = filter.startsWith('@') ? [] : commands.map(command => ({
    key:'command.' + command.name, title:command.name, detail:command.description,
    icon:command.name.startsWith('linux.') ? 'terminal' : 'command', command,
  }))
  if (!needle) return [...items, ...tools]
  const ranked = (choices: Choice[]) => choices.map(choice => ({choice, score:score(choice)}))
    .filter(row => row.score).sort((a, b) => b.score - a.score)
  const hits = ranked(items)
  const actions = ranked(tools)
  const ordered = (actions[0]?.score ?? 0) > (hits[0]?.score ?? 0)
    ? [...actions, ...hits] : [...hits, ...actions]
  return ordered.map(row => row.choice)
}

function example(command: Command, objects: Item[], current?: Item): Args {
  const {name, schema} = command
  const task = name.startsWith('task.')
  if (name === 'ui.table') return {
    id: (current?.type === 'table' ? current : objects.find(o => o.type === 'table'))?.id ?? '',
    mode:'chart',
  }
  if (name === 'ui.window') return {action:'zoom'}
  if (name === 'ui.dialog') return {kind:'create', type:'note'}
  if (name === 'ui.filter') return {query:''}
  if (name === 'object.delete') return {id:current?.id ?? ''}
  const selected = task && current?.type !== 'task'
    ? objects.find(o => o.type === 'task' && o.status === 'running') ?? objects.find(o => o.type === 'task')
    : current ?? objects[0]
  const args: Args = {}
  for (const key of schema.required ?? []) {
    const rule = schema.properties[key]
    if (key === 'id') args.id = selected?.id ?? ''
    else if (key === 'target') args.target = name === 'object.unlink'
      ? selected?.refs[0] ?? ''
      : objects.find(o => o.id !== selected?.id && !selected?.refs.includes(o.id))?.id ?? ''
    else if (key === 'command' && ['linux.run','ui.shell'].includes(name)) args.command = 'uname -a'
    else if (key === 'name') args.name = 'object.get'
    else args[key] = rule?.enum?.[0] ?? ({object:{}, array:[], boolean:false, integer:0} as Args)[rule?.type] ?? ''
  }
  if (name === 'object.create') return {type:'note', title:'Untitled note', body:''}
  if (name === 'object.update' && selected) args.title = selected.title
  if (name === 'object.list') args.search = ''
  if (name === 'object.resolve') args.depth = 2
  if (name === 'history.list') args.limit = 10
  return args
}

function Runner({command, objects, current, run, close, back}: Props & {command: Command, back: () => void}) {
  const template = () => JSON.stringify(example(command, objects, current), null, 2)
  const [text, setText] = useState(template)
  const [pending, setPending] = useState(false)
  const [response, setResponse] = useState<{error:boolean, text:string}>()
  const output = useRef<HTMLPreElement>(null)
  const {name, schema} = command
  const fields = Object.entries(schema.properties)
  const dangerous = name === 'object.delete' || name === 'snapshot.import'
  const runLabel = name === 'object.delete' ? 'Delete object' : name === 'snapshot.import' ? 'Replace workspace' : 'Run command'

  useEffect(() => {
    if (output.current) {
      output.current.scrollTop = 0
      output.current.scrollIntoView({block:'nearest'})
    }
  }, [response])

  function edit(next: string) {
    setText(next)
    setResponse(undefined)
  }
  async function execute() {
    if (pending) return
    setResponse(undefined)
    setPending(true)
    try {
      const args: unknown = JSON.parse(text)
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('Enter a JSON object for the arguments.')
      const value = await run(name, args as Args)
      // ui.dialog has already replaced this palette with the requested dialog.
      if (name === 'ui.dialog') return
      if (name.startsWith('ui.') && command.mutates) return close()
      const result = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      setResponse({error:false, text:result || 'Done'})
    } catch (error) {
      setResponse({error:true, text:error instanceof Error ? error.message : String(error)})
    } finally { setPending(false) }
  }

  return <div className="op-palette">
    <div className="op-bar">
      <button onClick={back} aria-label="Back to search" title="Back to search" disabled={pending}><Icon name="back"/></button>
      <code>{name}</code>
      <button onClick={close} aria-label="Close palette" title="Close (Esc)"><Icon name="close"/></button>
    </div>
    <div className="op-work">
      <p>{command.description}</p>
      <div className="op-label">
        <label htmlFor="command-args">JSON arguments</label>
        <button onClick={() => edit(template())} disabled={pending}>Reset example</button>
      </div>
      <textarea id="command-args" autoFocus spellCheck={false} value={text} disabled={pending}
        rows={Math.min(8, Math.max(3, text.split('\n').length))} onChange={e => edit(e.target.value)}
        onKeyDown={e => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault()
            void execute()
          }
        }}/>
      {fields.length > 0 && <details>
        <summary>Available arguments</summary>
        <dl>{fields.map(([key, rule]) => <div key={key}>
          <dt>{key}{schema.required?.includes(key) && <span>required</span>}</dt>
          <dd>{rule.enum?.join(' · ') ?? rule.type ?? 'value'}{rule.description && ' — ' + rule.description}</dd>
        </div>)}</dl>
      </details>}
      {response && <div className={response.error ? 'op-failed' : ''} role={response.error ? 'alert' : 'status'}>
        <div className="op-label">{response.error ? 'Command failed' : 'Result'}</div>
        <pre ref={output} tabIndex={0}>{response.text}</pre>
      </div>}
    </div>
    <div className="op-foot">
      <span>{command.mutates ? 'Can make changes' : 'Read only'}</span>
      <button id="execute" className={dangerous ? 'op-danger' : ''} disabled={pending} onClick={execute}
        aria-keyshortcuts="Meta+Enter Control+Enter">
        <Icon name="play" size={14}/>{pending ? 'Running…' : runLabel}<kbd>⌘ ↵</kbd>
      </button>
    </div>
  </div>
}

// One screen plus overscan. Keep all matches searchable, but don't build the
// entire command list and parse every icon before Firefox can paint the input.
const pageSize = 16
export function Palette(props: Props) {
  const {objects, commands, run, close, initial} = props
  const [selected, setSelected] = useState(() => commands.find(c => c.name === initial))
  const [query, setQuery] = useState(selected ? '' : initial ?? '')
  const [cursor, setCursor] = useState(0)
  const [limit, setLimit] = useState(pageSize)
  const [error, setError] = useState('')
  const rows = useMemo(() => results(query, objects, commands), [query, objects, commands])
  const index = Math.min(cursor, rows.length - 1)
  const end = Math.max(limit, index + 1)
  const active = useRef<HTMLDivElement>(null)
  useEffect(() => {
    active.current?.scrollIntoView({block:'nearest'})
  }, [index, query, selected])

  async function choose(row: Choice) {
    setError('')
    if (row.command) return setSelected(row.command)
    try {
      await run('ui.open', {id:row.item!.id})
      close()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  function navigate(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || !rows.length) return
    if (e.key === 'Enter') void choose(rows[index])
    else if (e.key === 'ArrowDown') setCursor((index + 1) % rows.length)
    else if (e.key === 'ArrowUp') setCursor((index + rows.length - 1) % rows.length)
    else return
    e.preventDefault()
  }
  if (selected) return <Runner {...props} command={selected} back={() => setSelected(undefined)}/>

  return <div className="op-palette">
    <div className="op-bar">
      <Icon name="search" size={21}/>
      <input id="palette-query" type="text" autoFocus autoComplete="off" spellCheck={false}
        role="combobox" aria-expanded="true" aria-controls="op-matches" aria-autocomplete="list"
        aria-label="Search objects and commands" aria-activedescendant={index < 0 ? undefined : 'op-match-' + index}
        placeholder="Search objects and commands" value={query} onKeyDown={navigate}
        onChange={e => {setQuery(e.target.value); setCursor(0); setLimit(pageSize); setError('')}}/>
      <button onClick={close} aria-label="Close palette" title="Close (Esc)"><Icon name="close"/></button>
    </div>
    <div id="op-matches" role="listbox" aria-label="Search results" onScroll={e => {
      const list = e.currentTarget
      if (end < rows.length && list.scrollHeight - list.scrollTop - list.clientHeight < 120)
        setLimit(end + pageSize)
    }}>
      {rows.slice(0, end).map((row, i) => <div key={row.key} role="presentation">
        {(i === 0 || !!rows[i-1].command !== !!row.command) &&
          <div className="op-section" aria-hidden="true">{row.command ? 'Commands' : 'Objects'}</div>}
        <div className="op-match" role="option" id={'op-match-' + i} aria-selected={i === index}
          aria-setsize={rows.length} aria-posinset={i + 1}
          ref={i === index ? active : undefined} onMouseDown={e => e.preventDefault()} onClick={() => void choose(row)}>
          <Icon name={row.icon}/>
          <div>{row.command ? <code>{row.title}</code> : <strong>{row.title}</strong>}<small>{row.detail}</small></div>
          {i === index && <span aria-hidden="true">↵</span>}
        </div>
      </div>)}
      {!rows.length && <div className="op-empty" role="status">No matching objects or commands</div>}
    </div>
    {error && <div role="alert" className="op-failed">{error}</div>}
    <div className="op-foot">
      <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
      <span><kbd>↵</kbd> {rows[index]?.command ? 'Edit arguments' : 'Open'}</span>
      <span title="Type > to find commands, or @ to find objects"><kbd>&gt;</kbd> Commands</span>
    </div>
  </div>
}
