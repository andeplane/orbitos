import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { basicSetup } from 'codemirror'
import { EditorView, keymap } from '@codemirror/view'
import { StreamLanguage } from '@codemirror/language'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { indentWithTab } from '@codemirror/commands'
import { findNext, openSearchPanel, SearchQuery, setSearchQuery } from '@codemirror/search'
import { Icon } from './Icon'
import type { Item, Run } from './types'

type Props = {
  objects: Item[]
  run: Run
  currentId?: string
  output: string
  busy: boolean
  revision: number
  native: boolean
}
const languages = { sh: 'Shell', javascript: 'JavaScript', json: 'JSON', text: 'Plain text' }
type Language = keyof typeof languages
const extensions = { sh: 'sh', javascript: 'js', json: 'json', text: 'txt' }
const modes = { sh: StreamLanguage.define(shell), javascript: javascript(), json: json(), text: [] }

function languageOf(item: Item): Language {
  const language = String(item.fields.language ?? item.title.split('.').at(-1)).toLowerCase()
  if (language === 'sh' || language === 'shell' || language === 'bash') return 'sh'
  if (['javascript', 'js', 'mjs', 'cjs'].includes(language)) return 'javascript'
  if (language === 'json') return 'json'
  return 'text'
}

// Drafts outlive switching files or leaving the IDE. Only an explicit save writes
// to the shared object. A recreated object with the same ID gets a fresh buffer.
type Draft = { base: string; body: string }
const buffers = new Map<string, Draft>()
const keyFor = (item: Item) => item.id + '/' + item.createdAt
function warnBeforeExit(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = true
}
function remember(key: string, draft?: Draft) {
  if (draft) buffers.set(key, draft)
  else buffers.delete(key)
  if (buffers.size) window.addEventListener('beforeunload', warnBeforeExit)
  else window.removeEventListener('beforeunload', warnBeforeExit)
}

let active: EditorView | undefined
export function findInIDE(query?: string) {
  if (!active) throw Error('Open a source file in the IDE first.')
  openSearchPanel(active)
  if (query === undefined) return { open: true }
  active.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: query, literal: true })) })
  return { open: true, found: !!query && findNext(active) }
}

function nextName(files: Item[], language: Language) {
  let index = 1
  let title = 'untitled.' + extensions[language]
  while (files.some(item => item.title === title)) title = 'untitled-' + ++index + '.' + extensions[language]
  return title
}
const failure = (error: unknown) => error instanceof Error ? error.message : String(error)
const normalized = (text: string) => text.replace(/\r\n?/g, '\n')

export function IDE({ objects, run, currentId, output, busy, revision, native }: Props) {
  const files = objects.filter(item => item.type === 'note' || item.type === 'document')
  const [lastId] = useState(() => {
    try { return localStorage.getItem('orbit.ide.source') } catch { return null }
  })
  const item = files.find(file => file.id === (currentId ?? lastId))
    ?? files.find(file => file.fields.language === 'sh') ?? files[0]
  const id = item?.id
  const key = item ? keyFor(item) : ''
  const language = item ? languageOf(item) : 'text'
  const executable = item?.fields.language === 'sh'
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [newLanguage, setNewLanguage] = useState<Language>('sh')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [position, setPosition] = useState({ line: 1, column: 1 })
  const host = useRef<HTMLDivElement>(null)
  const saved = useRef('')
  const submitting = useRef<{ key: string; body: string } | null>(null)
  const draft = buffers.get(key)
  const conflict = draft && item && draft.base !== item.body && draft.body !== normalized(item.body)

  useEffect(() => {
    if (id) try { localStorage.setItem('orbit.ide.source', id) } catch { /* Private browsing. */ }
  }, [id])

  useLayoutEffect(() => {
    if (!host.current || !item) return
    saved.current = item.body
    const view = new EditorView({
      parent: host.current,
      doc: buffers.get(key)?.body ?? item.body,
      extensions: [
        basicSetup,
        modes[language],
        keymap.of([indentWithTab]),
        EditorView.contentAttributes.of({ 'aria-label': 'Source code', spellcheck: 'false' }),
        EditorView.updateListener.of(update => {
          if (!update.docChanged && !update.selectionSet) return
          const { doc, selection } = update.state
          if (update.docChanged) {
            const body = doc.toString()
            const base = buffers.get(key)?.base ?? saved.current
            remember(key, body === normalized(saved.current) ? undefined : { base, body })
          }
          const line = doc.lineAt(selection.main.head)
          setPosition({ line: line.number, column: selection.main.head - line.from + 1 })
        }),
      ],
    })
    active = view
    setPosition({ line: 1, column: 1 })
    setError('')
    return () => {
      if (active === view) active = undefined
      view.destroy()
    }
  }, [key, language])

  // Refresh a clean editor on agent changes. Never replace a dirty buffer or
  // let an unrelated edit silently rebase it over another writer's version.
  useLayoutEffect(() => {
    if (!item || !active) return
    saved.current = item.body
    const pending = buffers.get(key)
    if (!pending) {
      if (active.state.doc.toString() !== normalized(item.body)) {
        active.dispatch({ changes: { from: 0, to: active.state.doc.length, insert: item.body } })
      }
      return
    }
    if (pending.body === normalized(item.body)) remember(key)
    else if (submitting.current?.key === key && submitting.current.body === item.body) {
      remember(key, { ...pending, base: item.body })
    } else return
    setPosition(previous => ({ ...previous }))
  }, [key, item?.body])

  async function save() {
    const pending = buffers.get(key)
    if (!pending || saving || !item || pending.base !== item.body) return
    setSaving(true)
    setError('')
    submitting.current = { key, body: pending.body }
    try {
      await run('ide.save', { id, body: pending.body, expectedRevision: revision })
      if (buffers.get(key)?.body === pending.body) remember(key)
    } catch (err) {
      setError(failure(err))
    } finally {
      setSaving(false)
      submitting.current = null
    }
  }

  async function execute() {
    if (!executable || busy || !active) return
    setError('')
    try { await run('ide.run', { id, body: active.state.doc.toString() }) }
    catch (err) { setError(failure(err)) }
  }

  function begin() {
    setTitle(nextName(files, 'sh'))
    setNewLanguage('sh')
    setError('')
    setCreating(true)
  }
  async function create() {
    if (saving || !title.trim()) return
    setSaving(true)
    setError('')
    try {
      await run('ide.new', { title: title.trim(), language: newLanguage })
      setCreating(false)
      active?.focus()
    } catch (err) {
      setError(failure(err))
    } finally { setSaving(false) }
  }

  return <section className="ide-pane" aria-label="Code editor" onKeyDownCapture={event => {
    if (event.key === 'Escape' && creating) setCreating(false)
    if (!(event.metaKey || event.ctrlKey)) return
    if (event.key.toLowerCase() === 's') {
      event.preventDefault()
      void save()
    }
    if (event.key === 'Enter' && !creating) {
      event.preventDefault()
      void execute()
    }
  }}>
    <div className="ide-bar">
      <div className="ide-source">
        <Icon name="code" size={18}/>
        <select aria-label="Open source file" disabled={!item} value={id ?? ''}
          onChange={event => {
            setCreating(false)
            void run('ide.open', { id: event.target.value }).catch(err => setError(failure(err)))
          }}>
          {!files.length && <option value="">No files</option>}
          {files.map(file => <option value={file.id} key={file.id}>
            {buffers.has(keyFor(file)) ? '● ' : ''}{file.title}
          </option>)}
        </select>
      </div>
      <button type="button" title="New file" aria-label="New file" aria-expanded={creating}
        onClick={() => creating ? setCreating(false) : begin()}><Icon name="plus" size={18}/></button>
      <button type="button" title="Find in file (⌘/Ctrl F)" aria-label="Find in file" disabled={!item}
        onClick={() => void run('ide.find').catch(err => setError(failure(err)))}><Icon name="search" size={16}/></button>
      <button type="button" id="ide-save" disabled={!draft || !!conflict || saving} title="Save (⌘/Ctrl S)"
        onClick={() => void save()}>Save</button>
      {executable && <button type="button" className="ide-run" id="ide-run" disabled={busy}
        title="Run this buffer in Linux (⌘/Ctrl Enter)" onClick={() => void execute()}>
        <Icon name="play" size={15}/>{busy ? 'Running…' : 'Run'}
      </button>}
    </div>
    {creating && <form className="ide-create" onSubmit={event => { event.preventDefault(); void create() }}>
      <input aria-label="File name" placeholder="File name" autoFocus required value={title}
        onFocus={event => event.target.select()} onChange={event => setTitle(event.target.value)}/>
      <select aria-label="New file language" value={newLanguage}
        onChange={event => {
          const next = event.target.value as Language
          if (title === nextName(files, newLanguage)) setTitle(nextName(files, next))
          setNewLanguage(next)
        }}>
        {Object.entries(languages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <button type="submit" className="ide-primary" disabled={!title.trim() || saving}>Create</button>
      <button type="button" aria-label="Cancel new file" onClick={() => setCreating(false)}><Icon name="close" size={15}/></button>
    </form>}
    {error && <div className="ide-error" role="alert">{error}</div>}
    {conflict && <div className="ide-conflict" role="alert">
      <span>This object changed elsewhere. Copy your draft before reloading.</span>
      <button type="button" onClick={() => {
        if (active) active.dispatch({ changes: { from: 0, to: active.state.doc.length, insert: item.body } })
      }}>Reload saved</button>
    </div>}
    {item ? <>
      <div className="ide-editor" ref={host}/>
      <div className="ide-status">
        <span>{languages[language]}</span>
        <span>Ln {position.line}, Col {position.column}</span>
        <span className={draft ? 'ide-dirty' : ''}>{draft ? 'Unsaved' : 'Saved'}</span>
      </div>
      {executable && <section className="ide-console" aria-label="Linux output">
        <header><Icon name="terminal" size={16}/>Output<span>{busy ? 'Running…' : native ? 'Linux · Bash' : 'Linux · BusyBox'}</span></header>
        <pre id="ide-output" aria-live="polite">{output || (busy ? '' : 'Run this shell script to see its output.')}</pre>
      </section>}
    </> : <div className="ide-empty"><Icon name="code" size={34}/>
      <strong>Start a source file</strong><button className="ide-primary" type="button" onClick={begin}>New file</button>
    </div>}
  </section>
}
